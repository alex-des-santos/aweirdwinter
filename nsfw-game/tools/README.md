# Local tooling

## Reproducible toolchain

The workspace pins Node 22.20.0, npm 10.9.3, `fast-check` 4.9.0, Python 3.13 and Playwright 1.61.0. `package-lock.json` at the repository root is the single JavaScript lock; `requirements.lock` fixes every Python package. Bootstrap both environments from the repository root:

```powershell
npm run bootstrap
```

The Python bootstrap creates `.venv`, installs `requirements.lock`, and installs the matching Chromium build. Every Python command below uses `.venv\Scripts\python.exe`; `.venv`, Node modules, and bytecode are ignored by Git.

## Parent dependency inventory

Run from `nsfw-game/`:

```powershell
.venv\Scripts\python.exe tools\dependency_inventory.py --check
.venv\Scripts\python.exe tools\dependency_inventory.py --check-current
.venv\Scripts\python.exe -m unittest discover -s tools -p "test_dependency_inventory.py"
```

The first command regenerates the current inventory from the workspace. The second validates the persisted current inventory without rewriting it, including rejection of any `scanned_files` entry whose path is unsafe, whose file no longer exists, or whose SHA-256 no longer matches the persisted hash. `scan_exclude` and the matching root `hash_exclude` list only volatile generated outputs (`dist/`, `gate-evidence/`, browser screenshots, the generated G1 bootstrap, the virtual environment, and the inventory's own outputs); those outputs remain covered by package/gate artifact bindings rather than creating a circular inventory hash. Maintained source, vendor, reference, configuration, tests, and tooling remain existence- and hash-checked. The inventory command reads `dependency_inventory_policy.json`, enumerates every repository-root item, scans maintained runtime/test/server/packaging/configuration/tooling/documentation text for parent-workspace references, and writes:

- `dependency-inventory.json`: machine-readable classifications, per-root consumers, hashes, license evidence, non-movable allowlist, proposed (unauthorized) move list, commands, rollback procedure, and the complete maintained-file scan ledger grouped by runtime, tests, server, packaging, configuration, documentation, and tooling.
- `dependency-inventory.md`: review-oriented rendering of the same evidence, including per-area file/reference counts and hashes for every scanned maintained text file.

The command is intentionally non-destructive. It returns a failure when a root item has no explicit policy decision, a protected or preserved path is absent from the non-movable allowlist, an allowlisted path no longer exists, a required parent library reference is not detected from a runtime consumer with hash/license/replacement metadata, or an active consumer targets a `legacy-only` root item. It never creates `_legacy/` or moves a root path; archival remains blocked until the later standalone gate passes.

## Vendored dependencies and local references

Synchronize the runtime libraries and still-consumed development reference demonstrated by the inventory, then validate their manifest:

```powershell
.venv\Scripts\python.exe tools\vendor_dependencies.py
.venv\Scripts\python.exe tools\vendor_dependencies.py --check
```

The additive sync copies the licensed runtime dependencies to `vendor/`, copies the consumed deep report to `reference/`, writes license notices in both directories, and records source/destination paths, policy-pinned SHA-256 hashes, license evidence, inventory-time consumers, and source-preservation state in `tools/dependency-manifest.json`. It never deletes a source or authorizes archival. Dependencies with absent, unknown, or otherwise non-distributable license metadata make `--check` fail. The former unlicensed `base64.js` runtime copy was removed; save import/export now uses browser-native UTF-8 and Base64 APIs.

## Standalone operation

Run these commands from the game root:

```powershell
.venv\Scripts\python.exe tools\standalone_gate.py
```

The gate is the canonical pre-archive command. It runs the logical runner, startup-audit and Python unit suites, active-reference audit, package build, recursive asset crawls, the existing Playwright regression, request-capturing standalone checks against both the source tree and the extracted package, and a synthetic external-network block probe. It writes the decision, commands, assertion/request/asset counts, missing paths, blocker defects, logs, and rollback guidance to `gate-evidence/pre-archive-standalone.json`.

The gate never creates or populates the repository-root legacy destination. Future manifest-driven archival must first run:

```powershell
.venv\Scripts\python.exe tools\standalone_gate.py --check-archive-authorization
```

Authorization fails unless every required check is PASS, no missing path or blocker remains, the legacy destination is still absent, and the evidence binds the exact SHA-256 of `dependency-inventory.json` and its explicit move list. After the gate passes, archive only that approved manifest:

```powershell
.venv\Scripts\python.exe tools\manifest_archiver.py archive
```

The command validates the gate decision, manifest and move-list hashes, classifications, consumers, source types/hashes, explicit destinations, and the active-reference audit before creating or moving anything. It writes `gate-evidence/archive-rollback.json` before the first move and updates each result atomically. If post-archive validation fails, restore every path in the recorded inverse order:

```powershell
.venv\Scripts\python.exe tools\manifest_archiver.py rollback
```

Rollback validates every archived hash before restoring any item, removes the empty legacy destination, and records the post-archive gate as `FAIL`; it never treats archived content as an active dependency.

Individual diagnostics can also be run from the game root:

```powershell
.venv\Scripts\python.exe tools\static_server.py
.venv\Scripts\python.exe tools\asset_crawl.py
.venv\Scripts\python.exe tools\package_builder.py --check
.venv\Scripts\python.exe tools\active_reference_audit.py
npm run test:node
npm run test:fast-check
npm run test:browser
.venv\Scripts\python.exe test\standalone_browser.py
```
