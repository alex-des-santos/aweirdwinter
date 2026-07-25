#!/usr/bin/env python3
"""Execute and record the reproducible Foundation/G0 assertion baseline."""

from __future__ import annotations

import json
import os
import platform
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from . import dependency_inventory
except ImportError:  # Direct script execution from nsfw-game/tools.
    import dependency_inventory

GAME_ROOT = Path(__file__).resolve().parents[1]
REPOSITORY_ROOT = GAME_ROOT.parent
EVIDENCE_PATH = GAME_ROOT / "gate-evidence" / "foundation-baseline.json"
LOG_DIR = GAME_ROOT / "gate-evidence" / "logs"
INVENTORY_PATH = GAME_ROOT / "tools" / "dependency-inventory.json"
POLICY_PATH = GAME_ROOT / "tools" / "dependency_inventory_policy.json"
NODE_MINIMUM = 291
BROWSER_MINIMUM = 46
REQUIREMENTS = ("2.2", "2.5", "2.6", "12.1", "12.2")
RESULT_PATTERN = re.compile(r"Results:\s*(\d+) passed,\s*(\d+) failed", re.I)
EXACT_VERSION_PATTERN = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")
JAVASCRIPT_LOCK_NAMES = {
    "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml",
    "bun.lock", "bun.lockb", "deno.lock",
}
IGNORED_LOCK_DIRECTORIES = {".git", ".venv", "node_modules", "_legacy"}
NPM_EXECUTABLE = "npm.cmd" if platform.system() == "Windows" else "npm"
SUBPROCESS_ENVIRONMENT_VARIABLES = (
    "PATH", "PATHEXT", "SystemRoot", "WINDIR", "COMSPEC", "TEMP", "TMP",
    "USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "LANG",
    "LC_ALL", "TZ", "CI", "PLAYWRIGHT_BROWSERS_PATH",
)
REQUIRED_PYTHON_ENVIRONMENT = {
    "PYTHONNOUSERSITE": "1",
    "PYTHONDONTWRITEBYTECODE": "1",
    "PYTHONUTF8": "1",
}


def parse_results(output: str) -> tuple[int, int]:
    match = RESULT_PATTERN.search(output)
    if not match:
        raise ValueError("runner did not emit an assertion summary")
    return int(match.group(1)), int(match.group(2))


def evaluate_baseline(checks: dict[str, dict[str, object]]) -> tuple[str, list[str]]:
    defects: list[str] = []
    required = (
        "node", "browser", "python-tooling", "javascript-properties",
        "python-properties", "gate-evaluator",
    )
    for name in required:
        if name not in checks:
            defects.append(f"{name} was not executed")
    for name, check in checks.items():
        if check.get("exitCode") != 0:
            defects.append(f"{name} returned a non-zero exit code")
    for name, minimum in (("node", NODE_MINIMUM), ("browser", BROWSER_MINIMUM)):
        check = checks.get(name, {})
        if int(check.get("failed", 1)) != 0:
            defects.append(f"{name} reported failed assertions")
        if int(check.get("passed", 0)) < minimum:
            defects.append(f"{name} baseline fell below {minimum}")
    return ("PASS" if not defects else "FAIL"), defects


def baseline_commands(python_executable: str) -> dict[str, list[str]]:
    return {
        "node": ["node", "test/run.js"],
        "browser": [python_executable, "test/verify_browser.py"],
        "python-tooling": [
            python_executable, "-m", "unittest", "discover", "-s", "tools", "-p", "test_*.py"
        ],
        "javascript-properties": ["node", "--test", "test/toolchain.test.js"],
        "python-properties": [
            python_executable, "-m", "unittest", "discover", "-s", "tools",
            "-p", "test_property_*.py"
        ],
        "gate-evaluator": [
            "node", "--test", "test/gate_evaluator.test.js",
            "test/quality_gate_runner.test.js", "test/g1_runtime_bootstrap.test.js"
        ],
    }


