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
short_code = "A19B62C8EF"
short_code_lower = short_code.lower()
invite_url = account + "?mode=signup&ref=" + code
short_invite_url = shop + "/ref/" + short_code_lower
ticket = "signed-visit-fixture"
user = {"id": str(uuid4()), "email": "friend@example.invalid", "email_confirmed_at": "2026-12-01T00:00:00Z",
        "app_metadata": {"provider": "google"}}
session = {"access_token": "test-token", "refresh_token": "fixture", "expires_in": 3600,
           "token_type": "bearer", "user": user}
profile = {"username": "inviter", "display_name": "Test"}
program = {"code": code, "invite_code": short_code, "total": 2, "waiting": 1, "goal": 3, "claims": []}
batch = uuid4().hex
attempts = []
errors, events, devices = [], [], set()
binding = "bound"
paused = True


def rewards(body):
    """Each successful request spends one batch even if more are available."""
    global batch
    assert set(body) == {"p_device", "p_handle", "p_batch"}
    claims = program["claims"]
    available = program["total"] - 3 * len(claims)
    if body["p_handle"] is None:
        assert body["p_batch"] is None
    else:
        assert available >= 3
        attempts.append((body["p_handle"], body["p_batch"]))
        if body["p_batch"] != batch:
            return {"error": "stale_batch"}
        claims.insert(0, {"id": str(uuid4()), "handle": body["p_handle"], "status": "pending",
                          "note": None, "created_at": "2026-12-01T00:00:00Z", "round": len(claims) + 1})
        available -= 3
        batch = uuid4().hex
    return {**program, "available": available, "progress": min(available, 3),
            "batch": batch if available >= 3 else None}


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
        if paused and path.name == "index.html":
            html = path.read_text().replace('id="invite-banner"', 'id="invite-banner" hidden')
            html = html.replace('data-go="invite"', 'data-go="invite" hidden')
            html = html.replace("          document.getElementById('signup-referral-field').hidden = params.has('ref') || !!sessionStorage.getItem('ha-invite-visit')\n", "")
            return route.fulfill(content_type="text/html", body=html)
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
        "my_ctv": {"enabled": False},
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
            events.append("customer_accounts_post")
            profile = body
        responses[key] = profile or []
    if key == "referral_visit":
        assert body == {"p_code": code}
        responses[key] = {"ticket": ticket}
    if key == "referral_code_visit":
        assert body in ({"p_code": short_code}, {"p_code": "0000000000"})
        responses[key] = {"ticket": ticket} if body["p_code"] == short_code else {}
    if key in ("referral_bind", "referral_bind_setup", "referral_rewards"):
        assert req.headers.get("authorization") == "Bearer test-token"
        assert UUID(body["p_device"]).version == 4
        devices.add(body["p_device"])
    if key == "referral_bind":
        assert body == {"p_ticket": ticket, "p_device": body["p_device"]}
        if binding == "unavailable":
            return route.fulfill(status=429, json={"message": "Try later"}, headers=headers)
        responses[key] = {"status": binding}
    if key == "referral_bind_setup":
        assert body == {"p_code": short_code, "p_device": body["p_device"]}
        if binding == "unavailable":
            return route.fulfill(status=429, json={"message": "Try later"}, headers=headers)
        responses[key] = {"status": binding}
    if key == "referral_rewards":
        responses[key] = rewards(body)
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
            Object.defineProperty(navigator, 'share', {value:async data=>window.shared=data})
            Object.defineProperty(navigator, 'clipboard', {value:{writeText:async text=>window.copied=text}})""")
        return p

    page = open_page()
    page.goto(shop)
    expect(page.locator("#invite-banner")).to_be_hidden()
    for link in (account + "?mode=signup", invite_url):
        page.goto(link)
        expect(page.locator("#google")).to_be_visible()
        expect(page.locator("#signup-referral-field")).to_be_hidden()
        expect(page.locator("#invite-entry")).to_be_hidden()
        expect(page.locator("#email-continue")).to_be_enabled()
    page.goto(account + "?view=invite")
    page.locator("#google").click()
    expect(page.locator("[data-view=home]")).to_be_visible()
    expect(page.locator("[data-go=invite]")).to_be_hidden()
    page.goto(account + "?view=invite")
    expect(page.locator("[data-view=home]")).to_be_visible()
    expect(page.locator("[data-view=invite]")).to_be_hidden()
    expect(page.locator(".row[data-go=wallet]")).to_be_visible()
    assert not any(event.startswith("referral_") for event in events)
    page.context.close()
    print("PASS referrals hidden on home, signup, old links and account after login")

    # Run the remaining referral checks against the unlocked HTML.
    paused = False
    events.clear()
    page = open_page()
    page.goto(shop)
    page.locator("#invite-banner").click()
    page.wait_for_url(account + "?view=invite")
    page.locator("#google").click()
    expect(page.locator("[data-view=invite]")).to_be_visible()

    def check_counts(total, available):
        expect(page.locator("#invite-total")).to_have_text(str(total))
        expect(page.locator("#invite-available")).to_have_text(str(available))
        expect(page.locator("#invite-progress")).to_have_text(f"{min(available, 3)}/3")
        expect(page.locator("#invite-badge")).to_have_text(f"{total}/12 bạn")
        expect(page.locator("#invite-milestones .invite-step")).to_have_count(4)
        expect(page.locator("#invite-milestones .invite-step.is-reached")).to_have_count(min(total // 3, 4))
        expect(page.locator("#invite-link")).to_be_visible()
        expect(page.locator("#invite-code")).to_have_text(short_code_lower)
        if available >= 3:
            expect(page.locator("#invite-claim")).to_be_visible()
            expect(page.locator("#invite-reward")).to_contain_text(f"{available // 3} tháng Gold Mod")
            expect(page.locator("#invite-callout")).to_contain_text(f"{available // 3} tháng Gold Mod")
        else:
            expect(page.locator("#invite-claim")).to_be_hidden()
            expect(page.locator("#invite-callout")).to_contain_text(f"Mời thêm {3 - available} bạn")

    check_counts(2, 2)
    expect(page.locator("#invite-waiting")).to_contain_text("1 bạn")
    expect(page.locator("#invite-link")).to_have_value(short_invite_url)
    page.locator("#invite-copy").click()
    assert page.evaluate("window.copied") == short_invite_url
    page.locator("#invite-copy-code").click()
    assert page.evaluate("window.copied") == short_code_lower
    page.locator("#invite-share").click()
    shared = page.evaluate("window.shared")
    assert shared["url"] == short_invite_url and short_code_lower in shared["text"]
    for width in (320, 390, 1280):
        page.set_viewport_size({"width": width, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    program.update(total=3, waiting=0)
    page.locator("#invite-refresh").click()
    check_counts(3, 3)
    expect(page.locator("#invite-waiting")).to_be_hidden()
    submit = page.locator("#invite-claim button[type=submit]")
    page.locator("#invite-handle").fill("https://example.invalid/tester")
    submit.click()
    expect(page.locator("#invite-claim-message")).to_contain_text("tên người dùng")
    assert not attempts

    # Two complete rounds. A stale submission may refresh but must never
    # spend a different batch on the user's behalf.
    program.update(total=6)
    page.locator("#invite-refresh").click()
    check_counts(6, 6)
    stale, batch = batch, uuid4().hex
    first = batch
    page.locator("#invite-handle").fill("@tester")
    submit.click()
    expect(page.locator("#invite-message")).to_contain_text("Tiến độ đã thay đổi")
    assert attempts == [("tester", stale)]
    check_counts(6, 6)
    page.locator("#invite-handle").fill("@tester")
    submit.click()
    check_counts(6, 3)
    history = page.locator("#invite-claim-status .invite-claim-row")
    expect(history).to_have_count(1)
    expect(history.first).to_contain_text("tester")
    expect(page.locator("#invite-status-title")).to_contain_text("chờ shop duyệt")
    assert attempts[-1] == ("tester", first)

    # One more activation arrives before a second request for the same handle.
    second = batch
    program.update(total=7)
    page.locator("#invite-refresh").click()
    check_counts(7, 4)
    page.locator("#invite-handle").fill("tester")
    submit.click()
    check_counts(7, 1)
    assert attempts == [("tester", stale), ("tester", first), ("tester", second)]
    page.locator("#view-back").click()
    page.locator("button[data-go=invite]").click()
    check_counts(7, 1)
    expect(history).to_have_count(2)
    expect(history.first).to_have_attribute("data-round", "2")
    expect(history.last).to_have_attribute("data-round", "1")
    program["claims"][0].update(status="delivered", note="Đã xử lý")
    page.locator("#invite-refresh").click()
    expect(page.locator("#invite-status-title")).to_contain_text("1 tháng Locket Gold Mod")
    expect(page.locator("#invite-note")).to_have_text("Đã xử lý")
    expect(history.last).to_contain_text("chờ shop duyệt")
    check_counts(7, 1)
    assert len(devices) == 1 and "referral_bind" not in events
    page.context.close()
    print("PASS link/code sharing, mobile layout, stale batch, two rounds and one remaining credit")

    # Sign up from a separate browser. The visit must precede authentication,
    # survive the redirect and bind only once, even after reopening the account.
    for provider, source in (("google", "link"), ("email", "link"), ("google", "code"), ("email", "code")):
        profile = None
        user["id"] = str(uuid4())
        user["app_metadata"]["provider"] = provider
        events.clear()
        page = open_page()
        if source == "link":
            visit = "referral_visit"
            page.goto(invite_url)
            expect(page.locator("#invite-entry")).to_contain_text("Bạn được mời")
            expect(page.locator("#signup-referral")).to_be_hidden()
            if provider == "google":
                # A subsequent link should not replace an accepted referral.
                page.goto(account + "?mode=signup&ref=" + str(uuid4()))
                expect(page.locator("#invite-entry")).to_contain_text("Bạn được mời")
        else:
            visit = "referral_code_visit"
            page.goto(account + "?mode=signup")
            expect(page.locator("#signup-referral")).to_be_hidden()
        if provider == "google":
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
        if source == "link":
            expect(page.locator("#signup-referral")).to_be_hidden()
        else:
            expect(page.locator("#signup-referral")).to_be_visible()
            page.fill("#signup-referral", short_code.lower())
        page.locator(".setup-submit").click()
        expect(page.locator("[data-pane=signup-success]")).to_be_visible()
        bind_rpc = "referral_bind" if source == "link" else "referral_bind_setup"
        assert [e for e in events if e.endswith("_visit")] == [visit]
        if source == "link":
            assert events.index(visit) < events.index("authorize" if provider == "google" else "otp")
        else:
            assert events.index(visit) < events.index("customer_accounts_post")
        assert events.index("user") < events.index(bind_rpc)
        page.goto(account)
        expect(page.locator("#account-dashboard")).to_be_visible()
        assert events.count(bind_rpc) == 1
        page.context.close()
        print("PASS single referral attribution through", provider, "with", source)

    # Unknown codes cannot be silently accepted during setup. Signup is still possible
    # without a referral after clearing the field.
    profile = None
    user["id"] = str(uuid4())
    user["app_metadata"]["provider"] = "google"
    events.clear()
    page = open_page()
    page.goto(account + "?mode=signup")
    page.locator("#google").click()
    page.fill("[data-pane=setup] [name=name]", "Test")
    page.fill("#setup-username", "friend")
    expect(page.locator("#signup-referral")).to_be_visible()
    page.fill("#signup-referral", "0000000000")
    page.locator(".setup-submit").click()
    expect(page.locator("#signup-referral-status")).to_be_visible()
    expect(page.locator("#signup-referral")).to_be_editable()
    assert events.count("referral_code_visit") == 1 and "customer_accounts_post" not in events
    page.fill("#signup-referral", "")
    page.locator(".setup-submit").click()
    expect(page.locator("[data-pane=signup-success]")).to_be_visible()
    assert events.count("referral_code_visit") == 1 and "referral_bind" not in events and "referral_bind_setup" not in events
    page.context.close()
    print("PASS invalid referral code blocked until cleared")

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
    page.locator("button[data-go=invite]").click()
    expect(page.locator("#invite-message")).to_contain_text("Chưa tải được tiến độ")
    assert events.count("referral_bind") == 2 and "referral_rewards" not in events
    binding = "ineligible"
    for _ in range(2):
        page.goto(account)
        expect(page.locator("#account-dashboard")).to_be_visible()
        assert events.count("referral_bind") == 3
    page.context.close()
    print("PASS account remains usable on temporary failure and ineligible referral")
    assert not errors, errors
    browser.close()
