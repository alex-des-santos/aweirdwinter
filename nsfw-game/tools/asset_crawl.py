#!/usr/bin/env python3
"""Crawl runtime assets and reject missing or non-local paths."""

from __future__ import annotations

import argparse
import json
import re
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

GAME_ROOT = Path(__file__).resolve().parents[1]
HTML_ASSET_ATTRS = {
    "script": ("src",),
    "link": ("href",),
    "img": ("src", "srcset"),
    "source": ("src", "srcset"),
    "video": ("src", "poster"),
    "audio": ("src",),
}
CSS_URL = re.compile(r"url\(\s*(['\"]?)(.*?)\1\s*\)", re.I)
JS_ASSET_PATTERNS = (
    re.compile(r"\bimage\s*:\s*['\"]([^'\"]+)['\"]"),
    re.compile(r"\bsetSceneImage\(\s*['\"]([^'\"]+)['\"]"),
)


class AssetHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.references: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        for attribute in HTML_ASSET_ATTRS.get(tag.lower(), ()):
            value = values.get(attribute)
            if not value:
                continue
            if attribute == "srcset":
                for item in value.split(","):
                    candidate = item.strip().split()[0] if item.strip() else ""
                    if candidate:
                        self.references.append((candidate, f"html-{tag}-{attribute}"))
            else:
                self.references.append((value, f"html-{tag}-{attribute}"))


def _local_path(root: Path, source: Path, reference: str) -> tuple[Path | None, str | None]:
    value = reference.strip()
    if not value or value.startswith(("data:", "blob:", "#")):
        return None, None
    parsed = urlsplit(value)
    if parsed.scheme or parsed.netloc or value.startswith("//"):
        return None, f"external asset reference: {reference}"
    path_text = unquote(parsed.path).replace("\\", "/")
    if not path_text:
        return None, None
    candidate = root / path_text.lstrip("/") if path_text.startswith("/") else source.parent / path_text
    resolved = candidate.resolve(strict=False)
    try:
        resolved.relative_to(root)
    except ValueError:
        return None, f"asset reference escapes game root: {reference}"
    return resolved, None


def _extract_references(path: Path) -> list[tuple[str, str]]:
    text = path.read_text(encoding="utf-8", errors="replace")
    suffix = path.suffix.lower()
    if suffix in {".html", ".htm"}:
        parser = AssetHTMLParser()
        parser.feed(text)
        return parser.references
    if suffix == ".css":
        return [(match.group(2), "css-url") for match in CSS_URL.finditer(text)]
    if suffix == ".js":
        # Runtime declarations are scanned, but documentation examples in comments
        # are not assets and must not create false missing-path defects.
        executable = re.sub(r"/\*[\s\S]*?\*/", "", text)
        executable = re.sub(r"(?<!:)//[^\r\n]*", "", executable)
        references: list[tuple[str, str]] = []
        for pattern in JS_ASSET_PATTERNS:
            references.extend((match.group(1), "javascript-asset")
                              for match in pattern.finditer(executable))
        return references
    return []


def crawl(root: Path = GAME_ROOT, entry: str = "index.html") -> dict[str, object]:
    root = root.resolve(strict=True)
    entry_path, entry_error = _local_path(root, root / "index.html", entry)
    queue = [entry_path] if entry_path else []
    scanned: set[Path] = set()
    references: dict[str, dict[str, str]] = {}
    missing: set[str] = set()
    unsafe: set[str] = set()

    if entry_error:
        unsafe.add(entry_error)
    while queue:
        source = queue.pop(0)
        if source in scanned:
            continue
        scanned.add(source)
        if not source.is_file():
            missing.add(source.relative_to(root).as_posix())
            continue
        for reference, kind in _extract_references(source):
            reference_base = root / "index.html" if kind == "javascript-asset" else source
            target, error = _local_path(root, reference_base, reference)
            if error:
                unsafe.add(f"{source.relative_to(root).as_posix()}: {error}")
                continue
            if target is None:
                continue
            relative = target.relative_to(root).as_posix()
            references.setdefault(relative, {
                "path": relative,
                "kind": kind,
                "consumer": source.relative_to(root).as_posix(),
            })
            if not target.is_file():
                missing.add(relative)
            elif target.suffix.lower() in {".html", ".htm", ".css", ".js"}:
                queue.append(target)

    return {
        "root": str(root),
        "entry": entry,
        "status": "PASS" if not missing and not unsafe else "FAIL",
        "counts": {
            "scannedFiles": len(scanned),
            "referencedAssets": len(references),
            "missingPaths": len(missing),
            "unsafeReferences": len(unsafe),
        },
        "scannedFiles": sorted(path.relative_to(root).as_posix() for path in scanned),
        "references": [references[key] for key in sorted(references)],
        "missingPaths": sorted(missing),
        "unsafeReferences": sorted(unsafe),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=GAME_ROOT)
    parser.add_argument("--entry", default="index.html")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if Path.cwd().resolve() != GAME_ROOT:
        parser.error("run this command from the nsfw-game directory")
    report = crawl(args.root, args.entry)
    rendered = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(rendered, encoding="utf-8")
    print(rendered, end="")
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
