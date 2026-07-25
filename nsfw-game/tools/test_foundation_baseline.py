"""Unit tests for Foundation/G0 baseline enforcement."""

from __future__ import annotations

import subprocess
import unittest
from pathlib import Path
from unittest import mock

from tools import foundation_baseline


class FoundationBaselineTests(unittest.TestCase):
    def test_parse_results_reads_assertion_summary(self) -> None:
        self.assertEqual(
            (291, 0),
            foundation_baseline.parse_results("Results: 291 passed, 0 failed"),
        )

    def test_parse_results_rejects_output_without_summary(self) -> None:
        with self.assertRaises(ValueError):
            foundation_baseline.parse_results("all done")

    def test_commands_cover_all_required_toolchains(self) -> None:
        commands = foundation_baseline.baseline_commands(r".venv\Scripts\python.exe")
        self.assertEqual(["node", "test/run.js"], commands["node"])
        self.assertEqual(
            [r".venv\Scripts\python.exe", "test/verify_browser.py"],
            commands["browser"],
        )
        self.assertEqual(
            [
                r".venv\Scripts\python.exe",
                "-m",
                "unittest",
                "discover",
                "-s",
                "tools",
                "-p",
                "test_*.py",
            ],
            commands["python-tooling"],
        )
        self.assertEqual(
            ["node", "--test", "test/toolchain.test.js"],
            commands["javascript-properties"],
        )
        self.assertEqual(
            [
                r".venv\Scripts\python.exe", "-m", "unittest", "discover",
                "-s", "tools", "-p", "test_property_*.py",
            ],
            commands["python-properties"],
        )
        self.assertEqual(
            [
                "node", "--test", "test/gate_evaluator.test.js",
                "test/quality_gate_runner.test.js", "test/g1_runtime_bootstrap.test.js",
            ],
            commands["gate-evaluator"],
        )

    def test_exact_documented_floors_pass(self) -> None:
        checks = {
            "node": {"exitCode": 0, "passed": 291, "failed": 0},
            "browser": {"exitCode": 0, "passed": 46, "failed": 0},
            "python-tooling": {"exitCode": 0},
            "javascript-properties": {"exitCode": 0},
            "python-properties": {"exitCode": 0},
            "gate-evaluator": {"exitCode": 0},
        }
        self.assertEqual(("PASS", []), foundation_baseline.evaluate_baseline(checks))

    def test_reduced_node_or_browser_count_fails(self) -> None:
        checks = {
            "node": {"exitCode": 0, "passed": 290, "failed": 0},
            "browser": {"exitCode": 0, "passed": 45, "failed": 0},
            "python-tooling": {"exitCode": 0},
            "javascript-properties": {"exitCode": 0},
            "python-properties": {"exitCode": 0},
            "gate-evaluator": {"exitCode": 0},
        }
        decision, defects = foundation_baseline.evaluate_baseline(checks)
        self.assertEqual("FAIL", decision)
        self.assertEqual(2, len(defects))

    def test_repository_dependencies_and_scripts_are_exact_and_reproducible(self) -> None:
        snapshot = foundation_baseline.dependency_snapshot()
        self.assertEqual(["package-lock.json"], snapshot["javascriptLocks"])
        self.assertEqual([], foundation_baseline.dependency_defects(snapshot))


    def test_porcelain_v2_captures_branch_head_and_dirty_records(self) -> None:
        output = "\n".join([
            "# branch.oid abc123",
            "# branch.head migration",
            "1 .M N... 100644 100644 100644 old old package.json",
            "? nsfw-game/",
        ])

        snapshot = foundation_baseline.parse_porcelain_v2(output)

        self.assertEqual("migration", snapshot["branch"])
        self.assertEqual("abc123", snapshot["head"])
        self.assertEqual(["package.json", "nsfw-game/"], [item["path"] for item in snapshot["dirtySet"]])

    def test_candidate_baseline_accepts_expected_dirty_set_without_requiring_clean_tree(self) -> None:
        git_snapshot = {
            "branch": "main",
            "head": "a" * 40,
            "dirtySet": [
                {"kind": "1", "status": ".M", "path": "package.json", "raw": "fixture"},
                {"kind": "?", "status": "??", "path": "nsfw-game/", "raw": "fixture"},
            ],
        }
        attestation = {
            "status": "PASS",
            "inventorySha256": "1" * 64,
            "policySha256": "2" * 64,
            "sourceTreeSha256": "3" * 64,
            "scannedFilesDigest": "4" * 64,
            "errors": [],
        }
        policy = {"git_status": {"allowed_dirty_paths": ["package.json", "nsfw-game"]}}

        candidate = foundation_baseline.evaluate_candidate_baseline(
            git_snapshot, attestation, policy
        )

        self.assertEqual("PASS", candidate["status"])
        self.assertTrue(candidate["dirty"])
        self.assertTrue(all(item["expected"] for item in candidate["dirtySet"]))
        self.assertEqual("1" * 64, candidate["inventorySha256"])

    def test_candidate_baseline_rejects_unexpected_dirty_path_and_attestation_failure(self) -> None:
        git_snapshot = {
            "branch": "main", "head": "a" * 40,
            "dirtySet": [{"kind": "?", "status": "??", "path": "surprise", "raw": "fixture"}],
        }
        attestation = {
            "status": "FAIL", "errors": ["current source tree hash mismatch"],
            "inventorySha256": "1" * 64, "policySha256": "2" * 64,
            "sourceTreeSha256": "3" * 64, "scannedFilesDigest": "4" * 64,
        }
        policy = {"git_status": {"allowed_dirty_paths": ["nsfw-game"]}}

        candidate = foundation_baseline.evaluate_candidate_baseline(
            git_snapshot, attestation, policy
        )

        self.assertEqual("FAIL", candidate["status"])
        self.assertEqual(["surprise"], candidate["unexpectedDirtyPaths"])
        self.assertTrue(any("dependency attestation" in error for error in candidate["errors"]))

    def test_subprocess_environment_rejects_mixed_case_poisoning(self) -> None:
        environment = foundation_baseline.subprocess_environment({
            "pAtH": "fixture-path",
            "lAnG": "C.UTF-8",
            "playwright_BROWSERS_path": "fixture-browsers",
            "Red_Den_G2_Seed": "poison",
            "nOdE_oPtIoNs": "--require poison.js",
            "Node_Path": "poison-modules",
            "PyThOnPaTh": "poison-python-path",
            "pythonHOME": "poison-python-home",
            "PYTHONstartup": "poison-startup",
            "pythonINSPECT": "1",
            "PythonUserBase": "poison-user-base",
            "PythonWarnings": "error",
            "Virtual_Env": "poison-venv",
            "__pyvenv_LAUNCHER__": "poison-launcher",
            "Npm_Lifecycle_Event": "test:baseline",
            "npm_CONFIG_local_prefix": "workspace",
        })

        self.assertEqual("fixture-path", environment["PATH"])
        self.assertEqual("C.UTF-8", environment["LANG"])
        self.assertEqual(
            "fixture-browsers", environment["PLAYWRIGHT_BROWSERS_PATH"]
        )
        self.assertEqual("1", environment["PYTHONNOUSERSITE"])
        self.assertEqual("1", environment["PYTHONDONTWRITEBYTECODE"])
        self.assertEqual("1", environment["PYTHONUTF8"])
        self.assertEqual(
            {
                "path", "lang", "playwright_browsers_path",
                "pythonnousersite", "pythondontwritebytecode", "pythonutf8",
            },
            {key.casefold() for key in environment},
        )

    def test_run_and_version_send_same_sanitized_environment(self) -> None:
        inherited = {
            "PaTh": "fixture-path",
            "Temp": "fixture-temp",
            "NODE_OPTIONS": "--require poison.js",
            "PyThOnPaTh": "poison-python-path",
            "NPM_CONFIG_CACHE": "poison-cache",
        }
        completed = subprocess.CompletedProcess(
            args=["fixture"], returncode=0, stdout="ok", stderr=""
        )
        expected = foundation_baseline.subprocess_environment(inherited)

        log_directory = mock.MagicMock()
        log_path = mock.MagicMock()
        log_directory.__truediv__.return_value = log_path
        log_path.relative_to.return_value = Path(
            "gate-evidence/logs/foundation-fixture.log"
        )
        with (
            mock.patch.object(foundation_baseline.os, "environ", inherited),
            mock.patch.object(foundation_baseline, "LOG_DIR", log_directory),
            mock.patch.object(
                foundation_baseline.subprocess,
                "run",
                return_value=completed,
            ) as run_mock,
        ):
            foundation_baseline._run("fixture", ["fixture"])
            foundation_baseline._version(["fixture", "--version"])

        self.assertEqual(2, run_mock.call_count)
        self.assertEqual(expected, run_mock.call_args_list[0].kwargs["env"])
        self.assertEqual(expected, run_mock.call_args_list[1].kwargs["env"])
        self.assertNotIn("NODE_OPTIONS", expected)
        self.assertNotIn("PYTHONPATH", expected)
        self.assertNotIn("NPM_CONFIG_CACHE", expected)

    def test_npm_audit_environment_removes_lifecycle_recursion_hints(self) -> None:
        environment = foundation_baseline.npm_subprocess_environment({
            "pAtH": "fixture-path",
            "npm_config_local_prefix": "workspace",
            "NPM_LIFECYCLE_EVENT": "test:baseline",
        })
        self.assertEqual(
            {
                "PATH": "fixture-path",
                "PYTHONNOUSERSITE": "1",
                "PYTHONDONTWRITEBYTECODE": "1",
                "PYTHONUTF8": "1",
            },
            environment,
        )


if __name__ == "__main__":
    unittest.main()
