import contextlib
import http.server
import json
import socket
import socketserver
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

def free_port():
    with socket.socket() as s:
        s.bind((HOST, 0))
        return s.getsockname()[1]

@contextlib.contextmanager
def server():
    port = free_port()
    handler = lambda *a, **kw: QuietHandler(*a, directory=str(ROOT), **kw)
    httpd = socketserver.TCPServer((HOST, port), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://{HOST}:{port}"
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)

def assert_true(value, message):
    if not value:
        raise AssertionError(message)

with server() as base, sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(accept_downloads=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(f"pageerror: {exc}"))
    page.on(
        "console",
        lambda msg: errors.append(f"console error: {msg.text}")
        if msg.type == "error" else None,
    )

    page.goto(f"{base}/index.html#/projects", wait_until="networkidle")
    page.locator("#create-tenant-form input[name=name]").fill("Browser Gate Team")
    page.locator("#create-tenant-form button[type=submit]").click()
    page.wait_for_function("() => location.hash === '#/dashboard'")
    page.locator("h1").filter(has_text="Good to see you").wait_for()
    assert_true("Standalone health" in page.locator("body").inner_text(), "dashboard rendered")

    page.goto(f"{base}/index.html#/projects", wait_until="networkidle")
    page.locator("[data-action=show-project-form]").click()
    page.locator("#project-create-form input[name=name]").fill("Browser Gate Project")
    page.locator("#project-create-form textarea[name=description]").fill(
        "A browser-gate SaaS workload with login, uploads, background jobs and analytics."
    )
    page.locator("#project-create-form button[type=submit]").click()
    page.wait_for_function("() => location.hash.startsWith('#/project/')")
    assert_true("Browser Gate Project" in page.locator("body").inner_text(), "project persisted")
    project_id = page.evaluate("() => location.hash.split('#/project/')[1].split('?')[0]")
    page.locator("[data-action=run-project-analysis]").click()
    page.locator(".history button[data-version='1']").wait_for()
    assert_true("v1" in page.locator("body").inner_text(), "persisted analysis created")

    page.goto(f"{base}/index.html#/discovery", wait_until="networkidle")
    page.get_by_role("heading", name="AWS Discovery").wait_for()
    discovery_payload = {
        "format": "awsfc-aws-discovery",
        "format_version": 2,
        "collector_version": "browser-smoke",
        "generated_at": "2026-10-09T17:00:00Z",
        "account": {"id": "123456789012", "arn": "arn:aws:iam::123456789012:role/ReadOnly"},
        "regions": ["eu-central-1"],
        "resources": [
            {"service": "lambda", "type": "function", "id": "browser-smoke", "region": "eu-central-1", "tags": {"AWSFCProjectId": project_id}},
            {"service": "s3", "type": "bucket", "id": "browser-smoke-bucket", "region": "global", "tags": {"AWSFCProjectId": project_id}},
            {"service": "apigateway", "type": "v2-api", "id": "browser-api", "region": "eu-central-1", "tags": {"AWSFCProjectId": project_id}},
        ],
        "relationships": [
            {
                "source": {"service": "apigateway", "type": "v2-api", "id": "browser-api", "region": "eu-central-1"},
                "target": {"service": "lambda", "type": "function", "id": "browser-smoke", "region": "eu-central-1"},
                "kind": "invokes",
                "confidence": "observed",
                "evidence": "browser smoke integration",
            }
        ],
        "errors": [],
    }
    page.locator("#discovery-import-form input[type=file]").set_input_files({
        "name": "awsfc-discovery.json",
        "mimeType": "application/json",
        "buffer": json.dumps(discovery_payload).encode("utf-8"),
    })
    page.locator("#discovery-import-form button[type=submit]").click()
    page.get_by_text("123456789012", exact=True).wait_for()
    body = page.locator("body").inner_text()
    assert_true("3 services" in body, "discovery inventory persisted")
    assert_true("invokes" in body and "Architecture relationships" in body, "relationship graph rendered")

    # Discovery evidence and graph must survive a normal reload before backup/offline tests.
    page.reload(wait_until="networkidle")
    persisted_body = page.locator("body").inner_text()
    assert_true("123456789012" in persisted_body, "discovery account survives reload")
    assert_true("invokes" in persisted_body, "discovery relationship survives reload")

    page.goto(f"{base}/index.html#/assessment?project={project_id}&version=1&scenario=balanced", wait_until="networkidle")
    page.get_by_role("heading", name="Desired vs Actual").wait_for()
    assessment_body = page.locator("body").inner_text()
    assert_true("Project-scoped evidence" in assessment_body, "project-tagged assessment scope")
    assert_true("Public ingress without observed WAF association" in assessment_body, "WAF gap finding rendered")
    assert_true("Recommended vs observed" in assessment_body, "service alignment rendered")

    page.goto(f"{base}/index.html#/data", wait_until="networkidle")
    page.get_by_role("heading", name="Data, Backup & Recovery").wait_for()
    with page.expect_download() as download_info:
        page.locator("[data-action=backup-export]").click()
    download = download_info.value
    assert_true(download.suggested_filename.endswith(".json"), "backup download expected")

    page.goto(f"{base}/index.html#/finops", wait_until="networkidle")
    panel = page.locator(".ledger")
    panel.locator('[data-cost="sample"]').click()
    panel.get_by_text("Net 14.9", exact=True).wait_for(timeout=8000)
    for action, fixture in [("report", "report.json"), ("batch", "costs.json")]:
        with page.expect_download() as downloaded:
            panel.locator(f'[data-cost="{action}"]').click()
        value = json.loads(downloaded.value.path().read_text())
        expected = json.loads((ROOT / "tests" / fixture).read_text())
        if action == "batch":
            for obj in [value, expected]:
                obj["rows"].sort(key=lambda row: json.dumps(row, sort_keys=True))
        assert_true(value == expected, "golden " + action)
    page.set_viewport_size({"width": 390, "height": 844})
    assert_true(panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "mobile ledger")
    panel.locator("input").set_input_files({"name": "invalid.csv", "mimeType": "text/csv",
        "buffer": b"date,service,currency,amount\n2026-02-31,S3,USD,4"})
    panel.locator('[data-cost="import"]').click()
    panel.get_by_text("1 rejected", exact=False).wait_for(timeout=5000)
    assert_true(panel.locator("[data-export]").is_hidden(), "invalid batch blocked")
    page.set_viewport_size({"width": 1280, "height": 720})

    # Persistence must survive a normal reload.
    page.goto(f"{base}/index.html#/dashboard", wait_until="networkidle")
    page.reload(wait_until="networkidle")
    page.locator("h1").filter(has_text="Good to see you").wait_for()

    # PWA resources must be installable/cacheable and support an offline shell reload.
    page.evaluate("() => navigator.serviceWorker.ready.then(() => true)")
    page.reload(wait_until="networkidle")
    assert_true(page.evaluate("() => !!navigator.serviceWorker.controller"), "service worker controller")
    context.set_offline(True)
    page.reload(wait_until="domcontentloaded")
    page.locator("h1").filter(has_text="Good to see you").wait_for()
    context.set_offline(False)

    # No workspace or tenant is required to review an export.
    fresh = browser.new_context(service_workers="block")
    review = fresh.new_page()
    review.goto(f"{base}/index.html#/costs", wait_until="networkidle")
    review.locator('[data-cost="sample"]').click()
    review.get_by_text("Net 14.9", exact=True).wait_for(timeout=5000)
    assert_true(review.locator('[data-cost="verify"]').count() == 0, "offline-only default")
    review.evaluate("(url)=>localStorage.setItem('awsfc.settings.v1', JSON.stringify({authMode:'local', apiBaseUrl:url}))", base)
    sent = []
    def compare_api(route):
        sent.append(route.request.post_data_json)
        route.fulfill(json=json.loads((ROOT / "tests" / "report.json").read_text()))
    review.route("**/api/v1/finops/reconcile", compare_api)
    review.reload(wait_until="networkidle")
    review.locator('[data-cost="sample"]').click()
    review.get_by_text("Net 14.9", exact=True).wait_for(timeout=5000)
    assert_true(not sent, "no implicit submission")
    review.locator('[data-cost="verify"]').click()
    review.get_by_text("API and local report match.", exact=True).wait_for(timeout=5000)
    assert_true(len(sent) == 1 and sent[0]["version"] == "awsfc.cost.v1", "explicit send")
    large = "date,service,currency,amount\n" + "".join(
        f"2024-02-01,svc{i:06},EUR,0.01\n" for i in range(100000))
    review.locator("[data-billing]").set_input_files(
        {"name": "scale.csv", "mimeType": "text/csv", "buffer": large.encode()})
    review.locator('[data-cost="import"]').click()
    review.get_by_text("100000 aggregates", exact=False).wait_for(timeout=30000)
    review.get_by_text("Net 1000", exact=True).wait_for(timeout=5000)
    for action in ("batch", "verify"):
        assert_true(review.locator(f'[data-cost="{action}"]').is_hidden(), "oversize " + action)
    with review.expect_download() as exported:
        review.locator('[data-cost="report"]').click()
    group = json.loads(exported.value.path().read_text())["groups"][0]
    assert_true(len(group["services"]) == 100000 and group["net"] == "1000", "full export")
    assert_true(len(sent) == 1, "no oversized submission")
    review.locator('[data-cost="sample"]').click()
    review.locator('[data-cost="verify"]').wait_for(state="visible", timeout=5000)
    fresh.close()

    # Ignore Chromium's favicon lookup if any; application errors are not allowed.
    errors = [e for e in errors if "favicon.ico" not in e]
    assert_true(not errors, "browser errors: " + " | ".join(errors))
    context.close()
    browser.close()

print("BROWSER SMOKE PASS")
