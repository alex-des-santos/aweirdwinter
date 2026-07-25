#!/usr/bin/env python3
"""Run and persist the complete pre-archive standalone/offline gate."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path

GAME_ROOT = Path(__file__).resolve().parents[1]
REPOSITORY_ROOT = GAME_ROOT.parent
EVIDENCE_DIR = GAME_ROOT / "gate-evidence"
EVIDENCE_PATH = EVIDENCE_DIR / "pre-archive-standalone.json"
INVENTORY_PATH = GAME_ROOT / "tools" / "dependency-inventory.json"
ROLLBACK_PATH = EVIDENCE_DIR / "archive-rollback.json"
DIST_DIR = GAME_ROOT / "dist"
ARCHIVE_PATH = DIST_DIR / "pre-archive-standalone.zip"
EXTRACTED_ROOT = DIST_DIR / "pre-archive-extracted"
REQUIRED_CHECKS = (
    "logical-runner", "javascript-properties", "python-properties",
    "gate-evaluator", "startup-audit-unit", "python-tooling-unit",
    "active-reference-audit", "archive-manifest-approval", "source-asset-crawl",
    "package-build", "package-content", "browser-regression",
    "source-standalone-browser", "package-asset-crawl",
    "package-offline-browser", "legacy-invariant",
)
POST_ARCHIVE_REQUIRED_CHECKS = ("workspace-canonical", *REQUIRED_CHECKS)
NPM_EXECUTABLE = "npm.cmd" if platform.system() == "Windows" else "npm"
REQUIREMENTS = (
    "2.3", "2.4", "2.5", "10.2", "10.3", "10.4", "10.6",
    "12.1", "12.9", "14.6", "14.7", "14.11",
)


def _relative(path: Path) -> str:
    try:
        return path.resolve().relative_to(GAME_ROOT).as_posix()
    except ValueError:
        return str(path.resolve())


def _command_text(command: list[str]) -> str:
    rendered = []
    for item in command:
        path = Path(item)
        rendered.append(_relative(path) if path.is_absolute() else item)
    return subprocess.list2cmdline(rendered)


def _write_atomic(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(content, encoding="utf-8")
    temporary.replace(path)


def _invalidate_previous_evidence(
    path: Path, gate: str = "pre-archive-standalone"
) -> dict[str, object] | None:
    """Fail closed before rerunning and retain an audit link to prior evidence."""
    if not path.is_file():
        return None
    raw = path.read_bytes()
    try:
        previous = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        previous = {}
    summary = {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "executedAt": previous.get("executedAt"),
        "decision": previous.get("decision"),
        "archiveAllowed": previous.get("archiveAllowed"),
    }
    invalidated_at = datetime.now(timezone.utc).isoformat()
    stale = {
        "schemaVersion": 1,
        "gate": gate,
        "invalidatedAt": invalidated_at,
        "invalidationReason": "Superseded before a complete gate rerun.",
        "supersededEvidence": summary,
        "checks": [],
        "missingPaths": [],
        "defects": [{
            "id": "standalone-evidence-stale",
            "severity": "BLOCKER",
            "summary": "Previous gate evidence is stale pending a complete rerun.",
        }],
        "archiveApproval": {"approved": False},
        "decision": "STALE",
        "archiveAllowed": False,
    }
    _write_atomic(path, json.dumps(stale, indent=2, ensure_ascii=False) + "\n")
    return {**summary, "invalidatedAt": invalidated_at}


def _legacy_snapshot(repository_root: Path = REPOSITORY_ROOT) -> dict[str, object]:
    legacy = repository_root / "_legacy"
    if not legacy.exists():
        return {"exists": False, "entries": 0, "digest": None}
    digest = hashlib.sha256()
    entries = 0
    for path in sorted(legacy.rglob("*"), key=lambda item: item.as_posix()):
        relative = path.relative_to(legacy).as_posix()
        digest.update(relative.encode("utf-8"))
        digest.update(b"D" if path.is_dir() else b"F")
        if path.is_file():
            entries += 1
            digest.update(path.read_bytes())
    return {"exists": True, "entries": entries, "digest": digest.hexdigest()}


def _counts(output: str, return_code: int) -> tuple[int, int]:
    match = re.search(r"Results:\s*(\d+) passed,\s*(\d+) failed", output, re.I)
    if match:
        return int(match.group(1)), int(match.group(2))
    match = re.search(r"(\d+) tests? passed", output, re.I)
    if match:
        return int(match.group(1)), 0 if return_code == 0 else 1
    match = re.search(r"(?m)^# pass\s+(\d+)\s*$", output)
    if match:
        failed_match = re.search(r"(?m)^# fail\s+(\d+)\s*$", output)
        failed = int(failed_match.group(1)) if failed_match else (0 if return_code == 0 else 1)
        return int(match.group(1)), failed
    match = re.search(r"Ran\s+(\d+) tests?", output, re.I)
    if match:
        total = int(match.group(1))
        return (total, 0) if return_code == 0 else (0, max(1, total))
    return (1, 0) if return_code == 0 else (0, 1)


def _run(name: str, command: list[str], logs: Path, timeout: int = 300) -> dict[str, object]:
    started = time.monotonic()
    try:
        completed = subprocess.run(
            command, cwd=GAME_ROOT, text=True, encoding="utf-8", errors="replace",
            capture_output=True, timeout=timeout, check=False,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        )
        output = completed.stdout + ("\n[stderr]\n" + completed.stderr if completed.stderr else "")
        return_code = completed.returncode
        error = None
    except (OSError, subprocess.TimeoutExpired) as caught:
        output = f"{type(caught).__name__}: {caught}\n"
        return_code = 124 if isinstance(caught, subprocess.TimeoutExpired) else 127
        error = output.strip()
    log_path = logs / f"{name}.log"
    _write_atomic(log_path, output)
    passed, failed = _counts(output, return_code)
    return {
        "name": name,
        "status": "PASS" if return_code == 0 else "FAIL",
        "command": _command_text(command),
        "exitCode": return_code,
        "durationSeconds": round(time.monotonic() - started, 3),
        "passed": passed,
        "failed": failed,
        "log": _relative(log_path),
        "error": error,
    }


def _record(name: str, status: str, command: str, passed: int = 0,
            failed: int = 0, **details: object) -> dict[str, object]:
    return {
        "name": name, "status": status, "command": command,
        "exitCode": 0 if status == "PASS" else 1,
        "durationSeconds": 0, "passed": passed, "failed": failed,
        **details,
    }


def _legacy_invariant(before: dict[str, object], after: dict[str, object],
                      post_archive: bool) -> dict[str, object]:
    if post_archive:
        ok = bool(before.get("exists")) and before == after
        command = "verify _legacy present and unchanged after archive"
        error = None if ok else "_legacy is absent or changed during post-archive validation"
    else:
        ok = not before.get("exists") and before == after
        command = "verify _legacy absent and unchanged before archive"
        error = None if ok else "_legacy existed, was created, or changed before gate PASS"
    return _record(
        "legacy-invariant", "PASS" if ok else "FAIL", command,
        passed=1 if ok else 0, failed=0 if ok else 1,
        before=before, after=after, error=error,
    )


def _load_report(path: Path) -> dict[str, object]:
    if not path.is_file():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def _move_list_digest(paths: list[str]) -> str:
    encoded = json.dumps(paths, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _archive_manifest_approval(
    path: Path = INVENTORY_PATH,
    post_archive: bool = False,
    rollback_path: Path = ROLLBACK_PATH,
) -> tuple[dict[str, object], dict[str, object]]:
    manifest = _load_report(path)
    current_paths = manifest.get("proposed_move_list", {}).get("paths", [])
    root_items = {
        item.get("path"): item for item in manifest.get("root_items", [])
        if isinstance(item, dict)
    }
    errors: list[str] = []
    if manifest.get("validation", {}).get("status") != "PASS":
        errors.append("inventory validation is not PASS")

    paths: list[str] = []
    if post_archive:
        plan = _load_report(rollback_path)
        if (plan.get("schemaVersion") != 1 or
                plan.get("operation") != "manifest-driven-archive" or
                plan.get("decision") != "ARCHIVED" or
                plan.get("archiveResult") != "PASS"):
            errors.append("rollback artifact does not describe a completed archive")
        moves = plan.get("moves")
        if not isinstance(moves, list) or not moves:
            errors.append("rollback artifact has no archived move list")
            moves = []
        for index, move in enumerate(moves, start=1):
            source = move.get("source") if isinstance(move, dict) else None
            destination = move.get("destination") if isinstance(move, dict) else None
            if (not isinstance(source, str) or not source or
                    Path(source).name != source or move.get("order") != index or
                    destination != f"_legacy/{source}"):
                errors.append("rollback artifact has an invalid archived move list")
                paths = []
                break
            paths.append(source)
        if paths and plan.get("approvedMoveListSha256") != _move_list_digest(paths):
            errors.append("archived move-list hash is invalid")
        if not isinstance(current_paths, list):
            errors.append("current inventory move list is invalid")
        elif current_paths and current_paths != paths:
            errors.append("current inventory move list diverges from archived plan")
    else:
        if (not isinstance(current_paths, list) or not current_paths or
                len(current_paths) != len(set(current_paths))):
            errors.append("inventory move list is empty, invalid, or duplicated")
        else:
            paths = current_paths
        for source in paths:
            item = root_items.get(source, {})
            if item.get("classification") != "legacy-only":
                errors.append(f"move path is not legacy-only: {source}")
            if item.get("consumers"):
                errors.append(f"move path has active consumers: {source}")
            if item.get("proposed_destination") != f"_legacy/{source}":
                errors.append(f"move path has invalid destination: {source}")

    if len(paths) != len(set(paths)):
        errors.append("move list contains duplicate paths")
    manifest_hash = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None
    approval = {
        "approved": False,
        "manifest": _relative(path),
        "manifestSha256": manifest_hash,
        "moveList": paths,
        "moveListSha256": _move_list_digest(paths),
    }
    status = "PASS" if not errors else "FAIL"
    check = _record(
        "archive-manifest-approval", status,
        ("bind current inventory and archived move list to gate evidence"
         if post_archive else "bind validated inventory and move list to gate evidence"),
        passed=len(paths) if status == "PASS" else 0,
        failed=len(errors), errors=errors, manifestSha256=manifest_hash,
        moveListSha256=approval["moveListSha256"],
    )
    return check, approval


def _extract_archive(archive_path: Path, destination: Path) -> tuple[dict[str, object], list[str]]:
    missing: list[str] = []
    if not archive_path.is_file():
        return _record("package-content", "FAIL", "verify and extract package",
                       failed=1, error=f"missing archive: {_relative(archive_path)}"), missing
    if destination.exists():
        shutil.rmtree(destination)
    destination.mkdir(parents=True)
    try:
        with zipfile.ZipFile(archive_path) as archive:
            names = archive.namelist()
            unsafe = [name for name in names if Path(name).is_absolute()
                      or ".." in Path(name).parts or "\\" in name]
            if unsafe:
                return _record("package-content", "FAIL", "verify and extract package",
                               failed=len(unsafe), unsafeEntries=unsafe), missing
            archive.extractall(destination)
        required = ["index.html", "script/startup_audit.js", "vendor/jquery.min.js",
                    "vendor/jquery.color-2.1.2.min.js"]
        missing = [name for name in required if not (destination / name).is_file()]
        status = "PASS" if not missing else "FAIL"
        return _record("package-content", status, "verify and extract package",
                       passed=len(names) if status == "PASS" else 0,
                       failed=len(missing), archiveEntries=len(names),
                       missingPaths=missing), missing
    except (OSError, zipfile.BadZipFile) as error:
        return _record("package-content", "FAIL", "verify and extract package",
                       failed=1, error=f"{type(error).__name__}: {error}"), missing


def archive_authorized(evidence_path: Path = EVIDENCE_PATH,
                       repository_root: Path = REPOSITORY_ROOT) -> tuple[bool, str]:
    """Return whether an archiver may create/populate root `_legacy/`."""
    try:
        evidence = json.loads(evidence_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        return False, f"standalone gate evidence is unavailable: {error}"
    checks = {item.get("name"): item for item in evidence.get("checks", [])}
    failed = [name for name in REQUIRED_CHECKS
              if checks.get(name, {}).get("status") != "PASS"]
    approval = evidence.get("archiveApproval", {})
    if evidence.get("decision") != "PASS" or not evidence.get("archiveAllowed") or failed:
        return False, "standalone gate is not PASS" + (f": {', '.join(failed)}" if failed else "")
    if not isinstance(approval, dict) or approval.get("approved") is not True:
        return False, "standalone gate did not approve a bound archive manifest"
    if evidence.get("missingPaths") or evidence.get("defects"):
        return False, "standalone evidence contains missing paths or blocker defects"
    if (repository_root / "_legacy").exists():
        return False, "_legacy already exists; authorization only applies before creation"
    return True, "standalone gate PASS authorizes the manifest-driven archiver"


def _browser_python() -> list[str]:
    """Use only the active interpreter; missing Playwright must fail the gate."""
    return [sys.executable]


def run_gate(evidence_path: Path = EVIDENCE_PATH,
             post_archive: bool = False) -> dict[str, object]:
    gate_name = "post-archive-standalone" if post_archive else "pre-archive-standalone"
    supersedes = _invalidate_previous_evidence(evidence_path, gate=gate_name)
    python = sys.executable
    browser_python = _browser_python()
    logs = evidence_path.parent / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    report_paths = [
        evidence_path.parent / "source-assets.json",
        evidence_path.parent / "package-assets.json",
        evidence_path.parent / "source-browser.json",
        evidence_path.parent / "package-browser.json",
    ]
    for path in report_paths + [ARCHIVE_PATH]:
        path.unlink(missing_ok=True)
    if EXTRACTED_ROOT.exists():
        shutil.rmtree(EXTRACTED_ROOT)
    legacy_before = _legacy_snapshot()
    checks: list[dict[str, object]] = []

    commands = [
        ("logical-runner", ["node", "test/run.js"]),
        ("javascript-properties", ["node", "--test", "test/toolchain.test.js"]),
        ("python-properties", [python, "-m", "unittest", "discover", "-s", "tools",
                               "-p", "test_property_*.py"]),
        ("gate-evaluator", ["node", "--test", "test/gate_evaluator.test.js",
                            "test/quality_gate_runner.test.js"]),
        ("startup-audit-unit", ["node", "test/startup-audit.test.js"]),
        ("python-tooling-unit", [python, "-m", "unittest", "discover", "-s", "tools", "-p", "test_*.py"]),
        ("active-reference-audit", [python, "tools/active_reference_audit.py"]),
        ("source-asset-crawl", [python, "tools/asset_crawl.py", "--report",
                                str(evidence_path.parent / "source-assets.json")]),
        ("package-build", [python, "tools/package_builder.py", "--output", str(ARCHIVE_PATH)]),
        ("browser-regression", browser_python + ["test/verify_browser.py"]),
        ("source-standalone-browser", browser_python + ["test/standalone_browser.py", "--root", str(GAME_ROOT),
                                                      "--report", str(evidence_path.parent / "source-browser.json")]),
    ]
    if post_archive:
        commands.insert(0, (
            "workspace-canonical",
            [NPM_EXECUTABLE, "--prefix", str(REPOSITORY_ROOT), "run", "test:canonical"],
        ))
    for name, command in commands:
        checks.append(_run(name, command, logs))

    manifest_check, archive_approval = _archive_manifest_approval(
        post_archive=post_archive
    )
    checks.append(manifest_check)

    package_check, package_missing = _extract_archive(ARCHIVE_PATH, EXTRACTED_ROOT)
    checks.append(package_check)
    package_commands = [
        ("package-asset-crawl", [python, "tools/asset_crawl.py", "--root", str(EXTRACTED_ROOT),
                                 "--report", str(evidence_path.parent / "package-assets.json")]),
        ("package-offline-browser", browser_python + ["test/standalone_browser.py", "--root", str(EXTRACTED_ROOT),
                                                            "--report", str(evidence_path.parent / "package-browser.json")]),
    ]
    if package_check["status"] == "PASS":
        for name, command in package_commands:
            checks.append(_run(name, command, logs))
    else:
        for name, command in package_commands:
            checks.append(_record(name, "FAIL", _command_text(command), failed=1,
                                  error="package content validation failed"))

    legacy_after = _legacy_snapshot()
    checks.append(_legacy_invariant(legacy_before, legacy_after, post_archive))

    reports = {
        "sourceAssets": _load_report(evidence_path.parent / "source-assets.json"),
        "packageAssets": _load_report(evidence_path.parent / "package-assets.json"),
        "sourceBrowser": _load_report(evidence_path.parent / "source-browser.json"),
        "packageBrowser": _load_report(evidence_path.parent / "package-browser.json"),
    }
    missing_paths = set(package_missing)
    for key in ("sourceAssets", "packageAssets", "sourceBrowser", "packageBrowser"):
        missing_paths.update(str(path) for path in reports[key].get("missingPaths", []))
    defects = []
    for check in checks:
        if check["status"] == "FAIL":
            defects.append({
                "id": f"standalone-{check['name']}", "severity": "BLOCKER",
                "check": check["name"],
                "summary": check.get("error") or f"{check['name']} failed; see {check.get('log', 'evidence')}",
            })
    assertions_passed = sum(int(check.get("passed", 0)) for check in checks)
    assertions_failed = sum(int(check.get("failed", 0)) for check in checks)
    decision = "PASS" if not defects and not missing_paths else "FAIL"
    archive_approval["approved"] = decision == "PASS" and not post_archive

    def report_count(report: dict[str, object], name: str) -> int:
        return int(report.get("counts", {}).get(name, 0))

    evidence = {
        "schemaVersion": 1,
        "gate": "post-archive-standalone" if post_archive else "pre-archive-standalone",
        "phase": "post-archive" if post_archive else "pre-archive",
        "requirements": list(REQUIREMENTS),
        "executedAt": datetime.now(timezone.utc).isoformat(),
        "supersedes": supersedes,
        "workingDirectory": str(GAME_ROOT),
        "environment": {
            "python": platform.python_version(), "pythonExecutable": _relative(Path(sys.executable)),
            "browserPythonCommand": _command_text(browser_python),
            "node": shutil.which("node"), "platform": platform.platform(),
        },
        "commands": [check["command"] for check in checks],
        "checks": checks,
        "resultCounts": {
            "checksPassed": sum(check["status"] == "PASS" for check in checks),
            "checksFailed": sum(check["status"] == "FAIL" for check in checks),
            "assertionsPassed": assertions_passed,
            "assertionsFailed": assertions_failed,
            "sourceAssetsReferenced": report_count(reports["sourceAssets"], "referencedAssets"),
            "packageAssetsReferenced": report_count(reports["packageAssets"], "referencedAssets"),
            "sourceRequestsCaptured": report_count(reports["sourceBrowser"], "requestsCaptured"),
            "packageRequestsCaptured": report_count(reports["packageBrowser"], "requestsCaptured"),
            "networkRequestsBlocked": (
                report_count(reports["sourceBrowser"], "networkRequestsBlocked") +
                report_count(reports["packageBrowser"], "networkRequestsBlocked")
            ),
            "packageFiles": int(package_check.get("archiveEntries", 0)),
        },
        "missingPaths": sorted(missing_paths),
        "defects": defects,
        "artifacts": {
            "archive": _relative(ARCHIVE_PATH),
            "extractedPackage": _relative(EXTRACTED_ROOT),
            "sourceAssetReport": _relative(evidence_path.parent / "source-assets.json"),
            "packageAssetReport": _relative(evidence_path.parent / "package-assets.json"),
            "sourceBrowserReport": _relative(evidence_path.parent / "source-browser.json"),
            "packageBrowserReport": _relative(evidence_path.parent / "package-browser.json"),
        },
        "legacyState": {"before": legacy_before, "after": legacy_after},
        "archiveApproval": archive_approval,
        "rollbackProcedure": ([
            "If any post-archive check fails, run tools/manifest_archiver.py rollback.",
            "Validate restored paths and hashes, then keep the post-archive gate in FAIL.",
            "A PASS validates the inverse plan without moving archived content back.",
        ] if post_archive else [
            "Do not create or populate _legacy while decision is FAIL.",
            "Resolve every blocker and rerun tools/standalone_gate.py from nsfw-game/.",
            "This gate performs no root moves; generated dist/ and gate-evidence/ may be deleted safely.",
        ]),
        "decision": decision,
        "archiveAllowed": decision == "PASS" and not post_archive,
    }
    _write_atomic(evidence_path, json.dumps(evidence, indent=2, ensure_ascii=False) + "\n")
    return evidence


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", type=Path, default=EVIDENCE_PATH)
    parser.add_argument("--check-archive-authorization", action="store_true")
    parser.add_argument(
        "--post-archive", action="store_true",
        help="validate the archived tree and require _legacy to remain present and unchanged",
    )
    args = parser.parse_args()
    if Path.cwd().resolve() != GAME_ROOT:
        parser.error("run this command from the nsfw-game directory")
    if args.check_archive_authorization:
        if args.post_archive:
            parser.error("--check-archive-authorization cannot be combined with --post-archive")
        allowed, reason = archive_authorized(args.evidence)
        print(("PASS: " if allowed else "FAIL: ") + reason)
        return 0 if allowed else 1
    evidence = run_gate(args.evidence.resolve(), post_archive=args.post_archive)
    counts = evidence["resultCounts"]
    print(
        f"{evidence['decision']}: {counts['checksPassed']} checks passed, "
        f"{counts['checksFailed']} failed; {counts['assertionsPassed']} assertions passed, "
        f"{counts['assertionsFailed']} failed"
    )
    print(f"Evidence: {_relative(args.evidence)}")
    if evidence["missingPaths"]:
        print("Missing paths: " + ", ".join(evidence["missingPaths"]))
    if evidence["defects"]:
        print("Blocker defects: " + ", ".join(item["id"] for item in evidence["defects"]))
    return 0 if evidence["decision"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
