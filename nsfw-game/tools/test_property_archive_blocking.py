"""Property 20: non-PASS standalone evidence blocks the real archiver.

**Validates: Requirements 14.6, 14.7, 14.8**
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


DEFAULT_PBT_SEED = 20_014_678
DEFAULT_PBT_CASES = 128
NON_PASS_STATUSES = ("FAIL", "ERROR", "SKIP", "BLOCKED", "")


class ArchiveBlockingPropertyTests(unittest.TestCase):
    def test_property_20_non_pass_gate_keeps_archive_transformation_identity(self) -> None:
        """Every non-PASS gate makes archive() an identity transformation."""
        seed = int(os.environ.get("PBT_SEED", str(DEFAULT_PBT_SEED)), 0)
        case_count = int(os.environ.get("PBT_CASES", str(DEFAULT_PBT_CASES)))
        rng = random.Random(seed)
        observed_blockers: set[str] = set()

        print(f"Property 20 PBT seed={seed} cases={case_count}")
        for case_index in range(case_count):
            with self.subTest(seed=seed, case=case_index):
                with tempfile.TemporaryDirectory() as temporary:
                    repository = Path(temporary)
                    game = repository / "nsfw-game"
                    game.mkdir()
                    manifest_path = game / "inventory.json"
                    evidence_path = game / "gate-evidence.json"
                    rollback_path = game / "rollback.json"
                    move_paths, root_items = self._create_move_candidates(
                        repository, rng, case_index
                    )
                    manifest = self._manifest(
                        repository, game, move_paths, root_items
                    )
                    manifest_path.write_text(
                        json.dumps(manifest, sort_keys=True), encoding="utf-8"
                    )
                    evidence, blocker = self._non_pass_evidence(
                        rng, manifest_path, move_paths
                    )
                    observed_blockers.add(blocker)
                    evidence_path.write_text(
                        json.dumps(evidence, sort_keys=True), encoding="utf-8"
                    )
                    before = self._snapshot(repository)

                    with self.assertRaises(manifest_archiver.ArchiverError) as caught:
                        manifest_archiver.archive(
                            repository,
                            game,
                            manifest_path,
                            evidence_path,
                            rollback_path,
                            command="property-20 archive",
                        )

                    after = self._snapshot(repository)
                    counterexample = (
                        f"seed={seed}, case={case_index}, blocker={blocker}, "
                        f"evidence={evidence}, move_paths={move_paths}, "
                        f"error={caught.exception!r}, before={before}, after={after}"
                    )
                    self.assertFalse(
                        (repository / "_legacy").exists(), counterexample
                    )
                    self.assertFalse(rollback_path.exists(), counterexample)
                    self.assertTrue(
                        all((repository / path).exists() for path in move_paths),
                        counterexample,
                    )
                    self.assertEqual(before, after, counterexample)

        self.assertGreater(
            len(observed_blockers),
            1,
            f"seed={seed} did not generate varied non-PASS evidence",
        )

    @staticmethod
    def _create_move_candidates(
        repository: Path, rng: random.Random, case_index: int
    ) -> tuple[list[str], list[dict]]:
        """Create valid, hashed legacy file/directory candidates."""
        paths: list[str] = []
        items: list[dict] = []
        for candidate_index in range(rng.randint(1, 5)):
            relative = f"legacy-{case_index}-{candidate_index}"
            candidate = repository / relative
            if rng.choice((True, False)):
                candidate.mkdir()
                (candidate / "content.txt").write_text(
                    f"case={case_index};candidate={candidate_index}", encoding="utf-8"
                )
                path_type = "directory"
            else:
                candidate.write_bytes(rng.randbytes(rng.randint(0, 64)))
                path_type = "file"
            paths.append(relative)
            items.append({
                "path": relative,
                "type": path_type,
                "classification": "legacy-only",
                "evidence": "property-20 generated legacy candidate",
                "proposed_destination": f"_legacy/{relative}",
                "sha256": dependency_inventory.sha256_path(candidate),
                "hash_exclusions": [],
                "consumers": [],
            })
        return paths, items

    @staticmethod
    def _manifest(
        repository: Path, game: Path, paths: list[str], items: list[dict]
    ) -> dict:
        return {
            "schema_version": 1,
            "scope": {
                "repository_root": str(repository),
                "game_root": str(game),
                "operation": "inventory-only",
                "archive_authorized": False,
            },
            "root_items": items,
            "non_movable_allowlist": ["nsfw-game"],
            "proposed_move_list": {"authorized": False, "paths": paths},
            "parent_references": [],
            "validation": {"status": "PASS", "errors": []},
        }

    @staticmethod
    def _non_pass_evidence(
        rng: random.Random, manifest_path: Path, move_paths: list[str]
    ) -> tuple[dict, str]:
        checks = [
            {"name": name, "status": "PASS"}
            for name in standalone_gate.REQUIRED_CHECKS
        ]
        evidence = {
            "decision": "PASS",
            "archiveAllowed": True,
            "archiveApproval": {
                "approved": True,
                "manifestSha256": dependency_inventory.sha256_file(manifest_path),
                "moveList": move_paths,
                "moveListSha256": manifest_archiver.move_list_digest(move_paths),
            },
            "checks": checks,
            "missingPaths": [],
            "defects": [],
        }
        blocker = rng.choice(
            ("decision", "archiveAllowed", "approval", "check", "missing", "defect")
        )
        if blocker == "decision":
            evidence["decision"] = rng.choice(NON_PASS_STATUSES)
        elif blocker == "archiveAllowed":
            evidence["archiveAllowed"] = False
        elif blocker == "approval":
            evidence["archiveApproval"]["approved"] = False
        elif blocker == "check":
            failed_check = rng.choice(checks)
            failed_check["status"] = rng.choice(NON_PASS_STATUSES)
            blocker = f"check:{failed_check['name']}"
        elif blocker == "missing":
            evidence["missingPaths"] = [f"missing-{rng.randrange(1_000_000)}.dat"]
        else:
            evidence["defects"] = [
                {"severity": "BLOCKER", "id": rng.randrange(1_000_000)}
            ]
        return evidence, blocker

    @staticmethod
    def _snapshot(repository: Path) -> dict[str, str]:
        snapshot: dict[str, str] = {}
        for path in sorted(repository.rglob("*")):
            relative = path.relative_to(repository).as_posix()
            snapshot[relative] = (
                "directory"
                if path.is_dir()
                else hashlib.sha256(path.read_bytes()).hexdigest()
            )
        return snapshot


if __name__ == "__main__":
    unittest.main()
