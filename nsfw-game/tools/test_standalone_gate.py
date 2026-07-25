"""Unit tests for the standalone/offline pre-archive gate."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

import asset_crawl
import standalone_gate


class AssetCrawlTests(unittest.TestCase):
    def test_crawls_html_css_and_javascript_assets(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "css").mkdir()
            (root / "script").mkdir()
            (root / "img").mkdir()
            (root / "index.html").write_text(
                '<link rel="stylesheet" href="css/main.css">'
                '<script src="script/game.js"></script>', encoding="utf-8"
            )
            (root / "css" / "main.css").write_text(
                'body { background: url("../img/background.png"); }', encoding="utf-8"
            )
            (root / "script" / "game.js").write_text(
                "const scene = { image: 'img/portrait.png' };", encoding="utf-8"
            )
            (root / "img" / "background.png").write_bytes(b"background")
            (root / "img" / "portrait.png").write_bytes(b"portrait")

            report = asset_crawl.crawl(root)

            self.assertEqual("PASS", report["status"])
            self.assertEqual(4, report["counts"]["referencedAssets"])
            self.assertEqual([], report["missingPaths"])

    def test_reports_missing_and_external_assets(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "index.html").write_text(
                '<script src="missing.js"></script>'
                '<img src="https://example.invalid/pixel.png">', encoding="utf-8"
            )
            report = asset_crawl.crawl(root)
            self.assertEqual("FAIL", report["status"])
            self.assertEqual(["missing.js"], report["missingPaths"])
            self.assertEqual(1, report["counts"]["unsafeReferences"])


class CanonicalSuiteTests(unittest.TestCase):
    def test_required_checks_include_properties_and_gate_evaluator(self) -> None:
        self.assertIn("javascript-properties", standalone_gate.REQUIRED_CHECKS)
        self.assertIn("python-properties", standalone_gate.REQUIRED_CHECKS)
        self.assertIn("gate-evaluator", standalone_gate.REQUIRED_CHECKS)
        self.assertIn("workspace-canonical", standalone_gate.POST_ARCHIVE_REQUIRED_CHECKS)
        self.assertNotIn("workspace-canonical", standalone_gate.REQUIRED_CHECKS)
        self.assertNotIn("10.5", standalone_gate.REQUIREMENTS)

    def test_browser_checks_use_only_the_active_virtualenv_interpreter(self) -> None:
        self.assertEqual([sys.executable], standalone_gate._browser_python())

    def test_tap_counts_are_recorded_exactly(self) -> None:
        self.assertEqual((7, 0), standalone_gate._counts("# pass 7\n# fail 0\n", 0))

    def test_legacy_invariant_distinguishes_pre_and_post_archive_phases(self) -> None:
        absent = {"exists": False, "entries": 0, "digest": None}
        archived = {"exists": True, "entries": 16, "digest": "abc"}
        self.assertEqual("PASS", standalone_gate._legacy_invariant(absent, absent, False)["status"])
        self.assertEqual("FAIL", standalone_gate._legacy_invariant(archived, archived, False)["status"])
        self.assertEqual("PASS", standalone_gate._legacy_invariant(archived, archived, True)["status"])
        changed = {**archived, "digest": "def"}
        self.assertEqual("FAIL", standalone_gate._legacy_invariant(archived, changed, True)["status"])

    def test_previous_evidence_is_invalidated_fail_closed_with_audit_hash(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            evidence = Path(directory) / "pre-archive.json"
            evidence.write_text(json.dumps({
                "executedAt": "2026-07-20T03:04:00Z",
                "decision": "PASS",
                "archiveAllowed": True,
            }), encoding="utf-8")

            summary = standalone_gate._invalidate_previous_evidence(evidence)
            stale = json.loads(evidence.read_text(encoding="utf-8"))

            self.assertEqual("STALE", stale["decision"])
            self.assertFalse(stale["archiveAllowed"])
            self.assertFalse(stale["archiveApproval"]["approved"])
            self.assertEqual(64, len(summary["sha256"]))
            self.assertEqual("PASS", summary["decision"])
            self.assertEqual(summary, {
                **stale["supersededEvidence"],
                "invalidatedAt": stale["invalidatedAt"],
            })


class ArchiveAuthorizationTests(unittest.TestCase):
    def _write_evidence(self, path: Path, decision: str = "PASS",
                        failed_check: str | None = None) -> None:
        checks = [
            {"name": name, "status": "FAIL" if name == failed_check else "PASS"}
            for name in standalone_gate.REQUIRED_CHECKS
        ]
        path.write_text(json.dumps({
            "decision": decision,
            "archiveAllowed": decision == "PASS",
            "archiveApproval": {"approved": decision == "PASS"},
            "checks": checks,
            "missingPaths": [],
            "defects": [],
        }), encoding="utf-8")

    def test_pass_evidence_authorizes_only_when_legacy_is_absent(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            evidence = root / "evidence.json"
            self._write_evidence(evidence)
            allowed, _ = standalone_gate.archive_authorized(evidence, root)
            self.assertTrue(allowed)

            (root / "_legacy").mkdir()
            allowed, reason = standalone_gate.archive_authorized(evidence, root)
            self.assertFalse(allowed)
            self.assertIn("already exists", reason)

    def test_failed_check_blocks_archive_even_if_decision_is_tampered(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            evidence = root / "evidence.json"
            self._write_evidence(evidence, failed_check="logical-runner")
            allowed, reason = standalone_gate.archive_authorized(evidence, root)
            self.assertFalse(allowed)
            self.assertIn("logical-runner", reason)

    def test_missing_or_fail_evidence_blocks_archive(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            allowed, _ = standalone_gate.archive_authorized(root / "missing.json", root)
            self.assertFalse(allowed)
            evidence = root / "evidence.json"
            self._write_evidence(evidence, decision="FAIL")
            allowed, _ = standalone_gate.archive_authorized(evidence, root)
            self.assertFalse(allowed)

    def test_archive_approval_binds_manifest_and_explicit_move_list_hashes(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            manifest_path = Path(directory) / "inventory.json"
            manifest_path.write_text(json.dumps({
                "validation": {"status": "PASS"},
                "proposed_move_list": {"paths": ["old.txt"]},
                "root_items": [{
                    "path": "old.txt", "classification": "legacy-only",
                    "consumers": [], "proposed_destination": "_legacy/old.txt",
                }],
            }), encoding="utf-8")

            check, approval = standalone_gate._archive_manifest_approval(manifest_path)

            self.assertEqual("PASS", check["status"])
            self.assertEqual(["old.txt"], approval["moveList"])
            self.assertEqual(64, len(approval["manifestSha256"]))
            self.assertEqual(64, len(approval["moveListSha256"]))
            self.assertFalse(approval["approved"])

    def test_post_archive_approval_binds_current_manifest_to_archived_move_list(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path = root / "inventory.json"
            rollback_path = root / "archive-rollback.json"
            manifest_path.write_text(json.dumps({
                "validation": {"status": "PASS"},
                "proposed_move_list": {"paths": []},
                "root_items": [{"path": "current.txt"}],
            }), encoding="utf-8")
            paths = ["old.txt", "old-dir"]
            rollback_path.write_text(json.dumps({
                "schemaVersion": 1,
                "operation": "manifest-driven-archive",
                "decision": "ARCHIVED",
                "archiveResult": "PASS",
                "approvedMoveListSha256": standalone_gate._move_list_digest(paths),
                "moves": [
                    {"order": index, "source": source,
                     "destination": f"_legacy/{source}"}
                    for index, source in enumerate(paths, start=1)
                ],
            }), encoding="utf-8")

            check, approval = standalone_gate._archive_manifest_approval(
                manifest_path, post_archive=True, rollback_path=rollback_path
            )

            self.assertEqual("PASS", check["status"])
            self.assertEqual(paths, approval["moveList"])
            self.assertEqual(
                standalone_gate._move_list_digest(paths),
                approval["moveListSha256"],
            )

    def test_post_archive_approval_rejects_tampered_archived_move_list_hash(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path = root / "inventory.json"
            rollback_path = root / "archive-rollback.json"
            manifest_path.write_text(json.dumps({
                "validation": {"status": "PASS"},
                "proposed_move_list": {"paths": []},
                "root_items": [],
            }), encoding="utf-8")
            rollback_path.write_text(json.dumps({
                "schemaVersion": 1,
                "operation": "manifest-driven-archive",
                "decision": "ARCHIVED",
                "archiveResult": "PASS",
                "approvedMoveListSha256": "0" * 64,
                "moves": [{"order": 1, "source": "old.txt",
                           "destination": "_legacy/old.txt"}],
            }), encoding="utf-8")

            check, _ = standalone_gate._archive_manifest_approval(
                manifest_path, post_archive=True, rollback_path=rollback_path
            )

            self.assertEqual("FAIL", check["status"])
            self.assertIn("archived move-list hash is invalid", check["errors"])


if __name__ == "__main__":
    unittest.main()