def subprocess_environment(source: dict[str, str] | None = None) -> dict[str, str]:
    """Build a minimal, case-insensitive environment for baseline subprocesses."""
    inherited = os.environ if source is None else source
    canonical_names = {
        name.casefold(): name for name in SUBPROCESS_ENVIRONMENT_VARIABLES
    }
    environment: dict[str, str] = {}
    for key, value in inherited.items():
        canonical_name = canonical_names.get(key.casefold())
        if canonical_name is not None:
            environment[canonical_name] = value
    environment.update(REQUIRED_PYTHON_ENVIRONMENT)
    return environment


def npm_subprocess_environment(source: dict[str, str] | None = None) -> dict[str, str]:
    environment = subprocess_environment(source)
    return {
        key: value
        for key, value in environment.items()
        if not key.casefold().startswith("npm_")
    }


def parse_porcelain_v2(output: str) -> dict[str, Any]:
    """Parse branch identity and dirty paths from porcelain-v2 status output."""
    branch: str | None = None
    head: str | None = None
    records: list[dict[str, str]] = []
    for line in output.splitlines():
        if line.startswith("# branch.head "):
            branch = line[len("# branch.head "):]
            continue
        if line.startswith("# branch.oid "):
            head = line[len("# branch.oid "):]
            continue
        if not line or line.startswith("# ") or line.startswith("! "):
            continue
        kind = line[0]
        status = "??" if kind == "?" else ""
        path = ""
        if kind == "1":
            parts = line.split(" ", 8)
            if len(parts) == 9:
                status, path = parts[1], parts[8]
        elif kind == "2":
            parts = line.split(" ", 9)
            if len(parts) == 10:
                status, path = parts[1], parts[9].split("\t", 1)[0]
        elif kind == "u":
            parts = line.split(" ", 10)
            if len(parts) == 11:
                status, path = parts[1], parts[10]
        elif kind == "?":
            path = line[2:]
        if not path:
            raise ValueError(f"unrecognized porcelain v2 record: {line}")
        records.append({"kind": kind, "status": status, "path": path, "raw": line})
    return {"branch": branch, "head": head, "dirtySet": records}


def dirty_path_allowed(path: str, allowed_paths: list[str]) -> bool:
    normalized = path.replace("\\", "/").rstrip("/")
    return any(
        normalized == allowed.rstrip("/")
        or normalized.startswith(allowed.rstrip("/") + "/")
        for allowed in allowed_paths
    )


def evaluate_candidate_baseline(
    git_snapshot: dict[str, Any], attestation: dict[str, Any], policy: dict[str, Any]
) -> dict[str, Any]:
    """Allow a declared dirty migration while rejecting every unexpected path."""
    allowed = policy.get("git_status", {}).get("allowed_dirty_paths", [])
    policy_errors = dependency_inventory.validate_exclusions(allowed, "allowed dirty")
    dirty_set: list[dict[str, Any]] = []
    unexpected: list[str] = []
    for record in git_snapshot.get("dirtySet", []):
        item = dict(record)
        item["expected"] = dirty_path_allowed(str(item.get("path", "")), allowed)
        dirty_set.append(item)
        if not item["expected"]:
            unexpected.append(str(item.get("path", "")))
    errors = list(policy_errors)
    errors.extend(f"unexpected dirty path: {path}" for path in sorted(set(unexpected)))
    if attestation.get("status") != "PASS":
        errors.extend(f"dependency attestation: {error}" for error in attestation.get("errors", []))
    return {
        "status": "PASS" if not errors else "FAIL",
        "branch": git_snapshot.get("branch"),
        "head": git_snapshot.get("head"),
        "dirty": bool(dirty_set),
        "dirtySet": dirty_set,
        "allowedDirtyPaths": allowed,
        "unexpectedDirtyPaths": sorted(set(unexpected)),
        "inventorySha256": attestation.get("inventorySha256"),
        "policySha256": attestation.get("policySha256"),
        "sourceTreeSha256": attestation.get("sourceTreeSha256"),
        "scannedFilesDigest": attestation.get("scannedFilesDigest"),
        "errors": errors,
    }


