#!/usr/bin/env python3
"""Archive an approved legacy move list and restore it from its inverse plan."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any

import active_reference_audit
import dependency_inventory
import standalone_gate

GAME_ROOT = Path(__file__).resolve().parents[1]
REPOSITORY_ROOT = GAME_ROOT.parent
MANIFEST_PATH = GAME_ROOT / "tools" / "dependency-inventory.json"
EVIDENCE_PATH = GAME_ROOT / "gate-evidence" / "pre-archive-standalone.json"
ROLLBACK_PATH = GAME_ROOT / "gate-evidence" / "archive-rollback.json"
POST_ARCHIVE_EVIDENCE_PATH = GAME_ROOT / "gate-evidence" / "post-archive-standalone.json"
REQUIREMENTS = ("14.7", "14.8", "14.11", "14.12", "14.14")


class ArchiverError(RuntimeError):
    """Raised when archival or rollback safety checks fail."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _write_atomic(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    temporary.replace(path)


def _load_object(path: Path, label: str) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ArchiverError(f"{label} is unavailable or invalid: {error}") from error
    if not isinstance(value, dict):
        raise ArchiverError(f"{label} must be a JSON object")
    return value


def move_list_digest(paths: list[str]) -> str:
    """Return the stable digest used to bind a move list to gate evidence."""
    encoded = json.dumps(paths, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _safe_root_name(value: Any, label: str) -> str:
    if not isinstance(value, str) or not value:
        raise ArchiverError(f"{label} must be a non-empty root-relative path")
    path = PurePosixPath(value.replace("\\", "/"))
    if path.is_absolute() or len(path.parts) != 1 or path.parts[0] in {".", "..", "_legacy"}:
        raise ArchiverError(f"unsafe {label}: {value!r}")
    return path.as_posix()


def _approved_destination(source: str, value: Any) -> str:
    if not isinstance(value, str):
        raise ArchiverError(f"missing destination for {source}")
    normalized = PurePosixPath(value.replace("\\", "/"))
    expected = PurePosixPath("_legacy") / source
    if normalized.is_absolute() or normalized != expected:
        raise ArchiverError(
            f"destination for {source} must be exactly {expected.as_posix()}"
        )
    return normalized.as_posix()


def _path_exists(path: Path) -> bool:
    return path.exists() or path.is_symlink()


def _validate_scope(manifest: dict[str, Any], repository_root: Path, game_root: Path) -> None:
    scope = manifest.get("scope")
    if not isinstance(scope, dict):
        raise ArchiverError("manifest scope is missing")
    try:
        recorded_repository = Path(scope["repository_root"]).resolve()
        recorded_game = Path(scope["game_root"]).resolve()
    except (KeyError, TypeError) as error:
        raise ArchiverError("manifest scope paths are missing") from error
    if recorded_repository != repository_root or recorded_game != game_root:
        raise ArchiverError("manifest scope does not match the selected repository")
    if scope.get("operation") != "inventory-only":
        raise ArchiverError("manifest was not produced by the inventory operation")


def _validate_approval(
    manifest_path: Path,
    manifest: dict[str, Any],
    evidence: dict[str, Any],
    paths: list[str],
) -> tuple[str, str]:
    manifest_hash = dependency_inventory.sha256_file(manifest_path)
    approval = evidence.get("archiveApproval")
    if not isinstance(approval, dict) or approval.get("approved") is not True:
        raise ArchiverError("gate evidence does not approve an archive manifest")
    if approval.get("manifestSha256") != manifest_hash:
        raise ArchiverError("approved manifest hash differs from the supplied manifest")
    if approval.get("moveList") != paths:
        raise ArchiverError("move list differs from the list approved by the gate")
    digest = move_list_digest(paths)
    if approval.get("moveListSha256") != digest:
        raise ArchiverError("approved move-list hash is invalid")
    return manifest_hash, digest


def prepare_archive(
    repository_root: Path,
    game_root: Path,
    manifest_path: Path,
    evidence_path: Path,
) -> dict[str, Any]:
    """Validate every precondition and return an inverse-capable plan without moving."""
    repository_root = repository_root.resolve(strict=True)
    game_root = game_root.resolve(strict=True)
    manifest_path = manifest_path.resolve(strict=True)
    evidence_path = evidence_path.resolve(strict=True)
    if game_root.parent != repository_root:
        raise ArchiverError("game root must be a direct child of the repository root")
    for artifact, label in ((manifest_path, "manifest"), (evidence_path, "gate evidence")):
        try:
            artifact.relative_to(game_root)
        except ValueError as error:
            raise ArchiverError(f"{label} must be stored beneath the game root") from error

    manifest = _load_object(manifest_path, "inventory manifest")
    evidence = _load_object(evidence_path, "standalone gate evidence")
    _validate_scope(manifest, repository_root, game_root)
    validation = manifest.get("validation", {})
    if validation.get("status") != "PASS" or validation.get("errors"):
        raise ArchiverError("inventory manifest validation is not PASS")

    allowed, reason = standalone_gate.archive_authorized(evidence_path, repository_root)
    if not allowed:
        raise ArchiverError(reason)

    proposed = manifest.get("proposed_move_list", {})
    raw_paths = proposed.get("paths")
    if not isinstance(raw_paths, list) or not raw_paths:
        raise ArchiverError("manifest move list must be a non-empty array")
    paths = [_safe_root_name(path, "move-list path") for path in raw_paths]
    if len(paths) != len(set(paths)):
        raise ArchiverError("manifest move list contains duplicate paths")
    manifest_hash, list_hash = _validate_approval(
        manifest_path, manifest, evidence, paths
    )

    root_items = manifest.get("root_items")
    if not isinstance(root_items, list):
        raise ArchiverError("manifest root_items must be an array")
    items: dict[str, dict[str, Any]] = {}
    for item in root_items:
        if not isinstance(item, dict):
            raise ArchiverError("manifest root item must be an object")
        name = _safe_root_name(item.get("path"), "root item")
        if name in items:
            raise ArchiverError(f"duplicate root item: {name}")
        items[name] = item

    allowlist = set(manifest.get("non_movable_allowlist", []))
    active_targets = {
        reference.get("target_root_item")
        for reference in manifest.get("parent_references", [])
        if isinstance(reference, dict)
    }
    audit_findings = active_reference_audit.audit(game_root)
    if audit_findings:
        first = audit_findings[0]
        raise ArchiverError(
            "active parent/legacy reference remains: "
            f"{first['path']}:{first['line']} [{first['rule']}]"
        )

    moves: list[dict[str, Any]] = []
    for order, source_name in enumerate(paths, start=1):
        item = items.get(source_name)
        if item is None:
            raise ArchiverError(f"move-list path has no root item: {source_name}")
        if item.get("classification") != "legacy-only":
            raise ArchiverError(f"move-list path is not legacy-only: {source_name}")
        if source_name in dependency_inventory.PROTECTED_PATHS or source_name in allowlist:
            raise ArchiverError(f"move-list path is protected: {source_name}")
        if item.get("consumers") or source_name in active_targets:
            raise ArchiverError(f"move-list path still has active consumers: {source_name}")
        destination_name = _approved_destination(
            source_name, item.get("proposed_destination")
        )
        source = repository_root / source_name
        destination = repository_root / destination_name
        if not _path_exists(source):
            raise ArchiverError(f"source path is missing: {source_name}")
        if _path_exists(destination):
            raise ArchiverError(f"destination path already exists: {destination_name}")
        actual_type = "symlink" if source.is_symlink() else "directory" if source.is_dir() else "file"
        if item.get("type") != actual_type:
            raise ArchiverError(f"source type diverges from manifest: {source_name}")
        exclusions = set(item.get("hash_exclusions", []))
        actual_hash = dependency_inventory.sha256_path(source, exclusions)
        if actual_hash != item.get("sha256"):
            raise ArchiverError(f"source hash diverges from manifest: {source_name}")
        moves.append({
            "order": order,
            "source": source_name,
            "destination": destination_name,
            "type": actual_type,
            "sha256": actual_hash,
            "hashExclusions": sorted(exclusions),
            "archiveResult": "PENDING",
            "rollbackOrder": len(paths) - order + 1,
            "rollbackResult": "PENDING",
        })

    return {
        "schemaVersion": 1,
        "operation": "manifest-driven-archive",
        "requirements": list(REQUIREMENTS),
        "generatedAt": _now(),
        "updatedAt": _now(),
        "repositoryRoot": str(repository_root),
        "gameRoot": str(game_root),
        "manifest": {"path": str(manifest_path), "sha256": manifest_hash},
        "approvedMoveListSha256": list_hash,
        "gateEvidence": {
            "path": str(evidence_path),
            "sha256": dependency_inventory.sha256_file(evidence_path),
            "decision": evidence.get("decision"),
            "archiveAllowed": evidence.get("archiveAllowed"),
        },
        "gateDecisions": {"preArchive": "PASS", "postArchive": "PENDING"},
        "commands": [],
        "preconditions": {"status": "PASS", "checkedPaths": len(moves), "errors": []},
        "moves": moves,
        "inverseOrder": [move["source"] for move in reversed(moves)],
        "archiveResult": "NOT_STARTED",
        "rollbackResult": "NOT_STARTED",
        "decision": "READY",
        "errors": [],
    }


def _move_path(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    attempts = 5
    for attempt in range(attempts):
        try:
            source.replace(destination)
            return
        except PermissionError:
            if attempt == attempts - 1:
                raise
            # Windows can transiently deny an otherwise valid same-volume rename
            # while filesystem/indexing handles are released. Keep retry bounded and
            # preserve replace semantics rather than falling back to a copy.
            time.sleep(0.01 * (attempt + 1))


def _recover_archive_failure(
    plan: dict[str, Any], repository_root: Path, moved: list[dict[str, Any]]
) -> bool:
    recovered = True
    for move in reversed(moved):
        source = repository_root / move["source"]
        destination = repository_root / move["destination"]
        try:
            if _path_exists(destination) and not _path_exists(source):
                _move_path(destination, source)
            move["rollbackResult"] = "RECOVERED"
            move["archiveResult"] = "ROLLED_BACK"
        except OSError as error:
            recovered = False
            move["rollbackResult"] = f"FAIL: {error}"
    legacy = repository_root / "_legacy"
    if legacy.is_dir():
        try:
            legacy.rmdir()
        except OSError:
            recovered = False
    return recovered


def archive(
    repository_root: Path,
    game_root: Path,
    manifest_path: Path,
    evidence_path: Path,
    rollback_path: Path,
    command: str = "manifest_archiver.py archive",
) -> dict[str, Any]:
    """Apply an approved move list after all hashes and preconditions pass."""
    plan = prepare_archive(repository_root, game_root, manifest_path, evidence_path)
    repository_root = repository_root.resolve()
    game_root = game_root.resolve()
    rollback_path = rollback_path.resolve()
    try:
        rollback_path.relative_to(game_root)
    except ValueError as error:
        raise ArchiverError("rollback plan must be stored beneath the game root") from error
    plan["commands"].append(command)
    _write_atomic(rollback_path, plan)

    moved: list[dict[str, Any]] = []
    try:
        (repository_root / "_legacy").mkdir()
        for move in plan["moves"]:
            source = repository_root / move["source"]
            destination = repository_root / move["destination"]
            _move_path(source, destination)
            moved.append(move)
            actual_hash = dependency_inventory.sha256_path(
                destination, set(move["hashExclusions"])
            )
            if actual_hash != move["sha256"]:
                raise ArchiverError(
                    f"destination hash mismatch after move: {move['destination']}"
                )
            move["archiveResult"] = "MOVED"
            move["movedAt"] = _now()
            plan["updatedAt"] = _now()
            _write_atomic(rollback_path, plan)
    except (OSError, ArchiverError) as error:
        plan["errors"].append(str(error))
        recovered = _recover_archive_failure(plan, repository_root, moved)
        plan["archiveResult"] = "FAIL"
        plan["rollbackResult"] = "RECOVERED" if recovered else "FAIL"
        plan["decision"] = "ABORTED_ROLLED_BACK" if recovered else "RECOVERY_REQUIRED"
        plan["updatedAt"] = _now()
        _write_atomic(rollback_path, plan)
        raise ArchiverError(str(error)) from error

    plan["archiveResult"] = "PASS"
    plan["decision"] = "ARCHIVED"
    plan["updatedAt"] = _now()
    _write_atomic(rollback_path, plan)
    return plan


def _rollback_preconditions(
    plan: dict[str, Any], repository_root: Path
) -> list[dict[str, Any]]:
    if plan.get("schemaVersion") != 1 or plan.get("operation") != "manifest-driven-archive":
        raise ArchiverError("unsupported rollback plan")
    if Path(plan.get("repositoryRoot", "")).resolve() != repository_root:
        raise ArchiverError("rollback plan belongs to another repository")
    if plan.get("decision") != "ARCHIVED" or plan.get("archiveResult") != "PASS":
        raise ArchiverError("rollback plan does not describe a completed archive")
    moves = plan.get("moves")
    if not isinstance(moves, list) or not moves:
        raise ArchiverError("rollback plan has no moves")

    ordered = sorted(moves, key=lambda item: item.get("rollbackOrder", 0))
    expected_orders = list(range(1, len(ordered) + 1))
    if [move.get("rollbackOrder") for move in ordered] != expected_orders:
        raise ArchiverError("rollback order is incomplete or duplicated")
    for move in ordered:
        source_name = _safe_root_name(move.get("source"), "rollback source")
        destination_name = _approved_destination(source_name, move.get("destination"))
        source = repository_root / source_name
        destination = repository_root / destination_name
        if _path_exists(source):
            raise ArchiverError(f"rollback source already exists: {source_name}")
        if not _path_exists(destination):
            raise ArchiverError(f"rollback destination is missing: {destination_name}")
        actual_hash = dependency_inventory.sha256_path(
            destination, set(move.get("hashExclusions", []))
        )
        if actual_hash != move.get("sha256"):
            raise ArchiverError(f"rollback hash diverges: {destination_name}")
    return ordered


def validate_post_archive(
    repository_root: Path,
    rollback_path: Path,
    evidence_path: Path,
    command: str = "manifest_archiver.py validate-post-archive",
) -> dict[str, Any]:
    """Bind a complete post-archive PASS after validating the inverse plan hashes."""
    repository_root = repository_root.resolve(strict=True)
    rollback_path = rollback_path.resolve(strict=True)
    evidence_path = evidence_path.resolve(strict=True)
    plan = _load_object(rollback_path, "rollback plan")
    game_root = Path(plan.get("gameRoot", "")).resolve(strict=True)
    for artifact, label in ((rollback_path, "rollback plan"),
                            (evidence_path, "post-archive evidence")):
        try:
            artifact.relative_to(game_root)
        except ValueError as error:
            raise ArchiverError(f"{label} must be stored beneath the game root") from error

    _rollback_preconditions(plan, repository_root)
    evidence = _load_object(evidence_path, "post-archive evidence")
    checks = {item.get("name"): item for item in evidence.get("checks", [])
              if isinstance(item, dict)}
    failed = [name for name in standalone_gate.POST_ARCHIVE_REQUIRED_CHECKS
              if checks.get(name, {}).get("status") != "PASS"]
    legacy = evidence.get("legacyState", {})
    before = legacy.get("before", {}) if isinstance(legacy, dict) else {}
    after = legacy.get("after", {}) if isinstance(legacy, dict) else {}
    if evidence.get("gate") != "post-archive-standalone" or evidence.get("phase") != "post-archive":
        raise ArchiverError("evidence is not a post-archive standalone gate")
    if evidence.get("decision") != "PASS" or failed:
        raise ArchiverError("post-archive gate is not PASS" + (f": {', '.join(failed)}" if failed else ""))
    if evidence.get("archiveAllowed") is not False:
        raise ArchiverError("post-archive evidence must not authorize another archive")
    if evidence.get("missingPaths") or evidence.get("defects"):
        raise ArchiverError("post-archive evidence contains missing paths or defects")
    if not before.get("exists") or before != after:
        raise ArchiverError("post-archive evidence did not preserve _legacy unchanged")

    approval = evidence.get("archiveApproval")
    if not isinstance(approval, dict):
        raise ArchiverError("post-archive evidence has no current manifest binding")
    manifest_reference = approval.get("manifest")
    if not isinstance(manifest_reference, str) or not manifest_reference:
        raise ArchiverError("post-archive manifest path is missing")
    relative_manifest = Path(manifest_reference.replace("\\", "/"))
    if relative_manifest.is_absolute() or ".." in relative_manifest.parts:
        raise ArchiverError("post-archive manifest path is unsafe")
    current_manifest_path = (game_root / relative_manifest).resolve(strict=True)
    try:
        current_manifest_path.relative_to(game_root)
    except ValueError as error:
        raise ArchiverError("post-archive manifest is outside the game root") from error
    current_manifest_sha = dependency_inventory.sha256_file(current_manifest_path)
    if approval.get("manifestSha256") != current_manifest_sha:
        raise ArchiverError("post-archive evidence manifest hash differs from current manifest")

    current_manifest = _load_object(current_manifest_path, "current inventory manifest")
    _validate_scope(current_manifest, repository_root, game_root)
    validation = current_manifest.get("validation", {})
    if validation.get("status") != "PASS" or validation.get("errors"):
        raise ArchiverError("current inventory manifest validation is not PASS")
    raw_paths = current_manifest.get("proposed_move_list", {}).get("paths")
    if not isinstance(raw_paths, list):
        raise ArchiverError("current inventory move list must be an array")

    archived_moves = plan.get("moves", [])
    archived_paths = [
        _safe_root_name(move.get("source"), "archived move-list path")
        for move in archived_moves
    ]
    archived_move_digest = move_list_digest(archived_paths)
    if (archived_move_digest != plan.get("approvedMoveListSha256") or
            approval.get("moveListSha256") != archived_move_digest or
            approval.get("moveList") != archived_paths):
        raise ArchiverError("post-archive move list diverges from the archived plan")

    current_paths = [_safe_root_name(path, "current move-list path") for path in raw_paths]
    if current_paths and current_paths != archived_paths:
        raise ArchiverError("current inventory move list diverges from the archived plan")

    if current_paths:
        current_items = {
            item.get("path"): item for item in current_manifest.get("root_items", [])
            if isinstance(item, dict)
        }
        for move in archived_moves:
            source = move.get("source")
            item = current_items.get(source, {})
            if (item.get("classification") != "legacy-only" or item.get("consumers") or
                    item.get("proposed_destination") != move.get("destination") or
                    item.get("type") != move.get("type") or
                    item.get("sha256") != move.get("sha256")):
                raise ArchiverError(f"current inventory metadata diverges for archived path: {source}")

    if "archiveManifest" not in plan:
        plan["archiveManifest"] = dict(plan.get("manifest", {}))
    plan["currentManifest"] = {
        "path": str(current_manifest_path),
        "sha256": current_manifest_sha,
        "validationStatus": "PASS",
        "moveListSha256": archived_move_digest,
        "boundAt": _now(),
    }
    property_check = checks.get("python-properties", {})
    plan["commands"].append(command)
    plan["gateDecisions"]["postArchive"] = "PASS"
    plan["postArchiveEvidence"] = {
        "path": str(evidence_path),
        "sha256": dependency_inventory.sha256_file(evidence_path),
        "decision": evidence.get("decision"),
        "checksPassed": evidence.get("resultCounts", {}).get("checksPassed"),
        "assertionsPassed": evidence.get("resultCounts", {}).get("assertionsPassed"),
    }
    plan["rollbackVerification"] = {
        "status": "PASS",
        "method": "inverse-plan preconditions plus Property 21 fixture coverage",
        "pythonPropertiesStatus": property_check.get("status"),
        "pythonPropertiesLog": property_check.get("log"),
    }
    plan["rollbackResult"] = "VERIFIED_NOT_EXECUTED"
    plan["updatedAt"] = _now()
    _write_atomic(rollback_path, plan)
    return plan


def rollback(
    repository_root: Path,
    rollback_path: Path,
    command: str = "manifest_archiver.py rollback",
) -> dict[str, Any]:
    """Restore every archived path in recorded inverse order after full validation."""
    repository_root = repository_root.resolve(strict=True)
    rollback_path = rollback_path.resolve(strict=True)
    plan = _load_object(rollback_path, "rollback plan")
    game_root = Path(plan.get("gameRoot", "")).resolve()
    try:
        rollback_path.relative_to(game_root)
    except ValueError as error:
        raise ArchiverError("rollback plan is outside its recorded game root") from error
    ordered = _rollback_preconditions(plan, repository_root)
    plan["commands"].append(command)

    restored: list[dict[str, Any]] = []
    try:
        for move in ordered:
            source = repository_root / move["source"]
            destination = repository_root / move["destination"]
            _move_path(destination, source)
            restored.append(move)
            actual_hash = dependency_inventory.sha256_path(
                source, set(move.get("hashExclusions", []))
            )
            if actual_hash != move["sha256"]:
                raise ArchiverError(f"restored hash mismatch: {move['source']}")
            move["rollbackResult"] = "RESTORED"
            move["restoredAt"] = _now()
            plan["updatedAt"] = _now()
            _write_atomic(rollback_path, plan)
    except (OSError, ArchiverError) as error:
        plan["errors"].append(str(error))
        recovered = True
        for move in reversed(restored):
            try:
                _move_path(
                    repository_root / move["source"],
                    repository_root / move["destination"],
                )
                move["rollbackResult"] = "REARCHIVED_AFTER_FAILURE"
            except OSError as recovery_error:
                recovered = False
                move["rollbackResult"] = f"FAIL: {recovery_error}"
        plan["rollbackResult"] = "FAIL"
        plan["decision"] = "ARCHIVED" if recovered else "RECOVERY_REQUIRED"
        plan["updatedAt"] = _now()
        _write_atomic(rollback_path, plan)
        raise ArchiverError(str(error)) from error

    legacy = repository_root / "_legacy"
    try:
        legacy.rmdir()
    except OSError as error:
        plan["errors"].append(f"legacy directory is not empty: {error}")
        plan["rollbackResult"] = "FAIL"
        plan["gateDecisions"]["postArchive"] = "FAIL"
        plan["decision"] = "ROLLBACK_INCOMPLETE"
        plan["updatedAt"] = _now()
        _write_atomic(rollback_path, plan)
        raise ArchiverError("legacy directory is not empty after rollback") from error

    plan["rollbackResult"] = "PASS"
    plan["gateDecisions"]["postArchive"] = "FAIL"
    plan["decision"] = "ROLLED_BACK_GATE_FAILED"
    plan["updatedAt"] = _now()
    _write_atomic(rollback_path, plan)
    return plan


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="action", required=True)
    archive_parser = subparsers.add_parser("archive", help="apply the approved move list")
    archive_parser.add_argument("--manifest", type=Path, default=MANIFEST_PATH)
    archive_parser.add_argument("--evidence", type=Path, default=EVIDENCE_PATH)
    archive_parser.add_argument("--rollback-plan", type=Path, default=ROLLBACK_PATH)
    rollback_parser = subparsers.add_parser("rollback", help="restore the inverse plan")
    rollback_parser.add_argument("--rollback-plan", type=Path, default=ROLLBACK_PATH)
    validate_parser = subparsers.add_parser(
        "validate-post-archive", help="bind a post-archive PASS to the inverse plan"
    )
    validate_parser.add_argument("--rollback-plan", type=Path, default=ROLLBACK_PATH)
    validate_parser.add_argument(
        "--evidence", type=Path, default=POST_ARCHIVE_EVIDENCE_PATH
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    effective_argv = sys.argv[1:] if argv is None else argv
    args = parse_args(effective_argv)
    if Path.cwd().resolve() != GAME_ROOT:
        raise SystemExit("run this command from the nsfw-game directory")
    command = " ".join([Path(__file__).name, *effective_argv])
    try:
        if args.action == "archive":
            plan = archive(
                REPOSITORY_ROOT, GAME_ROOT, args.manifest, args.evidence,
                args.rollback_plan, command=command or "manifest_archiver.py archive",
            )
            print(f"PASS: archived {len(plan['moves'])} approved paths")
        elif args.action == "rollback":
            plan = rollback(
                REPOSITORY_ROOT, args.rollback_plan,
                command=command or "manifest_archiver.py rollback",
            )
            print(f"PASS: restored {len(plan['moves'])} paths; post-archive gate remains FAIL")
        else:
            plan = validate_post_archive(
                REPOSITORY_ROOT, args.rollback_plan, args.evidence,
                command=command or "manifest_archiver.py validate-post-archive",
            )
            print(
                f"PASS: post-archive gate bound to {len(plan['moves'])} archived paths; "
                "rollback plan verified without execution"
            )
        print(f"Rollback record: {args.rollback_plan}")
        return 0
    except ArchiverError as error:
        print(f"FAIL: {error}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())