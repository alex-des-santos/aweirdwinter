#!/usr/bin/env python3
"""Inventory and attest parent dependencies consumed by The Red Den.

Generation is deliberately read-only outside nsfw-game/tools.  The current
check and attestation modes never rewrite the persisted inventory.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import sys
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Iterable

CLASSIFICATIONS = {
    "workspace-required", "nsfw-runtime", "development-reference", "legacy-only",
}
PROTECTED_PATHS = {".git", ".gitignore", ".kiro", "nsfw-game"}
TEXT_SUFFIXES = {
    ".cfg", ".cjs", ".css", ".html", ".ini", ".js", ".json", ".lock",
    ".md", ".mjs", ".ps1", ".py", ".toml", ".txt", ".xml", ".yaml", ".yml",
}
EXPLICIT_PARENT_RE = re.compile(
    r"(?<![\w])(?P<ref>(?:\.\.[\\/])+(?:[A-Za-z0-9_. -]+[\\/])*[A-Za-z0-9_.-]+)"
)
PARENT_SERVED_URL_RE = re.compile(
    r"(?P<ref>https?://(?:localhost|127\.0\.0\.1)(?::\d+)?/nsfw-game(?:/[A-Za-z0-9_./-]*)?)"
)
PARENT_CWD_PATH_RE = re.compile(r"(?<![\w./-])(?P<ref>nsfw-game[\\/][A-Za-z0-9_./\\-]+)")
ROOT_SERVER_RE = re.compile(r"(?P<ref>node\s+dev-server\.js)")
HEX_SHA256_RE = re.compile(r"[0-9a-f]{64}")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def canonical_json_sha256(value: Any) -> str:
    payload = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def is_relative_to(path: Path, parent: Path) -> bool:
    try:
        path.relative_to(parent)
        return True
    except ValueError:
        return False


def is_reparse_point(path: Path) -> bool:
    """Return true for symlinks and Windows junction/reparse points."""
    try:
        if path.is_symlink():
            return True
        is_junction = getattr(path, "is_junction", None)
        if is_junction is not None and is_junction():
            return True
        attributes = getattr(path.lstat(), "st_file_attributes", 0)
        return bool(attributes & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0))
    except OSError:
        return False


def normalize_relative_path(value: object) -> str | None:
    if not isinstance(value, str) or not value or "\x00" in value:
        return None
    normalized = value.replace("\\", "/")
    candidate = PurePosixPath(normalized)
    if candidate.is_absolute() or any(part in {"", ".", ".."} for part in candidate.parts):
        return None
    if not candidate.parts or candidate.parts[0].endswith(":"):
        return None
    canonical = candidate.as_posix()
    return canonical if canonical not in {"", "."} else None


def is_excluded(relative: str, excluded: set[str]) -> bool:
    normalized = relative.replace("\\", "/")
    return any(
        normalized == entry.rstrip("/")
        or normalized.startswith(entry.rstrip("/") + "/")
        for entry in excluded
    )


def validate_exclusions(values: object, label: str) -> list[str]:
    if not isinstance(values, list):
        return [f"{label} must be an array"]
    errors: list[str] = []
    normalized: list[str] = []
    for value in values:
        path = normalize_relative_path(value)
        if path is None:
            errors.append(f"unsafe {label} path: {value}")
        else:
            normalized.append(path)
    if len(normalized) != len(set(normalized)):
        errors.append(f"duplicate {label} path")
    folded: dict[str, str] = {}
    for path in normalized:
        prior = folded.setdefault(path.casefold(), path)
        if prior != path:
            errors.append(f"case-colliding {label} paths: {prior}, {path}")
    return errors


def link_digest(path: Path) -> str:
    try:
        target = os.readlink(path)
    except OSError:
        target = str(path.resolve(strict=False))
    return hashlib.sha256(target.encode("utf-8")).hexdigest()


def collect_source_ledger(
    game_root: Path, exclusions: set[str]
) -> tuple[list[dict[str, str]], list[str]]:
    """Collect every non-excluded path without following links/reparse points."""
    root = game_root.resolve()
    ledger: list[dict[str, str]] = []
    errors: list[str] = []
    folded: dict[str, str] = {}

    def add_path(path: Path) -> bool:
        relative = path.relative_to(game_root).as_posix()
        if is_excluded(relative, exclusions):
            return False
        prior = folded.setdefault(relative.casefold(), relative)
        if prior != relative:
            errors.append(f"case-colliding source paths: {prior}, {relative}")
        if is_reparse_point(path):
            resolved = path.resolve(strict=False)
            if not is_relative_to(resolved, root):
                errors.append(f"source link escapes game root: {relative}")
            ledger.append({"path": relative, "type": "link", "sha256": link_digest(path)})
            return False
        if path.is_dir():
            ledger.append({"path": relative, "type": "directory"})
            return True
        if path.is_file():
            ledger.append({"path": relative, "type": "file", "sha256": sha256_file(path)})
            return False
        errors.append(f"unsupported source path type: {relative}")
        return False

    for current, directories, files in os.walk(game_root, topdown=True, followlinks=False):
        current_path = Path(current)
        kept: list[str] = []
        for name in sorted(directories, key=lambda item: (item.casefold(), item)):
            child = current_path / name
            if add_path(child):
                kept.append(name)
        directories[:] = kept
        for name in sorted(files, key=lambda item: (item.casefold(), item)):
            add_path(current_path / name)
    ledger.sort(key=lambda entry: (entry["path"].casefold(), entry["path"]))
    return ledger, errors


def source_tree_sha256(ledger: list[dict[str, str]]) -> str:
    return canonical_json_sha256(ledger)


def sha256_path(path: Path, exclusions: set[str] | None = None) -> str:
    """Return a deterministic digest for a file, link, or directory tree."""
    exclusions = exclusions or set()
    if is_reparse_point(path):
        return link_digest(path)
    if path.is_file():
        return sha256_file(path)
    ledger, _ = collect_source_ledger(path, exclusions)
    return source_tree_sha256(ledger)


def consumer_area(relative_path: Path) -> str:
    parts = relative_path.parts
    suffix = relative_path.suffix.lower()
    if "test" in parts or relative_path.name.startswith("test_"):
        return "tests"
    if "tools" in parts and "package" in relative_path.stem:
        return "packaging"
    if "tools" in parts and "server" in relative_path.stem:
        return "server"
    if suffix == ".md":
        return "maintained-documentation"
    if suffix in {".json", ".toml", ".yaml", ".yml", ".ini", ".cfg"}:
        return "configuration"
    if "tools" in parts:
        return "tooling"
    return "runtime"


def iter_maintained_text_files(game_root: Path, excluded: set[str]) -> Iterable[Path]:
    for path in sorted(game_root.rglob("*"), key=lambda item: item.as_posix()):
        if is_reparse_point(path):
            continue
        if not path.is_file() or path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        relative = path.relative_to(game_root).as_posix()
        if is_excluded(relative, excluded) or any(
            part in {"screenshots", "__pycache__"} for part in path.parts
        ):
            continue
        yield path


def resolve_reference(kind: str, reference: str, consumer: Path, repo_root: Path) -> Path:
    if kind == "relative-parent":
        return (consumer.parent / Path(reference.replace("\\", "/"))).resolve()
    if kind == "parent-served-url":
        url_path = reference.split("/nsfw-game", 1)[1].lstrip("/")
        return (repo_root / "nsfw-game" / url_path).resolve()
    if kind == "root-server-command":
        return (repo_root / "dev-server.js").resolve()
    return (repo_root / Path(reference.replace("\\", "/"))).resolve()


def target_root_item(target: Path, repo_root: Path) -> str | None:
    if not is_relative_to(target, repo_root):
        return None
    relative = target.relative_to(repo_root)
    return relative.parts[0] if relative.parts else None


def scan_parent_references(
    repo_root: Path, game_root: Path, policy: dict[str, Any]
) -> list[dict[str, Any]]:
    references: list[dict[str, Any]] = []
    excluded = set(policy.get("scan_exclude", []))
    dependency_metadata = policy.get("dependency_metadata", {})
    patterns = (
        ("relative-parent", EXPLICIT_PARENT_RE),
        ("parent-served-url", PARENT_SERVED_URL_RE),
        ("parent-cwd-path", PARENT_CWD_PATH_RE),
        ("root-server-command", ROOT_SERVER_RE),
    )
    for consumer in iter_maintained_text_files(game_root, excluded):
        text = consumer.read_text(encoding="utf-8", errors="replace")
        consumer_relative = consumer.relative_to(game_root)
        seen: set[tuple[int, str, str]] = set()
        for line_number, line in enumerate(text.splitlines(), start=1):
            for kind, pattern in patterns:
                for match in pattern.finditer(line):
                    reference = match.group("ref").rstrip(".,:;`')\"]}")
                    key = (line_number, kind, reference)
                    if key in seen:
                        continue
                    seen.add(key)
                    target = resolve_reference(kind, reference, consumer, repo_root)
                    if kind == "relative-parent" and is_relative_to(target, game_root):
                        continue
                    root_item = target_root_item(target, repo_root)
                    metadata = dependency_metadata.get(reference, {})
                    item: dict[str, Any] = {
                        "consumer": consumer_relative.as_posix(),
                        "consumer_area": consumer_area(consumer_relative),
                        "line": line_number,
                        "kind": kind,
                        "reference": reference,
                        "resolved_path": target.relative_to(repo_root).as_posix()
                        if is_relative_to(target, repo_root) else str(target),
                        "target_root_item": root_item,
                        "exists": target.exists(),
                        "proposed_replacement": metadata.get(
                            "proposed_replacement",
                            policy.get("replacement_defaults", {}).get(kind),
                        ),
                    }
                    if target.is_file():
                        item["sha256"] = sha256_file(target)
                    if metadata:
                        item["license"] = metadata.get("license")
                        item["license_evidence"] = metadata.get("license_evidence")
                    references.append(item)
    return sorted(
        references,
        key=lambda item: (item["consumer"], item["line"], item["kind"], item["reference"]),
    )


def classify_root(repo_root: Path, policy: dict[str, Any]) -> list[dict[str, Any]]:
    configured = policy.get("root_items", {})
    actual = {path.name for path in repo_root.iterdir()}
    missing_policy = sorted(actual - set(configured))
    stale_policy = sorted(set(configured) - actual)
    if missing_policy or stale_policy:
        details = []
        if missing_policy:
            details.append(f"unclassified root items: {', '.join(missing_policy)}")
        if stale_policy:
            details.append(f"policy paths not found: {', '.join(stale_policy)}")
        raise ValueError("; ".join(details))
    items: list[dict[str, Any]] = []
    for name in sorted(actual):
        path = repo_root / name
        decision = configured[name]
        classification = decision.get("classification")
        if classification not in CLASSIFICATIONS:
            raise ValueError(f"invalid classification for {name}: {classification}")
        hash_exclusions = set(policy.get("hash_exclude", {}).get(name, []))
        items.append({
            "path": name,
            "type": "symlink" if is_reparse_point(path) else "directory" if path.is_dir() else "file",
            "classification": classification,
            "evidence": decision.get("evidence", ""),
            "proposed_destination": decision.get("proposed_destination"),
            "sha256": sha256_path(path, hash_exclusions),
            "hash_exclusions": sorted(hash_exclusions),
        })
    return items


def validate_inventory(
    root_items: list[dict[str, Any]], references: list[dict[str, Any]], policy: dict[str, Any]
) -> list[str]:
    errors: list[str] = []
    by_path = {item["path"]: item for item in root_items}
    allowlist = set(policy.get("non_movable_allowlist", []))
    errors.extend(validate_exclusions(policy.get("scan_exclude", []), "scan exclusion"))
    for root_name, exclusions in policy.get("hash_exclude", {}).items():
        errors.extend(validate_exclusions(exclusions, f"hash exclusion for {root_name}"))
    for protected in sorted(PROTECTED_PATHS):
        if protected not in allowlist:
            errors.append(f"protected path missing from non-movable allowlist: {protected}")
        if protected not in by_path:
            errors.append(f"protected path missing from repository root: {protected}")
    for name in allowlist:
        item = by_path.get(name)
        if not item:
            errors.append(f"allowlisted path missing from repository root: {name}")
        elif item["classification"] == "legacy-only":
            errors.append(f"allowlisted path cannot be legacy-only: {name}")
    for item in root_items:
        if item["classification"] != "legacy-only" and item["path"] not in allowlist:
            errors.append(f"preserved path missing from non-movable allowlist: {item['path']}")
    for reference in references:
        target = reference.get("target_root_item")
        if not reference["exists"] and reference["kind"] == "relative-parent":
            errors.append(
                f"missing parent dependency: {reference['consumer']}:{reference['line']} "
                f"-> {reference['reference']}"
            )
        if target in by_path and by_path[target]["classification"] == "legacy-only":
            errors.append(f"active consumer targets legacy-only root item: {reference['consumer']} -> {target}")
    found_by_reference: dict[str, list[dict[str, Any]]] = {}
    for reference in references:
        found_by_reference.setdefault(reference["reference"], []).append(reference)
    metadata = policy.get("dependency_metadata", {})
    for required in policy.get("required_references", []):
        matches = found_by_reference.get(required, [])
        if not matches:
            errors.append(f"required parent reference was not detected: {required}")
            continue
        runtime_matches = [
            ref for ref in matches
            if ref["kind"] == "relative-parent" and ref["consumer_area"] == "runtime"
        ]
        if not runtime_matches:
            errors.append(f"required parent reference has no runtime consumer: {required}")
            continue
        required_metadata = metadata.get(required, {})
        for field in ("license", "license_evidence", "proposed_replacement"):
            if not required_metadata.get(field):
                errors.append(f"required parent reference missing {field}: {required}")
        for reference in runtime_matches:
            if not reference.get("sha256"):
                errors.append(f"required parent reference missing target hash: {reference['consumer']} -> {required}")
    return errors


def _validate_path_entries(entries: object, label: str) -> tuple[dict[str, dict[str, Any]], list[str]]:
    errors: list[str] = []
    indexed: dict[str, dict[str, Any]] = {}
    folded: dict[str, str] = {}
    if not isinstance(entries, list):
        return indexed, [f"current inventory {label} must be an array"]
    for entry in entries:
        if not isinstance(entry, dict):
            errors.append(f"current inventory {label} entry must be an object")
            continue
        value = entry.get("path")
        relative = normalize_relative_path(value)
        if relative is None:
            errors.append(f"unsafe current {label} path: {value}")
            continue
        if relative in indexed:
            errors.append(f"duplicate current {label} path: {relative}")
            continue
        prior = folded.setdefault(relative.casefold(), relative)
        if prior != relative:
            errors.append(f"case-colliding current {label} paths: {prior}, {relative}")
        indexed[relative] = entry
    return indexed, errors


def scanned_files_digest(scanned_files: list[dict[str, Any]]) -> str:
    normalized = [
        {"path": entry["path"], "consumer_area": entry["consumer_area"], "sha256": entry["sha256"]}
        for entry in sorted(scanned_files, key=lambda item: item["path"])
    ]
    return canonical_json_sha256(normalized)


def validate_current_inventory(
    game_root: Path, inventory: dict[str, Any], policy: dict[str, Any]
) -> tuple[list[str], dict[str, str]]:
    """Validate persisted inventory, policy binding, complete ledger, and hashes."""
    errors: list[str] = []
    scan_exclude = policy.get("scan_exclude", [])
    hash_exclude = policy.get("hash_exclude", {}).get("nsfw-game", [])
    errors.extend(validate_exclusions(scan_exclude, "scan exclusion"))
    errors.extend(validate_exclusions(hash_exclude, "hash exclusion for nsfw-game"))
    if inventory.get("policy_sha256") != canonical_json_sha256(policy):
        errors.append("current inventory policy hash mismatch")
    if inventory.get("scope", {}).get("scan_exclusions") != scan_exclude:
        errors.append("current inventory scan exclusions diverge from policy")
    if inventory.get("validation", {}).get("status") != "PASS":
        errors.append("current inventory validation status is not PASS")

    persisted_scanned, entry_errors = _validate_path_entries(
        inventory.get("scanned_files"), "scanned file"
    )
    errors.extend(entry_errors)
    current_scanned = [
        {
            "path": path.relative_to(game_root).as_posix(),
            "consumer_area": consumer_area(path.relative_to(game_root)),
            "sha256": sha256_file(path),
        }
        for path in iter_maintained_text_files(game_root, set(scan_exclude))
    ]
    current_scanned_by_path = {entry["path"]: entry for entry in current_scanned}
    for path in sorted(set(persisted_scanned) - set(current_scanned_by_path)):
        errors.append(f"current scanned file does not exist: {path}")
    for path in sorted(set(current_scanned_by_path) - set(persisted_scanned)):
        errors.append(f"unexpected current scanned file: {path}")
    for path in sorted(set(persisted_scanned) & set(current_scanned_by_path)):
        entry = persisted_scanned[path]
        expected_hash = entry.get("sha256")
        if not isinstance(expected_hash, str) or not HEX_SHA256_RE.fullmatch(expected_hash):
            errors.append(f"current scanned file has invalid sha256: {path}")
        elif current_scanned_by_path[path]["sha256"] != expected_hash:
            errors.append(f"current scanned file hash mismatch: {path}")

    persisted_ledger, ledger_errors = _validate_path_entries(
        inventory.get("source_ledger"), "source ledger"
    )
    errors.extend(ledger_errors)
    current_ledger, source_errors = collect_source_ledger(game_root, set(hash_exclude))
    errors.extend(source_errors)
    current_ledger_by_path = {entry["path"]: entry for entry in current_ledger}
    for path in sorted(set(persisted_ledger) - set(current_ledger_by_path)):
        errors.append(f"current source path does not exist: {path}")
    for path in sorted(set(current_ledger_by_path) - set(persisted_ledger)):
        errors.append(f"unexpected current source path: {path}")
    for path in sorted(set(persisted_ledger) & set(current_ledger_by_path)):
        expected = persisted_ledger[path]
        actual = current_ledger_by_path[path]
        if expected.get("type") != actual["type"]:
            errors.append(f"current source path type mismatch: {path}")
        elif actual["type"] in {"file", "link"}:
            digest = expected.get("sha256")
            if not isinstance(digest, str) or not HEX_SHA256_RE.fullmatch(digest):
                errors.append(f"current source path has invalid sha256: {path}")
            elif digest != actual["sha256"]:
                errors.append(f"current source path hash mismatch: {path}")

    tree_digest = source_tree_sha256(current_ledger)
    scan_digest = scanned_files_digest(current_scanned)
    if inventory.get("source_tree_sha256") != tree_digest:
        errors.append("current source tree hash mismatch")
    if inventory.get("scanned_files_digest") != scan_digest:
        errors.append("current scanned files digest mismatch")
    game_item = next(
        (item for item in inventory.get("root_items", []) if item.get("path") == "nsfw-game"),
        None,
    )
    if not game_item or game_item.get("sha256") != tree_digest:
        errors.append("current inventory nsfw-game root hash mismatch")
    return errors, {"sourceTreeSha256": tree_digest, "scannedFilesDigest": scan_digest}


def validate_current_scanned_files(
    game_root: Path, inventory: dict[str, Any], policy: dict[str, Any] | None = None
) -> list[str]:
    """Compatibility wrapper; with policy, validate the complete current inventory."""
    if policy is not None:
        return validate_current_inventory(game_root, inventory, policy)[0]
    errors: list[str] = []
    entries, entry_errors = _validate_path_entries(inventory.get("scanned_files"), "scanned file")
    errors.extend(entry_errors)
    root = game_root.resolve()
    for relative, entry in entries.items():
        target = game_root / Path(relative)
        resolved = target.resolve(strict=False)
        if not is_relative_to(resolved, root):
            errors.append(f"unsafe current scanned file path: {relative}")
        elif not target.is_file():
            errors.append(f"current scanned file does not exist: {relative}")
        else:
            expected_hash = entry.get("sha256")
            if not isinstance(expected_hash, str) or not HEX_SHA256_RE.fullmatch(expected_hash):
                errors.append(f"current scanned file has invalid sha256: {relative}")
            elif sha256_file(target) != expected_hash:
                errors.append(f"current scanned file hash mismatch: {relative}")
    return errors


def create_attestation(
    game_root: Path,
    inventory: dict[str, Any],
    policy: dict[str, Any],
    inventory_path: Path | None = None,
    policy_path: Path | None = None,
) -> dict[str, Any]:
    errors, digests = validate_current_inventory(game_root, inventory, policy)
    return {
        "schemaVersion": 1,
        "status": "PASS" if not errors else "FAIL",
        "inventorySha256": sha256_file(inventory_path) if inventory_path else canonical_json_sha256(inventory),
        "policySha256": sha256_file(policy_path) if policy_path else canonical_json_sha256(policy),
        **digests,
        "errors": errors,
    }


def build_inventory(repo_root: Path, game_root: Path, policy: dict[str, Any]) -> dict[str, Any]:
    root_items = classify_root(repo_root, policy)
    scanned_paths = list(iter_maintained_text_files(game_root, set(policy.get("scan_exclude", []))))
    references = scan_parent_references(repo_root, game_root, policy)
    scanned_files = [
        {
            "path": path.relative_to(game_root).as_posix(),
            "consumer_area": consumer_area(path.relative_to(game_root)),
            "sha256": sha256_file(path),
        }
        for path in scanned_paths
    ]
    hash_exclusions = set(policy.get("hash_exclude", {}).get("nsfw-game", []))
    source_ledger, source_errors = collect_source_ledger(game_root, hash_exclusions)
    tree_digest = source_tree_sha256(source_ledger)
    game_item = next((item for item in root_items if item["path"] == "nsfw-game"), None)
    if game_item is not None:
        game_item["sha256"] = tree_digest
    consumers_by_root: dict[str, list[dict[str, Any]]] = {}
    for reference in references:
        target = reference.get("target_root_item")
        if target is not None:
            consumers_by_root.setdefault(target, []).append({
                key: reference[key]
                for key in ("consumer", "consumer_area", "line", "kind", "reference")
            })
    for item in root_items:
        item["consumers"] = consumers_by_root.get(item["path"], [])
    errors = validate_inventory(root_items, references, policy) + source_errors
    areas = (
        "runtime", "tests", "server", "packaging", "configuration",
        "maintained-documentation", "tooling",
    )
    area_counts = {area: 0 for area in areas}
    scan_coverage = {area: {"files_scanned": 0, "parent_references": 0} for area in areas}
    for scanned in scanned_files:
        scan_coverage[scanned["consumer_area"]]["files_scanned"] += 1
    for reference in references:
        area = reference["consumer_area"]
        area_counts[area] += 1
        scan_coverage[area]["parent_references"] += 1
    return {
        "schema_version": 2,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "policy_sha256": canonical_json_sha256(policy),
        "source_tree_sha256": tree_digest,
        "scanned_files_digest": scanned_files_digest(scanned_files),
        "scope": {
            "repository_root": str(repo_root), "game_root": str(game_root),
            "operation": "inventory-only", "archive_authorized": False,
            "scanned_consumer_areas": list(areas),
            "scan_exclusions": policy.get("scan_exclude", []),
            "source_tree_exclusions": sorted(hash_exclusions),
        },
        "requirements": ["14.1", "14.2", "14.4", "14.11", "14.13"],
        "commands": [
            "powershell -ExecutionPolicy Bypass -File tools/bootstrap_venv.ps1",
            r".venv\Scripts\python.exe tools\dependency_inventory.py --check",
            r".venv\Scripts\python.exe tools\dependency_inventory.py --attestation",
            r'.venv\Scripts\python.exe -m unittest discover -s tools -p "test_*.py"',
        ],
        "root_items": root_items,
        "non_movable_allowlist": policy["non_movable_allowlist"],
        "proposed_move_list": {
            "authorized": False,
            "reason": "Task 1.1 only classifies paths; archival requires standalone gate PASS.",
            "paths": [item["path"] for item in root_items if item["classification"] == "legacy-only"],
        },
        "parent_references": references,
        "scanned_files": scanned_files,
        "source_ledger": source_ledger,
        "scan_coverage": scan_coverage,
        "reference_coverage": area_counts,
        "moved_paths": [],
        "rollback": {
            "required_now": False,
            "procedure": [
                "No repository-root path is moved by this command.",
                "To revert task 1.1, remove only the generated inventory JSON/Markdown and tooling files.",
                "Future archival rollback must restore moves in reverse order and verify inventory hashes.",
            ],
        },
        "validation": {"status": "PASS" if not errors else "FAIL", "errors": errors},
    }


def render_markdown(inventory: dict[str, Any]) -> str:
    lines = [
        "# Parent Dependency Inventory", "", f"Generated: `{inventory['generated_at']}`",
        f"Validation: **{inventory['validation']['status']}**",
        "Archive authorized: **no** (inventory-only task)", "", "## Root classification", "",
        "| Path | Classification | SHA-256 | Consumers | Evidence | Proposed destination |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for item in inventory["root_items"]:
        evidence = item["evidence"].replace("|", "\\|")
        consumers = ", ".join(sorted({c["consumer"] for c in item.get("consumers", [])})) or "-"
        lines.append(
            f"| `{item['path']}` | `{item['classification']}` | `{item['sha256']}` | "
            f"{consumers.replace('|', '\\|')} | {evidence} | "
            f"`{item['proposed_destination'] or 'preserve-at-root'}` |"
        )
    lines.extend(["", "## Scan coverage", "", "| Area | Maintained files scanned | Parent references |", "| --- | ---: | ---: |"])
    for area, coverage in inventory["scan_coverage"].items():
        lines.append(f"| `{area}` | {coverage['files_scanned']} | {coverage['parent_references']} |")
    lines.extend(["", "## Scanned maintained files", "", "| Consumer | Area | SHA-256 |", "| --- | --- | --- |"])
    for scanned in inventory["scanned_files"]:
        lines.append(f"| `{scanned['path']}` | `{scanned['consumer_area']}` | `{scanned['sha256']}` |")
    lines.extend(["", "## Non-movable allowlist", "", *[f"- `{path}`" for path in inventory["non_movable_allowlist"]], "", "## Parent references", "", "| Consumer | Area | Line | Reference | Target | SHA-256 | License | License evidence | Replacement |", "| --- | --- | ---: | --- | --- | --- | --- | --- | --- |"])
    for ref in inventory["parent_references"]:
        lines.append(
            f"| `{ref['consumer']}` | `{ref['consumer_area']}` | {ref['line']} | `{ref['reference']}` | "
            f"`{ref['resolved_path']}` | `{ref.get('sha256', '-')}` | "
            f"{(ref.get('license') or '-').replace('|', '\\|')} | "
            f"{(ref.get('license_evidence') or '-').replace('|', '\\|')} | "
            f"`{ref.get('proposed_replacement') or 'review-required'}` |"
        )
    lines.extend(["", "## Proposed move list (not authorized)", "", *[f"- `{path}`" for path in inventory["proposed_move_list"]["paths"]], "", "## Commands and rollback", "", *[f"- Command: `{command}`" for command in inventory["commands"]], *[f"- Rollback: {step}" for step in inventory["rollback"]["procedure"]], "", "## Validation errors", ""])
    lines.extend([f"- {error}" for error in inventory["validation"]["errors"]] or ["- None."])
    return "\n".join(lines) + "\n"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    script = Path(__file__).resolve()
    default_game = script.parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=default_game.parent)
    parser.add_argument("--game-root", type=Path, default=default_game)
    parser.add_argument("--policy", type=Path, default=script.with_name("dependency_inventory_policy.json"))
    parser.add_argument("--output", type=Path, default=script.with_name("dependency-inventory.json"))
    parser.add_argument("--markdown", type=Path, default=script.with_name("dependency-inventory.md"))
    parser.add_argument("--check", action="store_true", help="return non-zero when generated validation fails")
    parser.add_argument("--check-current", action="store_true", help="validate persisted inventory without rewriting it")
    parser.add_argument("--attestation", "--attest", action="store_true", help="emit current validation as gate-consumable JSON without rewriting inventory")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    repo_root = args.repo_root.resolve()
    game_root = args.game_root.resolve()
    try:
        policy = json.loads(args.policy.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        print(f"policy failed: {error}", file=sys.stderr)
        return 2
    if args.check_current or args.attestation:
        try:
            current = json.loads(args.output.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            print(f"current inventory failed: {error}", file=sys.stderr)
            return 2
        attestation = create_attestation(game_root, current, policy, args.output, args.policy)
        if args.attestation:
            print(json.dumps(attestation, sort_keys=True))
        elif attestation["errors"]:
            for error in attestation["errors"]:
                print(f"FAIL: {error}")
        else:
            print(
                f"PASS: current inventory attested; source tree {attestation['sourceTreeSha256']}, "
                f"scanned files {attestation['scannedFilesDigest']}"
            )
        return 0 if attestation["status"] == "PASS" else 1
    try:
        inventory = build_inventory(repo_root, game_root, policy)
    except (OSError, ValueError) as error:
        print(f"inventory failed: {error}", file=sys.stderr)
        return 2
    args.output.write_text(json.dumps(inventory, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    args.markdown.write_text(render_markdown(inventory), encoding="utf-8")
    status = inventory["validation"]["status"]
    print(
        f"{status}: {len(inventory['root_items'])} root items, "
        f"{len(inventory['parent_references'])} parent references; "
        f"wrote {args.output.name} and {args.markdown.name}"
    )
    return 1 if args.check and status != "PASS" else 0


if __name__ == "__main__":
    raise SystemExit(main())
