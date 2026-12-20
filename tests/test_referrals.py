"""Exercise referral signup, sharing and claims using only local files and mocked APIs."""
import json
import mimetypes
import shutil
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import UUID, uuid4

from playwright.sync_api import expect, sync_playwright

shop = "https://huuanh.shop"
account = shop + "/tai-khoan/"
code = str(uuid4())
invite_url = account + "?mode=signup&ref=" + code
ticket = "signed-visit-fixture"
user = {"id": str(uuid4()), "email": "friend@example.invalid", "email_confirmed_at": "2026-12-01T00:00:00Z",
        "app_metadata": {"provider": "google"}}
session = {"access_token": "test-token", "refresh_token": "fixture", "expires_in": 3600,
           "token_type": "bearer", "user": user}
profile = {"username": "inviter", "display_name": "Test"}
program = {"code": code, "progress": 2, "waiting": 1, "goal": 3, "claim": None}
errors, events, devices = [], [], set()
binding = "bound"


def serve(route):
    global profile
    req = route.request
    url = urlsplit(req.url)
    assert ticket not in req.url
    if url.hostname == "www.huuanh.shop":
        # Production sends the OAuth callback back to the apex session.
        dest = req.url.replace("https://www.huuanh.shop", shop)
        return route.fulfill(content_type="text/html", body="<script>location.replace(" + json.dumps(dest) + ")</script>")
    if url.hostname == "huuanh.shop":
        path = Path(url.path.lstrip("/"))
        if path.is_dir():
            path /= "index.html"
        assert path.resolve().is_relative_to(Path.cwd()) and path.is_file(), path
        return route.fulfill(path=path, content_type=mimetypes.guess_type(path)[0])

    assert url.hostname == "kvhqzctzfaukormgtbov.supabase.co", url.hostname
    headers = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*",
               "Access-Control-Allow-Methods": "GET,POST,OPTIONS,PUT"}
    if req.method == "OPTIONS":
        return route.fulfill(status=204, headers=headers)
    key = url.path.rsplit("/", 1)[-1]
    body = req.post_data_json or {}
    events.append(key)
    responses = {
        "settings": {"external": {"google": True}}, "token": session, "user": user, "otp": {}, "verify": session,
        "my_wallet_balance": 0, "shop_ratings": {"count": 0}, "create-locket-order": {"plans": []},
        "create-locket-gold-order": {"plans": []}, "ziokatz": {"items": []},
    }
    if key == "authorize":
        query = parse_qs(url.query)
        assert query["provider"] == ["google"] and query["code_challenge_method"] == ["s256"]
        assert query["redirect_to"] == ["https://www.huuanh.shop/tai-khoan/"]
        dest = query["redirect_to"][0] + "?code=fixture"
        return route.fulfill(content_type="text/html", body="<script>location.replace(" + json.dumps(dest) + ")</script>")
    if key in ("create-locket-order", "create-locket-gold-order", "ziokatz"):
        assert body["action"] == "catalog"
    if key == "customer_accounts":
        if req.method == "POST":
            assert body["user_id"] == user["id"]
            profile = body
        responses[key] = profile or []
    if key == "referral_visit":
        assert body == {"p_code": code}
        responses[key] = {"ticket": ticket}
    if key in ("referral_bind", "referral_program"):
        assert req.headers.get("authorization") == "Bearer test-token"
        assert UUID(body["p_device"]).version == 4
        devices.add(body["p_device"])
    if key == "referral_bind":
        assert body == {"p_ticket": ticket, "p_device": body["p_device"]}
        if binding == "unavailable":
            return route.fulfill(status=429, json={"message": "Try later"}, headers=headers)
        responses[key] = {"status": binding}
    if key == "referral_program":
        assert set(body) == {"p_device", "p_handle"}
        if body["p_handle"] is not None:
            assert body["p_handle"] == "tester" and program["progress"] == 3 and not program["claim"]
            program["claim"] = {"id": str(uuid4()), "handle": "tester", "status": "pending", "note": None}
        responses[key] = program
    assert key in responses, key
    return route.fulfill(json=responses[key], headers=headers)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"),
                                args=["--host-resolver-rules=MAP * ~NOTFOUND"])

    def open_page():
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce", service_workers="block")
        ctx.route("**/*", serve)
        p = ctx.new_page()
        p.on("pageerror", lambda error: errors.append(str(error)))
        p.set_default_timeout(7000)
        p.add_init_script("""sessionStorage.setItem('ha-home-visited-v1','1')
            Object.defineProperty(navigator, 'clipboard', {value:{writeText:async text=>window.copied=text}})""")
        return p

    page = open_page()
    page.goto(shop)
    page.locator("#invite-banner").click()
    page.wait_for_url(account + "?view=invite")
    page.locator("#google").click()
    expect(page.locator("[data-view=invite]")).to_be_visible()
    expect(page.locator("#invite-progress")).to_have_text("2/3")
    expect(page.locator("#invite-waiting")).to_contain_text("1 bạn")
    expect(page.locator("#invite-claim")).to_be_hidden()
    expect(page.locator("#invite-link")).to_have_value(invite_url)
    page.locator("#invite-copy").click()
    assert page.evaluate("window.copied") == invite_url
    for width in (320, 390, 1280):
        page.set_viewport_size({"width": width, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    program.update(progress=3, waiting=0)
    page.locator("#invite-refresh").click()
    expect(page.locator("#invite-progress")).to_have_text("3/3")
    expect(page.locator("#invite-waiting")).to_be_hidden()
    submit = page.locator("#invite-claim button[type=submit]")
    page.locator("#invite-handle").fill("https://example.invalid/tester")
    submit.click()
    expect(page.locator("#invite-claim-message")).to_contain_text("tên người dùng")
    page.locator("#invite-handle").fill("@tester")
    submit.click()
    expect(page.locator("#invite-claim-status")).to_contain_text("tester")
    expect(page.locator("#invite-status-title")).to_contain_text("chờ shop duyệt")
    page.locator("#view-back").click()
    page.locator("button[data-go=invite]").click()
    expect(page.locator("#invite-claim-status")).to_contain_text("tester")
    expect(page.locator("#invite-claim")).to_be_hidden()
    program["claim"].update(status="delivered", note="Đã xử lý")
    page.locator("#invite-refresh").click()
    expect(page.locator("#invite-status-title")).to_contain_text("2 tháng Locket Gold Mod")
    expect(page.locator("#invite-note")).to_have_text("Đã xử lý")
    assert len(devices) == 1 and "referral_bind" not in events
    page.context.close()
    print("PASS invitation entry, progress, sharing, mobile layout and one claim")

    # Sign up from a separate browser. The visit must precede authentication,
    # survive the redirect and bind only once, even after reopening the account.
    for provider in ("google", "email"):
        profile = None
        user["id"] = str(uuid4())
        user["app_metadata"]["provider"] = provider
        events.clear()
        page = open_page()
        page.goto(invite_url)
        expect(page.locator("#invite-entry")).to_contain_text("Bạn được mời")
        if provider == "google":
            # A subsequent link in this tab should not replace the first accepted referral.
            page.wait_for_function("sessionStorage.getItem('ha-invite-visit')")
            page.goto(account + "?mode=signup&ref=" + str(uuid4()))
            page.locator("#google").click()
        else:
            page.fill("[name=email]", user["email"])
            page.locator("#email-continue").click()
            page.fill("[name=code]", "123456")
        page.fill("[data-pane=setup] [name=name]", "Test")
        page.fill("#setup-username", "friend")
        if provider == "email":
            page.fill("#setup-new-password", "Example-Test-Only")
            page.fill("#setup-confirm-password", "Example-Test-Only")
        page.locator(".setup-submit").click()
        expect(page.locator("[data-pane=signup-success]")).to_be_visible()
        assert events.count("referral_visit") == 1
        assert events.index("referral_visit") < events.index("authorize" if provider == "google" else "otp")
        assert events.index("user") < events.index("referral_bind")
        page.goto(account)
        expect(page.locator("#account-dashboard")).to_be_visible()
        assert events.count("referral_bind") == 1
        page.context.close()
        print("PASS single referral attribution through", provider)

    # A transient error can be retried, but a server rejection is final.
    # Neither outcome should block access to the normal dashboard.
    events.clear()
    page = open_page()
    user["app_metadata"]["provider"] = "google"
    binding = "unavailable"
    page.goto(invite_url)
    page.locator("#google").click()
    expect(page.locator("#account-dashboard")).to_be_visible()
    assert events.count("referral_bind") == 1
    binding = "ineligible"
    for _ in range(2):
        page.goto(account)
        expect(page.locator("#account-dashboard")).to_be_visible()
        assert events.count("referral_bind") == 2
    page.context.close()
    print("PASS account remains usable on temporary failure and ineligible referral")
    assert not errors, errors
    browser.close()
