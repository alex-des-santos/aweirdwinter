"""Unit tests for manifest-driven archival and inverse rollback."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import dependency_inventory
import manifest_archiver
import standalone_gate


class ManifestArchiverTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.repository = Path(self.temporary.name)
        self.game = self.repository / "nsfw-game"
        self.game.mkdir()
        self.manifest_path = self.game / "inventory.json"
        self.evidence_path = self.game / "evidence.json"
        self.rollback_path = self.game / "rollback.json"
        self.post_evidence_path = self.game / "post-archive.json"
        (self.repository / "old-dir").mkdir()
        (self.repository / "old-dir" / "payload.txt").write_text(
            "legacy directory\n", encoding="utf-8"
        )
        (self.repository / "old.txt").write_text("legacy file\n", encoding="utf-8")

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def _write_manifest(self, consumers: bool = False) -> dict:
        paths = ["old-dir", "old.txt"]
        items = []
        for source in paths:
            path = self.repository / source
            items.append({
                "path": source,
                "type": "directory" if path.is_dir() else "file",
                "classification": "legacy-only",
                "evidence": "unit-test legacy content",
                "proposed_destination": f"_legacy/{source}",
                "sha256": dependency_inventory.sha256_path(path),
                "hash_exclusions": [],
                "consumers": [{"consumer": "index.html"}] if consumers and source == "old.txt" else [],
            })
        manifest = {
            "schema_version": 1,
            "scope": {
                "repository_root": str(self.repository),
                "game_root": str(self.game),
                "operation": "inventory-only",
                "archive_authorized": False,
            },
            "root_items": items,
            "non_movable_allowlist": ["nsfw-game"],
            "proposed_move_list": {"authorized": False, "paths": paths},
            "parent_references": [],
            "validation": {"status": "PASS", "errors": []},
        }
        self.manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        return manifest


    def _write_evidence(self, manifest: dict, decision: str = "PASS") -> None:
        paths = manifest["proposed_move_list"]["paths"]
        checks = [
            {"name": name, "status": "PASS"}
            for name in standalone_gate.REQUIRED_CHECKS
        ]
        evidence = {
            "decision": decision,
            "archiveAllowed": decision == "PASS",
            "checks": checks,
            "missingPaths": [],
            "defects": [],
            "archiveApproval": {
                "approved": decision == "PASS",
                "manifest": self.manifest_path.name,
                "manifestSha256": dependency_inventory.sha256_file(self.manifest_path),
                "moveList": paths,
                "moveListSha256": manifest_archiver.move_list_digest(paths),
            },
        }
        self.evidence_path.write_text(json.dumps(evidence), encoding="utf-8")

    def _archive(self) -> dict:
        return manifest_archiver.archive(
            self.repository,
            self.game,
            self.manifest_path,
            self.evidence_path,
            self.rollback_path,
            command="unit-test archive",
        )

    def _write_post_evidence(self, decision: str = "PASS",
                             move_paths: list[str] | None = None) -> None:
        legacy = standalone_gate._legacy_snapshot(self.repository)
        checks = [
            {"name": name, "status": "PASS", "log": "property.log"}
            for name in standalone_gate.POST_ARCHIVE_REQUIRED_CHECKS
        ]
        manifest = json.loads(self.manifest_path.read_text(encoding="utf-8"))
        paths = (move_paths if move_paths is not None else
                 manifest["proposed_move_list"]["paths"])
        self.post_evidence_path.write_text(json.dumps({
            "gate": "post-archive-standalone",
            "phase": "post-archive",
            "decision": decision,
            "archiveAllowed": False,
            "checks": checks,
            "resultCounts": {
                "checksPassed": len(checks),
                "checksFailed": 0,
                "assertionsPassed": 42,
                "assertionsFailed": 0,
            },
            "missingPaths": [],
            "defects": [],
            "legacyState": {"before": legacy, "after": legacy},
            "archiveApproval": {
                "approved": False,
                "manifest": self.manifest_path.name,
                "manifestSha256": dependency_inventory.sha256_file(self.manifest_path),
                "moveList": paths,
                "moveListSha256": manifest_archiver.move_list_digest(paths),
            },
        }), encoding="utf-8")

    def test_move_path_retries_transient_windows_permission_error(self) -> None:
        source = mock.Mock()
        destination = mock.Mock()
        source.replace.side_effect = [PermissionError("transient"), None]

        with mock.patch.object(manifest_archiver.time, "sleep") as sleep:
            manifest_archiver._move_path(source, destination)

        destination.parent.mkdir.assert_called_once_with(parents=True, exist_ok=True)
        self.assertEqual(2, source.replace.call_count)
        sleep.assert_called_once_with(0.01)

    def test_archive_uses_only_approved_moves_and_records_inverse_plan(self) -> None:
        manifest = self._write_manifest()
        original_hashes = {
            path: dependency_inventory.sha256_path(self.repository / path)
            for path in manifest["proposed_move_list"]["paths"]
        }
        self._write_evidence(manifest)

        plan = self._archive()

        self.assertEqual("ARCHIVED", plan["decision"])
        self.assertEqual("PASS", plan["gateDecisions"]["preArchive"])
        self.assertEqual("PENDING", plan["gateDecisions"]["postArchive"])
        self.assertEqual(["old.txt", "old-dir"], plan["inverseOrder"])
        self.assertEqual([1, 2], [move["order"] for move in plan["moves"]])
        self.assertTrue(all(move["archiveResult"] == "MOVED" for move in plan["moves"]))
        for source, expected_hash in original_hashes.items():
            self.assertFalse((self.repository / source).exists())
            destination = self.repository / "_legacy" / source
            self.assertEqual(expected_hash, dependency_inventory.sha256_path(destination))
        persisted = json.loads(self.rollback_path.read_text(encoding="utf-8"))
        self.assertEqual("ARCHIVED", persisted["decision"])

    def test_hash_divergence_aborts_without_creating_or_moving_legacy(self) -> None:
        manifest = self._write_manifest()
        self._write_evidence(manifest)
        (self.repository / "old.txt").write_text("changed after inventory\n", encoding="utf-8")

        with self.assertRaisesRegex(manifest_archiver.ArchiverError, "source hash diverges"):
            self._archive()

        self.assertTrue((self.repository / "old-dir").is_dir())
        self.assertTrue((self.repository / "old.txt").is_file())
        self.assertFalse((self.repository / "_legacy").exists())
        self.assertFalse(self.rollback_path.exists())

    def test_manifest_changed_after_gate_is_rejected_without_movement(self) -> None:
        manifest = self._write_manifest()
        self._write_evidence(manifest)
        manifest["generated_after_approval"] = True
        self.manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

        with self.assertRaisesRegex(manifest_archiver.ArchiverError, "manifest hash differs"):
            self._archive()

        self.assertFalse((self.repository / "_legacy").exists())
        self.assertTrue((self.repository / "old.txt").exists())

    def test_non_pass_gate_and_active_consumer_both_block_archive(self) -> None:
        manifest = self._write_manifest()
        self._write_evidence(manifest, decision="FAIL")
        with self.assertRaises(manifest_archiver.ArchiverError):
            self._archive()
        self.assertFalse((self.repository / "_legacy").exists())

        manifest = self._write_manifest(consumers=True)
        self._write_evidence(manifest)
        with self.assertRaisesRegex(manifest_archiver.ArchiverError, "active consumers"):
            self._archive()
        self.assertFalse((self.repository / "_legacy").exists())


    def test_post_archive_pass_validates_inverse_plan_without_rollback(self) -> None:
        manifest = self._write_manifest()
        self._write_evidence(manifest)
        archived = self._archive()
        current_manifest = {
            "schema_version": 1,
            "scope": {
                "repository_root": str(self.repository),
                "game_root": str(self.game),
                "operation": "inventory-only",
                "archive_authorized": False,
            },
            "root_items": [],
            "non_movable_allowlist": ["nsfw-game"],
            "proposed_move_list": {"authorized": False, "paths": []},
            "parent_references": [],
            "validation": {"status": "PASS", "errors": []},
        }
        self.manifest_path.write_text(json.dumps(current_manifest), encoding="utf-8")
        archived_paths = [move["source"] for move in archived["moves"]]
        self._write_post_evidence(move_paths=archived_paths)

        plan = manifest_archiver.validate_post_archive(
            self.repository,
            self.rollback_path,
            self.post_evidence_path,
            command="unit-test validate-post-archive",
        )

        self.assertEqual("ARCHIVED", plan["decision"])
        self.assertEqual("PASS", plan["gateDecisions"]["postArchive"])
        self.assertEqual("VERIFIED_NOT_EXECUTED", plan["rollbackResult"])
        self.assertEqual("PASS", plan["rollbackVerification"]["status"])
        self.assertEqual("PASS", plan["postArchiveEvidence"]["decision"])
        self.assertEqual(archived["manifest"], plan["archiveManifest"])
        self.assertEqual(
            dependency_inventory.sha256_file(self.manifest_path),
            plan["currentManifest"]["sha256"],
        )
        self.assertEqual("PASS", plan["currentManifest"]["validationStatus"])
        self.assertTrue((self.repository / "_legacy" / "old.txt").exists())
        self.assertFalse((self.repository / "old.txt").exists())

    def test_post_archive_rejects_current_manifest_metadata_divergence(self) -> None:
        manifest = self._write_manifest()
        self._write_evidence(manifest)
        self._archive()
        manifest["root_items"][0]["sha256"] = "0" * 64
        self.manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        self._write_post_evidence()

        with self.assertRaisesRegex(
            manifest_archiver.ArchiverError,
            "current inventory metadata diverges",
        ):
            manifest_archiver.validate_post_archive(
                self.repository,
                self.rollback_path,
                self.post_evidence_path,
            )

    def test_rollback_restores_paths_hashes_and_records_failed_post_gate(self) -> None:
        manifest = self._write_manifest()
        expected = {
            path: dependency_inventory.sha256_path(self.repository / path)
            for path in manifest["proposed_move_list"]["paths"]
        }
        self._write_evidence(manifest)
        self._archive()

        plan = manifest_archiver.rollback(
            self.repository, self.rollback_path, command="unit-test rollback"
        )

        self.assertEqual("ROLLED_BACK_GATE_FAILED", plan["decision"])
        self.assertEqual("PASS", plan["rollbackResult"])
        self.assertEqual("FAIL", plan["gateDecisions"]["postArchive"])
        self.assertFalse((self.repository / "_legacy").exists())
        self.assertEqual(
            ["old.txt", "old-dir"],
            [move["source"] for move in sorted(plan["moves"], key=lambda item: item["rollbackOrder"])],
        )
        for source, expected_hash in expected.items():
            self.assertEqual(expected_hash, dependency_inventory.sha256_path(self.repository / source))
        self.assertTrue(all(move["rollbackResult"] == "RESTORED" for move in plan["moves"]))

    def test_rollback_hash_divergence_aborts_before_restoring_any_path(self) -> None:
        manifest = self._write_manifest()
        self._write_evidence(manifest)
        self._archive()
        (self.repository / "_legacy" / "old-dir" / "payload.txt").write_text(
            "corrupted archive\n", encoding="utf-8"
        )

        with self.assertRaisesRegex(manifest_archiver.ArchiverError, "rollback hash diverges"):
            manifest_archiver.rollback(self.repository, self.rollback_path)

        self.assertFalse((self.repository / "old-dir").exists())
        self.assertFalse((self.repository / "old.txt").exists())
        self.assertTrue((self.repository / "_legacy" / "old-dir").exists())
        self.assertTrue((self.repository / "_legacy" / "old.txt").exists())


if __name__ == "__main__":
    unittest.main()