def capture_candidate_baseline(
    repository_root: Path = REPOSITORY_ROOT,
    game_root: Path = GAME_ROOT,
    inventory_path: Path = INVENTORY_PATH,
    policy_path: Path = POLICY_PATH,
) -> dict[str, Any]:
    """Capture the candidate identity and attest it without changing Git or ledgers."""
    policy = json.loads(policy_path.read_text(encoding="utf-8"))
    inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
    completed = subprocess.run(
        ["git", "-c", "core.quotepath=false", "status", "--porcelain=v2", "--branch", "--untracked-files=normal"],
        cwd=repository_root,
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=True,
        check=False,
        env=subprocess_environment(),
    )
    if completed.returncode != 0:
        raise RuntimeError(f"git status failed: {(completed.stderr or completed.stdout).strip()}")
    git_snapshot = parse_porcelain_v2(completed.stdout)
    attestation = dependency_inventory.create_attestation(
        game_root, inventory, policy, inventory_path, policy_path
    )
    return evaluate_candidate_baseline(git_snapshot, attestation, policy)


def _run(
    name: str, command: list[str], cwd: Path = GAME_ROOT, attempts: int = 1
) -> dict[str, object]:
    outputs: list[str] = []
    completed: subprocess.CompletedProcess[str] | None = None
    environment = (
        npm_subprocess_environment()
        if name == "npm-dependency-consistency"
        else subprocess_environment()
    )
    for attempt in range(1, attempts + 1):
        completed = subprocess.run(
            command, cwd=cwd, text=True, encoding="utf-8", errors="replace",
            capture_output=True, check=False, env=environment,
        )
        attempt_output = completed.stdout
        if completed.stderr:
            attempt_output += "\n[stderr]\n" + completed.stderr
        if attempts > 1:
            attempt_output = f"[attempt {attempt}/{attempts}]\n{attempt_output}"
        outputs.append(attempt_output)
        if completed.returncode == 0:
            break
    if completed is None:
        raise RuntimeError("baseline command was not attempted")
    output = "\n".join(outputs)
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    log_path = LOG_DIR / f"foundation-{name}.log"
    log_path.write_text(output, encoding="utf-8")
    passed = failed = 0
    if name in ("node", "browser"):
        try:
            passed, failed = parse_results(output)
        except ValueError:
            failed = 1
    elif completed.returncode == 0:
        passed = 1
    else:
        failed = 1
    return {
        "name": name,
        "status": "PASS" if completed.returncode == 0 and failed == 0 else "FAIL",
        "command": subprocess.list2cmdline(command),
        "workingDirectory": cwd.relative_to(REPOSITORY_ROOT).as_posix() or ".",
        "exitCode": completed.returncode,
        "passed": passed,
        "failed": failed,
        "log": log_path.relative_to(GAME_ROOT).as_posix(),
    }


def _javascript_locks() -> list[str]:
    locks: list[str] = []
    for path in REPOSITORY_ROOT.rglob("*"):
        if not path.is_file() or path.name not in JAVASCRIPT_LOCK_NAMES:
            continue
        relative = path.relative_to(REPOSITORY_ROOT)
        if any(part in IGNORED_LOCK_DIRECTORIES for part in relative.parts[:-1]):
            continue
        locks.append(relative.as_posix())
    return sorted(locks)


def dependency_snapshot() -> dict[str, object]:
    workspace = json.loads((REPOSITORY_ROOT / "package.json").read_text(encoding="utf-8"))
    game = json.loads((GAME_ROOT / "package.json").read_text(encoding="utf-8"))
    lock = json.loads((REPOSITORY_ROOT / "package-lock.json").read_text(encoding="utf-8"))
    requirements = [
        line.strip()
        for line in (GAME_ROOT / "requirements.lock").read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]
    return {
        "node": workspace["engines"]["node"],
        "gameNode": game["engines"]["node"],
        "npm": workspace["packageManager"],
        "fastCheck": game["devDependencies"]["fast-check"],
        "lockedFastCheck": lock["packages"]["node_modules/fast-check"]["version"],
        "python": "3.13",
        "pythonRequirements": requirements,
        "javascriptLocks": _javascript_locks(),
        "workspaceScripts": workspace["scripts"],
        "gameScripts": game["scripts"],
    }


