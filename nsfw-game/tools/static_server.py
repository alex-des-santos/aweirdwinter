#!/usr/bin/env python3
"""Serve The Red Den with nsfw-game as the only visible web root."""

from __future__ import annotations

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

GAME_ROOT = Path(__file__).resolve().parents[1]


class StandaloneHandler(SimpleHTTPRequestHandler):
    """Static handler rooted at a fixed directory with quiet request logs."""

    def translate_path(self, path: str) -> str:
        translated = Path(super().translate_path(path)).resolve(strict=False)
        root = Path(self.directory).resolve(strict=True)
        try:
            translated.relative_to(root)
        except ValueError:
            return str(root / ".blocked-outside-root")
        return str(translated)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def create_server(host: str = "127.0.0.1", port: int = 8080,
                  root: Path = GAME_ROOT) -> ThreadingHTTPServer:
    root = root.resolve(strict=True)
    handler = partial(StandaloneHandler, directory=str(root))
    return ThreadingHTTPServer((host, port), handler)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    if Path.cwd().resolve() != GAME_ROOT:
        parser.error("run this command from the nsfw-game directory")
    with create_server(args.host, args.port) as server:
        host, port = server.server_address[:2]
        print(f"Serving The Red Den root at http://{host}:{port}/index.html")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nServer stopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
