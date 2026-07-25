"""Unit tests for the parent dependency inventory tooling."""

from __future__ import annotations

import copy
import tempfile
import unittest
from pathlib import Path

from tools import dependency_inventory as inventory


class DependencyInventoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.repo = Path(self.temp_dir.name)
        self.game = self.repo / "nsfw-game"
        (self.repo / ".git").mkdir()
        (self.repo / ".kiro").mkdir()
        (self.repo / "lib").mkdir()
        (self.repo / "doc").mkdir()
        (self.repo / "legacy").mkdir()
        self.game.mkdir()
        (self.game / "test").mkdir()
        (self.game / "tools").mkdir()
        (self.repo / ".gitignore").write_text("", encoding="utf-8")
        (self.repo / "dev-server.js").write_text("server", encoding="utf-8")
        (self.repo / "doc" / "report.md").write_text("report", encoding="utf-8")
        (self.game / "test" / "browser.js").write_text(
            'const server = "../../dev-server.js";\n', encoding="utf-8"
        )
        (self.game / "tools" / "local_server.py").write_text(
            'SERVER = "../../dev-server.js"\n', encoding="utf-8"
        )
        (self.game / "tools" / "package_builder.py").write_text(
            'REFERENCE = "../../doc/report.md"\n', encoding="utf-8"
        )
        (self.game / "settings.yaml").write_text(
            'reference: "../doc/report.md"\n', encoding="utf-8"
        )
        for name in ("jquery.min.js", "jquery.color-2.1.2.min.js", "base64.js"):
            (self.repo / "lib" / name).write_text(name, encoding="utf-8")

        up = ".." + "/"
        (self.game / "index.html").write_text(
            "\n".join(
                f'<script src="{up}lib/{name}"></script>'
                for name in ("jquery.min.js", "jquery.color-2.1.2.min.js", "base64.js")
            ),
            encoding="utf-8",
        )
        (self.game / "README.md").write_text(
            f"Reference: {up}doc/report.md\nnode dev-server.js\n"
            "http://localhost:8080/nsfw-game/index.html\n",
            encoding="utf-8",
        )
        self.policy = self.make_policy(up)

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def make_policy(self, up: str) -> dict:
        root_items = {}
        for name in (".git", ".gitignore", ".kiro", "nsfw-game"):
            root_items[name] = {
                "classification": "workspace-required",
                "evidence": "protected",
                "proposed_destination": None,
            }
        root_items.update({
            "lib": {
                "classification": "nsfw-runtime",
                "evidence": "runtime scripts",
                "proposed_destination": "nsfw-game/vendor",
            },
            "doc": {
                "classification": "development-reference",
                "evidence": "maintained reference",
                "proposed_destination": "nsfw-game/reference",
            },
            "dev-server.js": {
                "classification": "development-reference",
                "evidence": "test server",
                "proposed_destination": "replacement",
            },
            "legacy": {
                "classification": "legacy-only",
                "evidence": "unconsumed",
                "proposed_destination": "_legacy/legacy",
            },
        })
        refs = [
            up + "lib/jquery.min.js",
            up + "lib/jquery.color-2.1.2.min.js",
            up + "lib/base64.js",
        ]
        return {
            "non_movable_allowlist": [
                ".git", ".gitignore", ".kiro", "nsfw-game", "lib", "doc", "dev-server.js"
            ],
            "required_references": refs,
            "scan_exclude": [],
            "replacement_defaults": {
                "relative-parent": "local-copy",
                "root-server-command": "python-server",
                "parent-served-url": "root-url",
            },
            "dependency_metadata": {
                ref: {
                    "license": "MIT" if "base64" not in ref else "not declared in source",
                    "license_evidence": "fixture",
                    "proposed_replacement": "vendor/" + ref.rsplit("/", 1)[-1],
                }
                for ref in refs
            },
            "root_items": root_items,
        }

    def test_build_inventory_classifies_every_root_item_without_authorizing_moves(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)

        self.assertEqual("PASS", result["validation"]["status"])
        self.assertEqual(
            sorted(path.name for path in self.repo.iterdir()),
            [item["path"] for item in result["root_items"]],
        )
        self.assertFalse(result["scope"]["archive_authorized"])
        self.assertFalse(result["proposed_move_list"]["authorized"])
        self.assertEqual(["legacy"], result["proposed_move_list"]["paths"])
        self.assertEqual([], result["moved_paths"])
        game_item = next(item for item in result["root_items"] if item["path"] == "nsfw-game")
        self.assertEqual([], game_item["hash_exclusions"])
        lib_item = next(item for item in result["root_items"] if item["path"] == "lib")
        self.assertEqual(
            {"index.html"},
            {consumer["consumer"] for consumer in lib_item["consumers"]},
        )

    def test_directory_hash_honors_declared_generated_file_exclusions(self) -> None:
        generated = self.game / "generated.json"
        generated.write_text("first", encoding="utf-8")
        before = inventory.sha256_path(self.game, {"generated.json"})
        generated.write_text("second", encoding="utf-8")

        self.assertEqual(before, inventory.sha256_path(self.game, {"generated.json"}))

    def test_records_consumers_hashes_licenses_and_replacements(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)
        library_refs = [
            ref for ref in result["parent_references"]
            if ref["reference"].startswith("../lib/")
        ]

        self.assertEqual(3, len(library_refs))
        for reference in library_refs:
            self.assertEqual("index.html", reference["consumer"])
            self.assertEqual("runtime", reference["consumer_area"])
            self.assertEqual(64, len(reference["sha256"]))
            self.assertTrue(reference["license"])
            self.assertTrue(reference["proposed_replacement"].startswith("vendor/"))

    def test_records_documentation_and_parent_server_dependencies(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)
        references = {(ref["kind"], ref["reference"]) for ref in result["parent_references"]}

        self.assertIn(("relative-parent", "../doc/report.md"), references)
        self.assertIn(("root-server-command", "node dev-server.js"), references)
        self.assertIn(
            ("parent-served-url", "http://localhost:8080/nsfw-game/index.html"),
            references,
        )

    def test_rejects_a_root_item_without_an_explicit_decision(self) -> None:
        (self.repo / "surprise.txt").write_text("new", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "unclassified root items: surprise.txt"):
            inventory.classify_root(self.repo, self.policy)

    def test_records_scan_coverage_for_every_maintained_consumer_area(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)

        self.assertGreater(result["scan_coverage"]["runtime"]["files_scanned"], 0)
        self.assertGreater(result["scan_coverage"]["tests"]["files_scanned"], 0)
        self.assertGreater(result["scan_coverage"]["server"]["files_scanned"], 0)
        self.assertGreater(result["scan_coverage"]["packaging"]["files_scanned"], 0)
        self.assertGreater(result["scan_coverage"]["configuration"]["files_scanned"], 0)
        self.assertGreater(
            result["scan_coverage"]["maintained-documentation"]["files_scanned"], 0
        )
        scanned = {entry["path"]: entry for entry in result["scanned_files"]}
        self.assertEqual("server", scanned["tools/local_server.py"]["consumer_area"])
        self.assertEqual(
            "packaging", scanned["tools/package_builder.py"]["consumer_area"]
        )
        self.assertTrue(all(len(entry["sha256"]) == 64 for entry in scanned.values()))

    def test_rejects_nonexistent_scanned_files_in_current_inventory(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)
        missing = self.game / "tools" / "package_builder.py"
        missing.unlink()

        self.assertIn(
            "current scanned file does not exist: tools/package_builder.py",
            inventory.validate_current_scanned_files(self.game, result),
        )

    def test_rejects_hash_stale_scanned_files_in_current_inventory(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)
        changed = self.game / "tools" / "package_builder.py"
        changed.write_text("changed after inventory", encoding="utf-8")

        self.assertIn(
            "current scanned file hash mismatch: tools/package_builder.py",
            inventory.validate_current_scanned_files(self.game, result),
        )

    def test_current_inventory_excludes_only_declared_generated_artifacts(self) -> None:
        generated_dir = self.game / "gate-evidence"
        generated_dir.mkdir()
        generated = generated_dir / "quality-gates.json"
        generated.write_text("first", encoding="utf-8")
        stable = self.game / "tools" / "package_builder.py"
        policy = copy.deepcopy(self.policy)
        policy["scan_exclude"] = ["gate-evidence"]
        policy["hash_exclude"] = {"nsfw-game": ["gate-evidence"]}

        result = inventory.build_inventory(self.repo, self.game, policy)
        scanned = {entry["path"] for entry in result["scanned_files"]}
        game_item = next(
            item for item in result["root_items"] if item["path"] == "nsfw-game"
        )
        generated.write_text("second", encoding="utf-8")

        self.assertNotIn("gate-evidence/quality-gates.json", scanned)
        self.assertEqual(["gate-evidence"], game_item["hash_exclusions"])
        self.assertEqual([], inventory.validate_current_scanned_files(self.game, result))

        stable.write_text("changed source", encoding="utf-8")
        self.assertIn(
            "current scanned file hash mismatch: tools/package_builder.py",
            inventory.validate_current_scanned_files(self.game, result),
        )

    def test_required_libraries_must_have_a_runtime_consumer(self) -> None:
        refs = self.policy["required_references"]
        self.game.joinpath("index.html").write_text("<html></html>", encoding="utf-8")
        self.game.joinpath("notes.md").write_text("\n".join(refs), encoding="utf-8")

        result = inventory.build_inventory(self.repo, self.game, self.policy)

        self.assertEqual("FAIL", result["validation"]["status"])
        for reference in refs:
            self.assertIn(
                f"required parent reference has no runtime consumer: {reference}",
                result["validation"]["errors"],
            )

    def test_excludes_the_local_virtual_environment_from_reference_scanning(self) -> None:
        site_package = self.game / ".venv" / "Lib" / "site-packages"
        site_package.mkdir(parents=True)
        (site_package / "external.py").write_text(
            'source = "../../../lib/jquery.min.js"', encoding="utf-8"
        )
        policy = copy.deepcopy(self.policy)
        policy["scan_exclude"] = [".venv"]

        result = inventory.build_inventory(self.repo, self.game, policy)

        self.assertFalse(any(
            reference["consumer"].startswith(".venv/")
            for reference in result["parent_references"]
        ))

    def test_requires_every_preserved_item_to_be_non_movable(self) -> None:
        unsafe = copy.deepcopy(self.policy)
        unsafe["non_movable_allowlist"].remove("doc")

        result = inventory.build_inventory(self.repo, self.game, unsafe)

        self.assertEqual("FAIL", result["validation"]["status"])
        self.assertIn(
            "preserved path missing from non-movable allowlist: doc",
            result["validation"]["errors"],
        )

    def test_flags_an_active_reference_classified_as_legacy_only(self) -> None:
        unsafe = copy.deepcopy(self.policy)
        unsafe["root_items"]["lib"]["classification"] = "legacy-only"
        unsafe["non_movable_allowlist"].remove("lib")

        result = inventory.build_inventory(self.repo, self.game, unsafe)

        self.assertEqual("FAIL", result["validation"]["status"])
        self.assertTrue(any(
            "active consumer targets legacy-only root item" in error
            for error in result["validation"]["errors"]
        ))

    def test_rejects_missing_required_library_license_metadata(self) -> None:
        unsafe = copy.deepcopy(self.policy)
        required = unsafe["required_references"][0]
        del unsafe["dependency_metadata"][required]["license_evidence"]

        result = inventory.build_inventory(self.repo, self.game, unsafe)

        self.assertEqual("FAIL", result["validation"]["status"])
        self.assertIn(
            f"required parent reference missing license_evidence: {required}",
            result["validation"]["errors"],
        )

    def test_current_inventory_rejects_extensionless_file_and_empty_directory_extras(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)
        (self.game / "extensionless").write_text("extra", encoding="utf-8")
        (self.game / "empty-extra").mkdir()

        errors, _ = inventory.validate_current_inventory(self.game, result, self.policy)

        self.assertIn("unexpected current source path: extensionless", errors)
        self.assertIn("unexpected current source path: empty-extra", errors)

    def test_current_inventory_rejects_unsafe_duplicate_and_case_colliding_ledger_paths(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)
        template = next(entry for entry in result["source_ledger"] if entry["type"] == "file")
        result["source_ledger"].extend([
            dict(template),
            {**template, "path": template["path"].upper()},
            {**template, "path": "../escape"},
        ])

        errors, _ = inventory.validate_current_inventory(self.game, result, self.policy)

        self.assertTrue(any("duplicate current source ledger path" in error for error in errors))
        self.assertTrue(any("case-colliding current source ledger paths" in error for error in errors))
        self.assertIn("unsafe current source ledger path: ../escape", errors)

    def test_current_inventory_rejects_tree_policy_and_scanned_digest_divergence(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)
        result["source_tree_sha256"] = "0" * 64
        result["scanned_files_digest"] = "1" * 64
        result["policy_sha256"] = "2" * 64

        errors, _ = inventory.validate_current_inventory(self.game, result, self.policy)

        self.assertIn("current source tree hash mismatch", errors)
        self.assertIn("current scanned files digest mismatch", errors)
        self.assertIn("current inventory policy hash mismatch", errors)

    def test_attestation_exposes_gate_consumable_hash_bindings(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)

        attestation = inventory.create_attestation(self.game, result, self.policy)

        self.assertEqual("PASS", attestation["status"])
        for name in (
            "inventorySha256", "policySha256", "sourceTreeSha256", "scannedFilesDigest"
        ):
            self.assertRegex(attestation[name], r"^[0-9a-f]{64}$")

    def test_source_ledger_rejects_a_link_that_escapes_the_game_root(self) -> None:
        outside = self.repo / "outside.txt"
        outside.write_text("outside", encoding="utf-8")
        link = self.game / "escape-link"
        try:
            link.symlink_to(outside)
        except OSError as error:
            self.skipTest(f"symlink creation unavailable: {error}")

        _, errors = inventory.collect_source_ledger(self.game, set())

        self.assertIn("source link escapes game root: escape-link", errors)

    def test_markdown_contains_auditable_sections(self) -> None:
        result = inventory.build_inventory(self.repo, self.game, self.policy)
        markdown = inventory.render_markdown(result)

        self.assertIn("## Root classification", markdown)
        self.assertIn("## Scan coverage", markdown)
        self.assertIn("## Scanned maintained files", markdown)
        self.assertIn("## Non-movable allowlist", markdown)
        self.assertIn("## Parent references", markdown)
        self.assertIn("License evidence", markdown)
        self.assertIn("## Commands and rollback", markdown)


if __name__ == "__main__":
    unittest.main()