def dependency_defects(snapshot: dict[str, object]) -> list[str]:
    defects: list[str] = []
    for label in ("node", "gameNode", "fastCheck", "lockedFastCheck"):
        if not EXACT_VERSION_PATTERN.fullmatch(str(snapshot.get(label, ""))):
            defects.append(f"{label} is not pinned to an exact version")
    npm_version = str(snapshot.get("npm", ""))
    if not npm_version.startswith("npm@") or not EXACT_VERSION_PATTERN.fullmatch(npm_version[4:]):
        defects.append("npm is not pinned to an exact version")
    if snapshot.get("node") != snapshot.get("gameNode"):
        defects.append("workspace and standalone Node versions differ")
    if snapshot.get("fastCheck") != snapshot.get("lockedFastCheck"):
        defects.append("fast-check manifest and lockfile versions differ")
    if snapshot.get("javascriptLocks") != ["package-lock.json"]:
        defects.append("npm package-lock.json is not the single JavaScript lockfile")
    for requirement in snapshot.get("pythonRequirements", []):
        name, separator, version = str(requirement).partition("==")
        if not separator or not name or not EXACT_VERSION_PATTERN.fullmatch(version):
            defects.append(f"Python requirement is not exact: {requirement}")
    expected_workspace_scripts = {
        "test:baseline": "npm run test:baseline --workspace=the-red-den",
        "test:node": "npm run test:node --workspace=the-red-den",
        "test:fast-check": "npm run test:fast-check --workspace=the-red-den",
        "test:properties": "npm run test:properties --workspace=the-red-den",
        "test:browser": "npm run test:browser --workspace=the-red-den",
        "test:python": "npm run test:python --workspace=the-red-den",
        "test:gate": "npm run test:gate --workspace=the-red-den",
        "test:canonical": "npm run test:canonical --workspace=the-red-den",
        "test:g2": "npm run test:g2 --workspace=the-red-den",
        "test:g3": "npm run test:g3 --workspace=the-red-den",
    }
    expected_game_scripts = {
        "test:node": "node test/run.js",
        "test:fast-check": "node --test test/toolchain.test.js",
        "test:properties": "npm run test:fast-check && .venv\\Scripts\\python.exe -m unittest discover -s tools -p test_property_*.py",
        "test:toolchain": "npm run test:properties",
        "test:browser": ".venv\\Scripts\\python.exe test/verify_browser.py",
        "test:python": ".venv\\Scripts\\python.exe -m unittest discover -s tools -p test_*.py",
        "test:gate": "node --test test/gate_evaluator.test.js test/quality_gate_runner.test.js test/g1_runtime_bootstrap.test.js test/world_gate_runner.test.js test/g3_gate_runner.test.js test/g3_quality_gate_runner.test.js",
        "test:task9:node": "node --test test/combat_service.test.js test/encounter_service.test.js test/setpiece_service.test.js test/state_gateway.test.js test/task9_properties.test.js test/task9_world_integration.test.js",
        "test:task9:browser": ".venv\\Scripts\\python.exe test/verify_task9_browser.py",
        "test:task9": "npm run test:task9:node && npm run test:task9:browser",
        "test:canonical": "npm run test:node && npm run test:properties && npm run test:gate && npm run test:python && npm run test:browser",
        "test:baseline": ".venv\\Scripts\\python.exe tools/foundation_baseline.py",
        "test:g2": "node tools/quality_gate_runner.js execute-g2",
        "test:g3": "node tools/quality_gate_runner.js execute-g3",
    }
    for name, command in expected_workspace_scripts.items():
        if snapshot.get("workspaceScripts", {}).get(name) != command:
            defects.append(f"workspace script {name} is not reproducibly configured")
    for name, command in expected_game_scripts.items():
        if snapshot.get("gameScripts", {}).get(name) != command:
            defects.append(f"standalone script {name} is not reproducibly configured")
    return defects


