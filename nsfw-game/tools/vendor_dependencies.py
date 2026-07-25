"""Vendor inventoried parent dependencies without removing their sources."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from pathlib import Path
from typing import Any

REQUIREMENTS = ["10.1", "10.6", "14.3", "14.4", "14.13"]
LOCAL_PREFIXES = ("vendor/", "reference/")


NON_DISTRIBUTABLE_LICENSE_MARKERS = (
    "not declared", "unlicensed", "unknown", "no license", "review before distribution",
)


def license_is_approved(value: Any) -> bool:
    if not isinstance(value, str) or not value.strip():
        return False
    normalized = value.strip().lower()
    return not any(marker in normalized for marker in NON_DISTRIBUTABLE_LICENSE_MARKERS)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_json(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as source:
        return json.load(source)


def _inside(path: Path, root: Path) -> bool:
    try:
        path.relative_to(root)
        return True
    except ValueError:
        return False


def build_specs(game_root: Path, policy: dict[str, Any]) -> list[dict[str, str]]:
    repo_root = game_root.parent.resolve()
    specs: list[dict[str, str]] = []
    destinations: set[str] = set()
    for reference, metadata in policy["dependency_metadata"].items():
        destination = metadata.get("proposed_replacement", "")
        if not destination.startswith(LOCAL_PREFIXES):
            continue
        destination_path = (game_root / destination).resolve()
        if not _inside(destination_path, game_root.resolve()):
            raise ValueError(f"destination escapes game root: {destination}")
        if destination in destinations:
            raise ValueError(f"duplicate destination: {destination}")
        destinations.add(destination)
        source_path = (game_root / reference).resolve()
        if not _inside(source_path, repo_root):
            raise ValueError(f"source escapes repository root: {reference}")
        category = (
            "runtime-vendor" if destination.startswith("vendor/")
            else "development-reference"
        )
        specs.append({
            "reference": reference,
            "source_path": source_path.relative_to(repo_root).as_posix(),
            "destination": destination,
            "category": category,
            "license": metadata["license"],
            "license_evidence": metadata["license_evidence"],
            "sha256": metadata.get("sha256"),
        })
    return sorted(specs, key=lambda item: item["destination"])


def inventory_hashes(inventory: dict[str, Any]) -> dict[str, str]:
    hashes: dict[str, str] = {}
    for reference in inventory["parent_references"]:
        value = reference.get("sha256")
        if value:
            hashes.setdefault(reference["reference"], value)
    return hashes


def consumers_for(inventory: dict[str, Any], reference: str) -> list[dict[str, Any]]:
    consumers = {
        (item["consumer"], item["consumer_area"], item["line"])
        for item in inventory["parent_references"]
        if item["reference"] == reference
    }
    return [
        {"path": path, "area": area, "line": line}
        for path, area, line in sorted(consumers)
    ]


def render_license_notice(entries: list[dict[str, Any]], category: str) -> str:
    title = "Vendored runtime licenses" if category == "runtime-vendor" else "Reference licenses"
    lines = [f"# {title}", "", "Generated from the dependency inventory. Hashes are SHA-256.", ""]
    for entry in entries:
        if entry["category"] != category:
            continue
        lines.extend([
            f"## `{entry['destination']}`",
            "",
            f"- Source: `{entry['source_path']}`",
            f"- SHA-256: `{entry['sha256']}`",
            f"- License: {entry['license']}",
            f"- Evidence: {entry['license_evidence']}",
            "",
        ])
    return "\n".join(lines)


def expected_entries(
    game_root: Path,
    specs: list[dict[str, str]],
    inventory: dict[str, Any],
    require_sources: bool,
) -> list[dict[str, Any]]:
    repo_root = game_root.parent.resolve()
    recorded_hashes = inventory_hashes(inventory)
    entries: list[dict[str, Any]] = []
    for spec in specs:
        source = repo_root / spec["source_path"]
        expected_hash = spec.get("sha256") or recorded_hashes.get(spec["reference"])
        if not expected_hash:
            raise ValueError(
                f"policy and inventory have no hash for {spec['reference']}"
            )
        if require_sources and not source.is_file():
            raise ValueError(f"missing source: {spec['source_path']}")
        if source.is_file() and sha256_file(source) != expected_hash:
            raise ValueError(f"source hash diverges from inventory: {spec['source_path']}")
        entries.append({
            "category": spec["category"],
            "source_path": spec["source_path"],
            "destination": spec["destination"],
            "sha256": expected_hash,
            "license": spec["license"],
            "license_evidence": spec["license_evidence"],
            "source_preserved": source.is_file(),
            "consumers_at_inventory": consumers_for(inventory, spec["reference"]),
        })
    return entries


def manifest_document(entries: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "schema_version": 1,
        "operation": "additive-vendoring",
        "archive_authorized": False,
        "requirements": REQUIREMENTS,
        "source_removal_performed": False,
        "entries": entries,
    }


def sync(game_root: Path, policy: dict[str, Any], inventory: dict[str, Any]) -> dict[str, Any]:
    specs = build_specs(game_root, policy)
    entries = expected_entries(game_root, specs, inventory, require_sources=True)
    repo_root = game_root.parent.resolve()
    for entry in entries:
        source = repo_root / entry["source_path"]
        destination = game_root / entry["destination"]
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
        if sha256_file(destination) != entry["sha256"]:
            raise ValueError(f"copied hash mismatch: {entry['destination']}")
    (game_root / "vendor" / "LICENSES.md").write_text(
        render_license_notice(entries, "runtime-vendor"), encoding="utf-8"
    )
    (game_root / "reference" / "LICENSES.md").write_text(
        render_license_notice(entries, "development-reference"), encoding="utf-8"
    )
    manifest = manifest_document(entries)
    manifest_path = game_root / "tools" / "dependency-manifest.json"
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return manifest


def check(game_root: Path, policy: dict[str, Any], inventory: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    manifest_path = game_root / "tools" / "dependency-manifest.json"
    if not manifest_path.is_file():
        return ["missing tools/dependency-manifest.json"]
    manifest = load_json(manifest_path)
    try:
        specs = build_specs(game_root, policy)
        expected = expected_entries(game_root, specs, inventory, require_sources=False)
    except ValueError as error:
        return [str(error)]
    entries = manifest.get("entries", [])
    expected_by_destination = {entry["destination"]: entry for entry in expected}
    expected_destinations = set(expected_by_destination)
    actual_destinations = {entry.get("destination") for entry in entries}
    if expected_destinations != actual_destinations:
        errors.append("manifest destinations differ from inventory policy")
    immutable_fields = (
        "category", "source_path", "sha256", "license",
        "license_evidence", "consumers_at_inventory",
    )
    for entry in entries:
        destination_name = entry.get("destination")
        expected_entry = expected_by_destination.get(destination_name)
        if expected_entry and any(
            entry.get(field) != expected_entry.get(field) for field in immutable_fields
        ):
            errors.append(f"manifest metadata differs from inventory: {destination_name}")
        destination = game_root / (destination_name or "")
        if not destination.is_file():
            errors.append(f"missing local copy: {destination_name}")
        elif sha256_file(destination) != entry.get("sha256"):
            errors.append(f"local hash mismatch: {destination_name}")
        if not entry.get("license") or not entry.get("license_evidence"):
            errors.append(f"missing license metadata: {destination_name}")
        elif not license_is_approved(entry.get("license")):
            errors.append(f"unapproved license metadata: {destination_name}")
    for notice in ("vendor/LICENSES.md", "reference/LICENSES.md"):
        if not (game_root / notice).is_file():
            errors.append(f"missing license notice: {notice}")
    if manifest.get("archive_authorized") is not False:
        errors.append("vendoring manifest must not authorize archival")
    if manifest.get("source_removal_performed") is not False:
        errors.append("vendoring manifest must record no source removal")
    return errors


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="validate copies without writing")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    game_root = Path(__file__).resolve().parents[1]
    policy = load_json(game_root / "tools" / "dependency_inventory_policy.json")
    inventory = load_json(game_root / "tools" / "dependency-inventory.json")
    if args.check:
        errors = check(game_root, policy, inventory)
        if errors:
            for error in errors:
                print(f"FAIL: {error}")
            return 1
        print("PASS: all inventoried local copies, hashes, and licenses are valid")
        return 0
    manifest = sync(game_root, policy, inventory)
    print(f"Vendored {len(manifest['entries'])} inventoried dependencies; sources preserved")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
