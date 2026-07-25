"""Property 21: archival reversibility.

**Validates: Requirements 14.10, 14.11, 14.12**
"""

from __future__ import annotations

import hashlib
import json
import os
import random
import tempfile
import unittest
from pathlib import Path

import dependency_inventory
import manifest_archiver
import standalone_gate


DEFAULT_PBT_SEED = 21_014_101_112
DEFAULT_PBT_CASES = 128


class ArchiveReversibilityPropertyTests(unittest.TestCase):
    def test_property_21_archive_then_rollback_restores_paths_and_hashes(self) -> None:
        """Every valid generated move manifest is reversible without content loss."""
        seed = int(os.environ.get("PBT_SEED", str(DEFAULT_PBT_SEED)), 0)
        case_count = int(os.environ.get("PBT_CASES", str(DEFAULT_PBT_CASES)))
        rng = random.Random(seed)
        observed_shapes: set[tuple[tuple[str, str], ...]] = set()

        print(f"Property 21 PBT seed={seed} cases={case_count}")
        for case_index in range(case_count):
            with self.subTest(seed=seed, case=case_index):
                with tempfile.TemporaryDirectory() as temporary:
                    repository = Path(temporary)
                    game = repository / "nsfw-game"
                    game.mkdir()
                    manifest_path = game / "inventory.json"
                    evidence_path = game / "evidence.json"
                    rollback_path = game / "rollback.json"

                    move_paths = self._create_legacy_tree(repository, rng, case_index)
                    before = self._snapshot_move_paths(repository, move_paths)
                    observed_shapes.add(tuple(
                        (path, before[path]["type"])
                        for path in move_paths
                    ))
                    manifest = self._write_valid_manifest(
                        repository, game, manifest_path, move_paths
                    )
                    self._write_pass_evidence(
                        repository, manifest_path, evidence_path, manifest
                    )

                    archived = manifest_archiver.archive(
                        repository,
                        game,
                        manifest_path,
                        evidence_path,
                        rollback_path,
                        command=f"property-21 archive seed={seed} case={case_index}",
                    )
                    archived_hashes = {
                        path: dependency_inventory.sha256_path(
                            repository / "_legacy" / path
                        )
                        for path in move_paths
                    }
                    counterexample = (
                        f"seed={seed}, case={case_index}, move_paths={move_paths}, "
                        f"before={before}, archived_hashes={archived_hashes}, "
                        f"archive_decision={archived['decision']}"
                    )
                    self.assertEqual("ARCHIVED", archived["decision"], counterexample)
                    self.assertTrue(
                        all(not (repository / path).exists() for path in move_paths),
                        counterexample,
                    )
                    self.assertEqual(
                        {path: before[path]["sha256"] for path in move_paths},
                        archived_hashes,
                        counterexample,
                    )

                    rolled_back = manifest_archiver.rollback(
                        repository,
                        rollback_path,
                        command=f"property-21 rollback seed={seed} case={case_index}",
                    )
                    after = self._snapshot_move_paths(repository, move_paths)
                    counterexample = (
                        f"seed={seed}, case={case_index}, move_paths={move_paths}, "
                        f"before={before}, after={after}, "
                        f"rollback_decision={rolled_back['decision']}"
                    )
                    self.assertEqual(
                        "ROLLED_BACK_GATE_FAILED", rolled_back["decision"], counterexample
                    )
                    self.assertEqual("PASS", rolled_back["rollbackResult"], counterexample)
                    self.assertEqual(before, after, counterexample)
                    self.assertFalse((repository / "_legacy").exists(), counterexample)
                    self.assertTrue(
                        all(move["rollbackResult"] == "RESTORED"
                            for move in rolled_back["moves"]),
                        counterexample,
                    )

        self.assertGreater(
            len(observed_shapes),
            1,
            f"seed={seed} did not generate varied archive tree shapes",
        )

    @staticmethod
    def _create_legacy_tree(
        repository: Path, rng: random.Random, case_index: int
    ) -> list[str]:
        move_paths: list[str] = []
        for item_index in range(rng.randint(2, 6)):
            name = f"legacy-{case_index}-{item_index}"
            path = repository / name
            make_directory = item_index == 1 or (
                item_index != 0 and rng.choice((True, False))
            )
            if make_directory:
                path.mkdir()
                for directory_index in range(rng.randint(0, 3)):
                    (path / f"empty-{directory_index}").mkdir()
                for file_index in range(rng.randint(1, 5)):
                    parent = path
                    if rng.choice((True, False)):
                        parent = path / f"nested-{file_index % 2}"
                        parent.mkdir(exist_ok=True)
                    (parent / f"payload-{file_index}.bin").write_bytes(
                        rng.randbytes(rng.randint(0, 128))
                    )
            else:
                path.write_bytes(rng.randbytes(rng.randint(0, 256)))
            move_paths.append(name)
        return move_paths

    @staticmethod
    def _write_valid_manifest(
        repository: Path,
        game: Path,
        manifest_path: Path,
        move_paths: list[str],
    ) -> dict:
        root_items = []
        for source in move_paths:
            path = repository / source
            root_items.append({
                "path": source,
                "type": "directory" if path.is_dir() else "file",
                "classification": "legacy-only",
                "evidence": "generated Property 21 fixture",
                "proposed_destination": f"_legacy/{source}",
                "sha256": dependency_inventory.sha256_path(path),
                "hash_exclusions": [],
                "consumers": [],
            })
        manifest = {
            "schema_version": 1,
            "scope": {
                "repository_root": str(repository),
                "game_root": str(game),
                "operation": "inventory-only",
                "archive_authorized": False,
            },
            "root_items": root_items,
            "non_movable_allowlist": ["nsfw-game"],
            "proposed_move_list": {"authorized": False, "paths": move_paths},
            "parent_references": [],
            "validation": {"status": "PASS", "errors": []},
        }
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        return manifest

    @staticmethod
    def _write_pass_evidence(
        repository: Path,
        manifest_path: Path,
        evidence_path: Path,
        manifest: dict,
    ) -> None:
        move_paths = manifest["proposed_move_list"]["paths"]
        evidence = {
            "decision": "PASS",
            "archiveAllowed": True,
            "checks": [
                {"name": name, "status": "PASS"}
                for name in standalone_gate.REQUIRED_CHECKS
            ],
            "missingPaths": [],
            "defects": [],
            "archiveApproval": {
                "approved": True,
                "manifest": manifest_path.name,
                "manifestSha256": dependency_inventory.sha256_file(manifest_path),
                "moveList": move_paths,
                "moveListSha256": manifest_archiver.move_list_digest(move_paths),
            },
        }
        evidence_path.write_text(json.dumps(evidence), encoding="utf-8")
        allowed, reason = standalone_gate.archive_authorized(evidence_path, repository)
        if not allowed:
            raise AssertionError(f"generated gate evidence is invalid: {reason}")

    @staticmethod
    def _snapshot_move_paths(
        repository: Path, move_paths: list[str]
    ) -> dict[str, dict[str, str]]:
        snapshot: dict[str, dict[str, str]] = {}
        for source in move_paths:
            path = repository / source
            kind = "directory" if path.is_dir() else "file"
            snapshot[source] = {
                "type": kind,
                "sha256": dependency_inventory.sha256_path(path),
                "entries": ArchiveReversibilityPropertyTests._entry_digest(path),
            }
        return snapshot

    @staticmethod
    def _entry_digest(path: Path) -> str:
        """Bind every descendant path, type, and file hash into one digest."""
        if path.is_file():
            return dependency_inventory.sha256_file(path)
        records: list[str] = []
        for child in sorted(path.rglob("*"), key=lambda item: item.as_posix()):
            relative = child.relative_to(path).as_posix()
            if child.is_dir():
                records.append(f"D\0{relative}")
            else:
                records.append(
                    f"F\0{relative}\0{dependency_inventory.sha256_file(child)}"
                )
        return hashlib.sha256("\n".join(records).encode("utf-8")).hexdigest()


if __name__ == "__main__":
    unittest.main()
