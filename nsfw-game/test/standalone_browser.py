#!/usr/bin/env python3
"""Verify local-only browser startup with request capture and network blocking."""

from __future__ import annotations

import argparse
import json
import sys
import threading
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import Route, sync_playwright

GAME_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GAME_ROOT / "tools"))
from static_server import create_server  # noqa: E402

PROBE_URL = "https://standalone-network-probe.invalid/blocked"


def run_check(root: Path) -> dict[str, object]:
    root = root.resolve(strict=True)
    requests: list[str] = []
    responses: list[dict[str, object]] = []
    blocked: list[str] = []
    failures: list[dict[str, str]] = []
    javascript_errors: list[str] = []
    assertions: list[dict[str, object]] = []

    def expect(name: str, condition: bool, detail: str = "") -> None:
        assertions.append({"name": name, "passed": bool(condition), "detail": detail})

    with create_server(port=0, root=root) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base_url = f"http://127.0.0.1:{server.server_address[1]}"
        origin = urlsplit(base_url)

        def route_request(route: Route) -> None:
            parsed = urlsplit(route.request.url)
            if parsed.scheme in {"data", "blob"}:
                route.continue_()
            elif parsed.scheme == origin.scheme and parsed.netloc == origin.netloc:
                route.continue_()
            else:
                blocked.append(route.request.url)
                route.abort("blockedbyclient")

        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(headless=True)
                context = browser.new_context()
                page = context.new_page()
                page.route("**/*", route_request)
                page.on("request", lambda request: requests.append(request.url))
                page.on("response", lambda response: responses.append({
                    "url": response.url, "status": response.status,
                }))
                page.on("requestfailed", lambda request: failures.append({
                    "url": request.url,
                    "error": request.failure or "request failed",
                }))
                page.on("pageerror", lambda error: javascript_errors.append(str(error)))
                page.on("console", lambda message: javascript_errors.append(message.text)
                        if message.type == "error" else None)

                navigation = page.goto(f"{base_url}/index.html", wait_until="networkidle")
                audit = page.evaluate("StartupAudit.getReport()")
                wrapper_count = page.locator("#wrapper").count()
                failure_count = page.locator("#startupAuditFailure").count()
                body_visibility = page.evaluate(
                    "getComputedStyle(document.body).visibility"
                )
                runtime_request_count = len(requests)
                runtime_blocked = list(blocked)
                runtime_failures = list(failures)
                runtime_javascript_errors = list(javascript_errors)

                probe_blocked = page.evaluate("""async (url) => {
                    try { await fetch(url); return false; }
                    catch (error) { return true; }
                }""", PROBE_URL)

                expect("navigation returned HTTP 200", navigation is not None and navigation.status == 200,
                       str(navigation.status if navigation else "no response"))
                expect("initial screen exists", wrapper_count == 1, f"wrapper count={wrapper_count}")
                expect("initial screen is visible", body_visibility == "visible", body_visibility)
                expect("startup audit completed", audit.get("completed") is True)
                expect("startup audit approved", audit.get("approved") is True)
                expect("startup audit found no outside-root paths", not audit.get("outsideRoot"),
                       json.dumps(audit.get("outsideRoot", [])))
                expect("startup audit found no missing paths", not audit.get("missing"),
                       json.dumps(audit.get("missing", [])))
                runtime_external = [url for url in requests[:runtime_request_count]
                                    if urlsplit(url).netloc != origin.netloc]
                bad_responses = [item for item in responses if int(item["status"]) >= 400]
                expect("runtime made no external requests", not runtime_external,
                       json.dumps(runtime_external))
                expect("runtime requests stayed below the served origin", not runtime_blocked,
                       json.dumps(runtime_blocked))
                expect("runtime had no failed requests", not runtime_failures,
                       json.dumps(runtime_failures))
                expect("runtime responses contain no HTTP errors", not bad_responses,
                       json.dumps(bad_responses))
                expect("browser reported no JavaScript errors", not runtime_javascript_errors,
                       json.dumps(runtime_javascript_errors))
                expect("browser captured local runtime requests", runtime_request_count > 1,
                       f"captured={runtime_request_count}")
                expect("external network probe was blocked", probe_blocked and PROBE_URL in blocked,
                       json.dumps(blocked))
                expect("startup failure UI is absent", failure_count == 0,
                       f"failure count={failure_count}")
                browser.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    passed = sum(1 for item in assertions if item["passed"])
    failed = len(assertions) - passed
    runtime_requests = [url for url in requests if url != PROBE_URL]
    missing_paths = sorted({
        str(item.get("path")) for item in audit.get("missing", [])
        if item.get("path")
    })
    outside_paths = sorted({
        str(item.get("path")) for item in audit.get("outsideRoot", [])
        if item.get("path")
    })
    return {
        "status": "PASS" if failed == 0 else "FAIL",
        "root": str(root),
        "url": f"{base_url}/index.html",
        "counts": {
            "assertionsPassed": passed,
            "assertionsFailed": failed,
            "requestsCaptured": len(runtime_requests),
            "responsesCaptured": len(responses),
            "networkRequestsBlocked": len(blocked),
            "missingPaths": len(missing_paths),
            "outsideRootPaths": len(outside_paths),
            "javascriptErrors": len(runtime_javascript_errors),
        },
        "assertions": assertions,
        "requests": runtime_requests,
        "responses": responses,
        "blockedRequests": blocked,
        "requestFailures": runtime_failures,
        "javascriptErrors": runtime_javascript_errors,
        "networkProbe": {
            "url": PROBE_URL,
            "blocked": PROBE_URL in blocked,
            "diagnostics": [item for item in failures if item["url"] == PROBE_URL],
        },
        "missingPaths": missing_paths,
        "outsideRootPaths": outside_paths,
        "startupAudit": audit,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=GAME_ROOT)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if Path.cwd().resolve() != GAME_ROOT:
        parser.error("run this command from the nsfw-game directory")
    try:
        report = run_check(args.root)
    except Exception as error:  # Preserve a machine-readable blocker for the gate.
        report = {
            "status": "FAIL", "root": str(args.root.resolve()),
            "counts": {"assertionsPassed": 0, "assertionsFailed": 1},
            "assertions": [{"name": "standalone browser execution", "passed": False,
                            "detail": f"{type(error).__name__}: {error}"}],
            "requests": [], "blockedRequests": [], "requestFailures": [],
            "javascriptErrors": [], "missingPaths": [], "outsideRootPaths": [],
        }
    rendered = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(rendered, encoding="utf-8")
    print(rendered, end="")
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
