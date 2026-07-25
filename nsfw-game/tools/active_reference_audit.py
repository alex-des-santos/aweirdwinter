#!/usr/bin/env python3
"""Reject operational references outside the standalone game root."""

from __future__ import annotations

import argparse
import re
from pathlib import Path

GAME_ROOT = Path(__file__).resolve().parents[1]
TEXT_SUFFIXES = {".css", ".html", ".js", ".json", ".md", ".py"}
EXCLUDED = {
    "reference", ".venv", "dist", "test/screenshots", "tools/__pycache__",
    "tools/dependency-inventory.json", "tools/dependency-inventory.md",
    "tools/dependency_inventory_policy.json", "tools/dependency-manifest.json",
    "tools/test_dependency_inventory.py", "tools/test_vendor_dependencies.py",
    "tools/test_standalone_tools.py", "tools/test_standalone_gate.py",
    "tools/active_reference_audit.py",
    "test/startup-audit.test.js",
}
AUDITED_AREAS = {
    "runtime": ("index.html", "css", "script", "vendor"),
    "tests": ("test",),
    "server": ("tools/static_server.py",),
    "packaging": ("tools/package_builder.py",),
    "maintained-documentation": (
        "README.md", "context.md", "history.md", "tasks.md", "tools/README.md",
    ),
}
PATTERNS = {
    "parent-relative-path": re.compile(
        r"(?<![\w.])(?P<path>(?:\.\.[\\/])+[A-Za-z0-9_./\\-]+)"
    ),
    "parent-server": re.compile(r"\bdev-server\.js\b"),
    "parent-served-url": re.compile(
        r"https?://(?:localhost|127\.0\.0\.1)(?::\d+)?/nsfw-game(?:/|\b)", re.I
    ),
    "parent-working-directory": re.compile(
        r"(?:\bcd\s+adarkroom\b|\bnode\s+nsfw-game[\\/]"
        r"|\bpython(?:\.exe)?\s+nsfw-game[\\/]"
        r"|\bpy\s+(?:-\d+(?:\.\d+)?\s+)?nsfw-game[\\/])", re.I
    ),
    "legacy-access": re.compile(
        r"(?:src|href|open|read|write|copy|path|require|import|cd)[^\n`]*_legacy[\\/]", re.I
    ),
}


def excluded(relative: str) -> bool:
    return any(relative == item or relative.startswith(item.rstrip("/") + "/")
               for item in EXCLUDED)


def iter_area_files(root: Path, entries: tuple[str, ...]):
    seen: set[Path] = set()
    for entry in entries:
        candidate = root / entry
        paths = [candidate] if candidate.is_file() else candidate.rglob("*") if candidate.is_dir() else []
        for path in paths:
            relative = path.relative_to(root).as_posix()
            if (path.is_file() and path.suffix.lower() in TEXT_SUFFIXES
                    and not excluded(relative) and path not in seen):
                seen.add(path)
                yield path


def audit(root: Path = GAME_ROOT) -> list[dict[str, object]]:
    root = root.resolve(strict=True)
    findings: list[dict[str, object]] = []
    for area, entries in AUDITED_AREAS.items():
        for path in iter_area_files(root, entries):
            relative = path.relative_to(root).as_posix()
            text = path.read_text(encoding="utf-8", errors="replace")
            for line_number, line in enumerate(text.splitlines(), start=1):
                for rule, pattern in PATTERNS.items():
                    match = pattern.search(line)
                    if not match:
                        continue
                    reference = match.group(0)
                    if rule == "parent-relative-path":
                        reference = match.group("path")
                        resolved = (path.parent / reference.replace("\\", "/")).resolve()
                        try:
                            resolved.relative_to(root)
                        except ValueError:
                            pass
                        else:
                            continue
                    findings.append({
                        "area": area, "path": relative, "line": line_number,
                        "rule": rule, "reference": reference,
                    })
    return findings


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    if Path.cwd().resolve() != GAME_ROOT:
        parser.error("run this command from the nsfw-game directory")
    findings = audit()
    if findings:
        for item in findings:
            print(f"FAIL: {item['area']} {item['path']}:{item['line']} "
                  f"[{item['rule']}] {item['reference']}")
        return 1
    print("PASS: no active parent-project or legacy references")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