def _version(command: list[str]) -> str:
    completed = subprocess.run(
        command, cwd=GAME_ROOT, text=True, encoding="utf-8", errors="replace",
        capture_output=True, check=False, env=subprocess_environment(),
    )
    return (completed.stdout or completed.stderr).strip()


def run_baseline() -> dict[str, object]:
    if Path.cwd().resolve() != GAME_ROOT:
        raise SystemExit("run from the nsfw-game directory")
    candidate = capture_candidate_baseline()
    commands = baseline_commands(sys.executable)
    checks = {name: _run(name, command) for name, command in commands.items()}
    checks["npm-dependency-consistency"] = _run(
        "npm-dependency-consistency", [NPM_EXECUTABLE, "ls", "--all", "--package-lock-only"],
        REPOSITORY_ROOT,
    )
    checks["python-dependency-consistency"] = _run(
        "python-dependency-consistency", [sys.executable, "-m", "pip", "check"]
    )
    decision, defect_messages = evaluate_baseline(checks)
    snapshot = dependency_snapshot()
    defect_messages.extend(dependency_defects(snapshot))
    defect_messages.extend(candidate["errors"])
    if defect_messages:
        decision = "FAIL"
    evidence = {
        "schemaVersion": 2,
        "gate": "Foundation/G0 baseline",
        "maintenanceAssignment": {"id": "T-008", "milestone": "Foundation", "gate": "G0"},
        "requirements": list(REQUIREMENTS),
        "configuredInvocation": {
            "command": "npm run test:baseline", "workingDirectory": ".",
            "standaloneWorkingDirectory": "nsfw-game",
        },
        "executedAt": datetime.now(timezone.utc).isoformat(),
        "candidateBaseline": candidate,
        "environment": {
            "platform": platform.platform(), "python": platform.python_version(),
            "pythonExecutable": sys.executable, "node": _version(["node", "--version"]),
            "npm": _version([NPM_EXECUTABLE, "--version"]),
            "declaredDependencies": snapshot,
        },
        "minimumAssertions": {"node": NODE_MINIMUM, "browser": BROWSER_MINIMUM},
        "checks": list(checks.values()),
        "resultCounts": {
            "nodePassed": checks["node"]["passed"], "nodeFailed": checks["node"]["failed"],
            "browserPassed": checks["browser"]["passed"], "browserFailed": checks["browser"]["failed"],
            "pythonToolingPassed": checks["python-tooling"]["passed"], "pythonToolingFailed": checks["python-tooling"]["failed"],
            "javascriptPropertiesPassed": checks["javascript-properties"]["passed"], "javascriptPropertiesFailed": checks["javascript-properties"]["failed"],
            "pythonPropertiesPassed": checks["python-properties"]["passed"], "pythonPropertiesFailed": checks["python-properties"]["failed"],
            "gateEvaluatorPassed": checks["gate-evaluator"]["passed"], "gateEvaluatorFailed": checks["gate-evaluator"]["failed"],
            "npmDependencyConsistencyPassed": checks["npm-dependency-consistency"]["passed"], "npmDependencyConsistencyFailed": checks["npm-dependency-consistency"]["failed"],
            "pythonDependencyConsistencyPassed": checks["python-dependency-consistency"]["passed"], "pythonDependencyConsistencyFailed": checks["python-dependency-consistency"]["failed"],
        },
        "defects": [
            {"id": f"foundation-baseline-{index + 1}", "severity": "BLOCKER", "summary": message}
            for index, message in enumerate(defect_messages)
        ],
        "decision": decision,
    }
    EVIDENCE_PATH.parent.mkdir(parents=True, exist_ok=True)
    EVIDENCE_PATH.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    return evidence


def main() -> int:
    evidence = run_baseline()
    counts = evidence["resultCounts"]
    print(
        f"{evidence['decision']}: Node {counts['nodePassed']}/{NODE_MINIMUM}; "
        f"browser {counts['browserPassed']}/{BROWSER_MINIMUM}; "
        f"{len(evidence['defects'])} blocker defect(s)"
    )
    print(f"Evidence: {EVIDENCE_PATH.relative_to(GAME_ROOT).as_posix()}")
    return 0 if evidence["decision"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
