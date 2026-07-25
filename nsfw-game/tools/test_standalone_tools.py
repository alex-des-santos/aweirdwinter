"""Tests for standalone server, packaging, and active-reference auditing."""

from __future__ import annotations

import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

import active_reference_audit as audit
import package_builder
import static_server


class StaticServerTests(unittest.TestCase):
    def test_serves_only_the_configured_root(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "game"
            root.mkdir()
            (root / "index.html").write_text("standalone", encoding="utf-8")
            outside = Path(directory) / "secret.txt"
            outside.write_text("secret", encoding="utf-8")
            with static_server.create_server(port=0, root=root) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                port = server.server_address[1]
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{port}/index.html"
                ) as response:
                    self.assertEqual(b"standalone", response.read())
                with self.assertRaises(urllib.error.HTTPError) as caught:
                    urllib.request.urlopen(
                        f"http://127.0.0.1:{port}/../secret.txt"
                    )
                self.assertEqual(404, caught.exception.code)
                server.shutdown()
                thread.join(timeout=2)


class PackageBuilderTests(unittest.TestCase):
    def test_package_contains_only_relative_local_inputs(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in package_builder.REQUIRED:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(name, encoding="utf-8")
            self.assertEqual([], package_builder.validate(root))
            self.assertNotIn("vendor/base64.js", package_builder.REQUIRED)
            names = [path.relative_to(root).as_posix()
                     for path in package_builder.package_files(root)]
            self.assertEqual(sorted(package_builder.REQUIRED), names)
            output = root / "output.zip"
            self.assertEqual(len(names), package_builder.build(root, output))
            with zipfile.ZipFile(output) as archive:
                self.assertEqual(names, sorted(archive.namelist()))


class ActiveReferenceAuditTests(unittest.TestCase):
    def test_rejects_active_parent_and_legacy_references(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "script").mkdir()
            (root / "script" / "game.js").write_text(
                "const dependency = '../../outside.js';", encoding="utf-8"
            )
            (root / "README.md").write_text(
                "Run `node nsfw-game/test/run.js`.", encoding="utf-8"
            )
            findings = audit.audit(root)
            self.assertEqual(
                {"parent-relative-path", "parent-working-directory"},
                {item["rule"] for item in findings},
            )

    def test_accepts_parent_relative_reference_that_resolves_inside_game_root(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "script").mkdir()
            (root / "test").mkdir()
            (root / "script" / "game.js").write_text(
                "module.exports = {};", encoding="utf-8"
            )
            (root / "test" / "game.test.js").write_text(
                "require('../script/game.js');", encoding="utf-8"
            )
            self.assertEqual([], audit.audit(root))

    def test_accepts_root_local_references_and_legacy_policy_prose(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "script").mkdir()
            (root / "script" / "game.js").write_text(
                "const dependency = 'vendor/local.js';", encoding="utf-8"
            )
            (root / "README.md").write_text(
                "Run `node test/run.js`. Archived content is never a dependency.",
                encoding="utf-8",
            )
            self.assertEqual([], audit.audit(root))


if __name__ == "__main__":
    unittest.main()
