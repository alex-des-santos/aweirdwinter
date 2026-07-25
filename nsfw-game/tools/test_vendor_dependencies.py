"""Tests for additive dependency vendoring and its integrity manifest."""

from __future__ import annotations

import copy
import itertools
import tempfile
import unittest
from pathlib import Path

import vendor_dependencies as vendoring


class VendorDependenciesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.repo = Path(self.temp_dir.name)
        self.game = self.repo / "nsfw-game"
        (self.repo / "lib").mkdir()
        (self.repo / "doc").mkdir()
        (self.game / "tools").mkdir(parents=True)
        self.sources = {
            "../lib/jquery.min.js": b"jquery",
            "../lib/jquery.color.js": b"color",
            "../lib/base64.js": b"base64",
            "../doc/report.md": b"report",
        }
        for reference, content in self.sources.items():
            source = (self.game / reference).resolve()
            source.write_bytes(content)
        destinations = {
            "../lib/jquery.min.js": "vendor/jquery.min.js",
            "../lib/jquery.color.js": "vendor/jquery.color.js",
            "../lib/base64.js": "vendor/base64.js",
            "../doc/report.md": "reference/report.md",
        }
        self.policy = {"dependency_metadata": {
            reference: {
                "license": "MIT" if reference.startswith("../lib") else "MPL-2.0",
                "license_evidence": "fixture evidence",
                "proposed_replacement": destinations[reference],
            }
            for reference in self.sources
        }}
        parent_references = []
        for reference in self.sources:
            source = (self.game / reference).resolve()
            parent_references.append({
                "reference": reference,
                "sha256": vendoring.sha256_file(source),
                "consumer": "index.html" if reference.startswith("../lib") else "README.md",
                "consumer_area": "runtime" if reference.startswith("../lib") else "maintained-documentation",
                "line": 1,
            })
        self.inventory = {"parent_references": parent_references}

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_sync_copies_inventory_dependencies_with_hashes_and_licenses(self) -> None:
        source_before = {
            reference: (self.game / reference).resolve().read_bytes()
            for reference in self.sources
        }
        manifest = vendoring.sync(self.game, self.policy, self.inventory)

        self.assertEqual(4, len(manifest["entries"]))
        self.assertFalse(manifest["archive_authorized"])
        self.assertFalse(manifest["source_removal_performed"])
        for entry in manifest["entries"]:
            local = self.game / entry["destination"]
            self.assertTrue(local.is_file())
            self.assertEqual(entry["sha256"], vendoring.sha256_file(local))
            self.assertTrue(entry["license"])
            self.assertTrue(entry["license_evidence"])
        for reference, content in source_before.items():
            self.assertEqual(content, (self.game / reference).resolve().read_bytes())
        self.assertEqual([], vendoring.check(self.game, self.policy, self.inventory))

    def test_check_detects_a_tampered_local_copy(self) -> None:
        vendoring.sync(self.game, self.policy, self.inventory)
        (self.game / "vendor" / "base64.js").write_bytes(b"tampered")

        self.assertIn(
            "local hash mismatch: vendor/base64.js",
            vendoring.check(self.game, self.policy, self.inventory),
        )

    def test_check_rejects_non_distributable_license_metadata(self) -> None:
        unlicensed = copy.deepcopy(self.policy)
        unlicensed["dependency_metadata"]["../lib/base64.js"]["license"] = (
            "not declared in source"
        )
        vendoring.sync(self.game, unlicensed, self.inventory)

        self.assertIn(
            "unapproved license metadata: vendor/base64.js",
            vendoring.check(self.game, unlicensed, self.inventory),
        )

    def test_check_remains_valid_when_preserved_source_is_later_unavailable(self) -> None:
        vendoring.sync(self.game, self.policy, self.inventory)
        (self.repo / "doc" / "report.md").unlink()

        self.assertEqual([], vendoring.check(self.game, self.policy, self.inventory))

    def test_policy_pinned_hashes_support_post_migration_inventory(self) -> None:
        pinned = copy.deepcopy(self.policy)
        for reference, metadata in pinned["dependency_metadata"].items():
            metadata["sha256"] = vendoring.sha256_file(
                (self.game / reference).resolve()
            )
        migrated_inventory = {"parent_references": []}

        vendoring.sync(self.game, pinned, migrated_inventory)

        self.assertEqual(
            [], vendoring.check(self.game, pinned, migrated_inventory)
        )

    def test_rejects_a_destination_outside_the_game_root(self) -> None:
        unsafe = copy.deepcopy(self.policy)
        unsafe["dependency_metadata"]["../lib/base64.js"]["proposed_replacement"] = (
            "vendor/../../escaped.js"
        )

        with self.assertRaisesRegex(ValueError, "destination escapes game root"):
            vendoring.build_specs(self.game, unsafe)

    def test_property_manifest_is_independent_of_policy_entry_order(self) -> None:
        """For every fixture ordering, the local dependency plan is identical."""
        items = list(self.policy["dependency_metadata"].items())
        expected = vendoring.build_specs(self.game, self.policy)

        for permutation in itertools.permutations(items):
            policy = {"dependency_metadata": dict(permutation)}
            self.assertEqual(expected, vendoring.build_specs(self.game, policy))


if __name__ == "__main__":
    unittest.main()
