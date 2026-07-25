#!/usr/bin/env python3
"""Build or validate a development standalone archive from the game root."""

from __future__ import annotations

import argparse
import zipfile
from pathlib import Path

GAME_ROOT = Path(__file__).resolve().parents[1]
OUTPUT = GAME_ROOT / "dist" / "the-red-den-standalone.zip"
INCLUDED = ("index.html", "README.md", "css", "img", "script", "vendor")
REQUIRED = (
    "index.html", "README.md", "script/startup_audit.js",
    "script/g1_bootstrap.js",
    "vendor/jquery.min.js", "vendor/jquery.color-2.1.2.min.js",
    "vendor/LICENSES.md",
)


def package_files(root: Path) -> list[Path]:
    root = root.resolve(strict=True)
    files: list[Path] = []
    for name in INCLUDED:
        candidate = root / name
        if candidate.is_file():
            files.append(candidate)
        elif candidate.is_dir():
            files.extend(path for path in candidate.rglob("*") if path.is_file())
    return sorted(files, key=lambda path: path.relative_to(root).as_posix())


def validate(root: Path) -> list[str]:
    root = root.resolve(strict=True)
    errors = [f"missing package input: {name}" for name in REQUIRED
              if not (root / name).is_file()]
    for path in package_files(root):
        resolved = path.resolve()
        try:
            resolved.relative_to(root)
        except ValueError:
            errors.append(f"package input escapes game root: {path}")
    return errors


def build(root: Path, output: Path) -> int:
    errors = validate(root)
    if errors:
        raise ValueError("; ".join(errors))
    root = root.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in package_files(root):
            archive.write(path, path.relative_to(root).as_posix())
    return len(package_files(root))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    if Path.cwd().resolve() != GAME_ROOT:
        parser.error("run this command from the nsfw-game directory")
    errors = validate(GAME_ROOT)
    if errors:
        for error in errors:
            print(f"FAIL: {error}")
        return 1
    if args.check:
        print(f"PASS: {len(package_files(GAME_ROOT))} standalone package inputs are local")
        return 0
    count = build(GAME_ROOT, args.output.resolve())
    print(f"Built {args.output} with {count} files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
