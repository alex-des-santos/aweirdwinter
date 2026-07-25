"""Property 19: classification safety and preservation.

**Validates: Requirements 14.1, 14.2, 14.8, 14.13**
"""

from __future__ import annotations

import os
import random
import tempfile
import unittest
from pathlib import Path

import dependency_inventory as inventory


DEFAULT_PBT_SEED = 19_001_413
DEFAULT_PBT_CASES = 128
PRESERVED_CLASSIFICATIONS = (
    "workspace-required",
    "nsfw-runtime",
    "development-reference",
)


class ClassificationSafetyPropertyTests(unittest.TestCase):
    def test_property_19_only_unconsumed_legacy_paths_are_proposed_for_move(self) -> None:
        """Accepted inventories move only unconsumed, unprotected legacy paths."""
        seed = int(os.environ.get("PBT_SEED", str(DEFAULT_PBT_SEED)), 0)
        case_count = int(os.environ.get("PBT_CASES", str(DEFAULT_PBT_CASES)))
        rng = random.Random(seed)
        observed_move_lists: set[tuple[str, ...]] = set()

        print(f"Property 19 PBT seed={seed} cases={case_count}")
        for case_index in range(case_count):
            with self.subTest(seed=seed, case=case_index):
                with tempfile.TemporaryDirectory() as temporary:
                    repo = Path(temporary)
                    game = repo / "nsfw-game"
                    self._create_protected_roots(repo, game)

                    candidate_count = rng.randint(2, 12)
                    classifications: dict[str, str] = {}
                    for item_index in range(candidate_count):
                        name = f"candidate_{item_index}"
                        path = repo / name
                        path.mkdir()
                        (path / "payload.txt").write_text(
                            f"case={case_index}; item={item_index}\n",
                            encoding="utf-8",
                        )
                        if item_index == 0:
                            classification = rng.choice(PRESERVED_CLASSIFICATIONS)
                        elif item_index == 1:
                            classification = "legacy-only"
                        else:
                            classification = rng.choice(tuple(sorted(inventory.CLASSIFICATIONS)))
                        classifications[name] = classification

                    preserved_candidates = [
                        name for name, classification in classifications.items()
                        if classification != "legacy-only"
                    ]
                    active_consumers = {preserved_candidates[0]}
                    active_consumers.update(
                        name for name in preserved_candidates[1:] if rng.random() < 0.5
                    )
                    (game / "consumer.txt").write_text(
                        "\n".join(
                            f'asset = "../{name}/payload.txt"'
                            for name in sorted(active_consumers)
                        ) + "\n",
                        encoding="utf-8",
                    )

                    policy = self._build_policy(classifications)
                    result = inventory.build_inventory(repo, game, policy)
                    actual_moves = tuple(result["proposed_move_list"]["paths"])
                    observed_move_lists.add(actual_moves)
                    by_path = {item["path"]: item for item in result["root_items"]}
                    consumed_paths = {
                        reference["target_root_item"]
                        for reference in result["parent_references"]
                    }
                    preserved_paths = {
                        path for path, item in by_path.items()
                        if item["classification"] != "legacy-only"
                    }
                    expected_moves = tuple(sorted(
                        path for path, item in by_path.items()
                        if item["classification"] == "legacy-only"
                    ))
                    counterexample = (
                        f"seed={seed}, case={case_index}, "
                        f"classifications={classifications}, "
                        f"active_consumers={sorted(active_consumers)}, "
                        f"move_list={list(actual_moves)}"
                    )

                    self.assertEqual(
                        "PASS", result["validation"]["status"], counterexample
                    )
                    self.assertEqual(expected_moves, actual_moves, counterexample)
                    self.assertTrue(
                        all(by_path[path]["classification"] == "legacy-only"
                            for path in actual_moves),
                        counterexample,
                    )
                    self.assertTrue(
                        set(actual_moves).isdisjoint(inventory.PROTECTED_PATHS),
                        counterexample,
                    )
                    self.assertTrue(
                        set(actual_moves).isdisjoint(preserved_paths),
                        counterexample,
                    )
                    self.assertTrue(
                        set(actual_moves).isdisjoint(consumed_paths),
                        counterexample,
                    )
                    self.assertTrue(
                        active_consumers <= consumed_paths,
                        counterexample,
                    )

        self.assertGreater(
            len(observed_move_lists),
            1,
            f"seed={seed} did not generate varied move lists",
        )

    @staticmethod
    def _create_protected_roots(repo: Path, game: Path) -> None:
        (repo / ".git").mkdir()
        (repo / ".kiro").mkdir()
        (repo / ".gitignore").write_text("", encoding="utf-8")
        game.mkdir()

    @staticmethod
    def _build_policy(classifications: dict[str, str]) -> dict:
        root_items = {
            protected: {
                "classification": "workspace-required",
                "evidence": "protected by Requirement 14.2",
                "proposed_destination": None,
            }
            for protected in inventory.PROTECTED_PATHS
        }
        root_items.update({
            path: {
                "classification": classification,
                "evidence": "generated Property 19 fixture",
                "proposed_destination": (
                    f"_legacy/{path}" if classification == "legacy-only" else None
                ),
            }
            for path, classification in classifications.items()
        })
        return {
            "non_movable_allowlist": sorted(
                path for path, item in root_items.items()
                if item["classification"] != "legacy-only"
            ),
            "required_references": [],
            "scan_exclude": [],
            "dependency_metadata": {},
            "root_items": root_items,
        }


if __name__ == "__main__":
    unittest.main()
