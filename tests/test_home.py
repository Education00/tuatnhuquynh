"""Exercise the storefront and Ha Account entry points with fully intercepted traffic."""
import json
import mimetypes
import shutil
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from playwright.sync_api import sync_playwright, expect

shop = "https://www.huuanh.shop"
account = shop + "/tai-khoan/"
retired = "https://account.huuanh.shop/tai-khoan/"
config = json.loads(Path("vercel.json").read_text())
assert any(r["has"] == [{"type":"host","value":"account.huuanh.shop"}] and
           r["source"] == "/" and r["destination"] == account and not r["permanent"]
           for r in config["redirects"])
errors = []
oauth = []
gold_requests = []
connection = {"connectionId":"a1234567-1234-4567-8123-0123456789ab", "username":"fixture"}
approved = False
redirect_www = False
reopen_products = False
user = {"id": "fixture", "email": "fixture@example.invalid", "app_metadata": {"provider": "google"}}


def route(r):
    u = urlsplit(r.request.url)
    assert connection["connectionId"] not in r.request.url and "/referrals/" not in unquote(r.request.url)
    assert u.path != "/rest/v1/gold_recipients"
    if u.hostname == "www.huuanh.shop" and redirect_www:
        # Keep the follow-up request intercepted too (HTTP redirects bypass Playwright routes).
        destination = r.request.url.replace(shop, 'https://huuanh.shop')
        return r.fulfill(content_type='text/html', body='<script>location.replace(' + json.dumps(destination) + ')</script>')
    if u.hostname in ("www.huuanh.shop", "account.huuanh.shop", "huuanh.shop"):
        f = Path(u.path.lstrip("/"))
        if f.is_dir():
            f /= "index.html"
        assert f.resolve().is_relative_to(Path.cwd()) and f.is_file(), f
        csp = next((h["value"] for group in config["headers"] if group["source"] == u.path
                    for h in group["headers"] if h["key"] == "Content-Security-Policy"), "")
        if f == Path("index.html") and reopen_products:
            return r.fulfill(body=f.read_text().replace(" data-mod-only", ""), content_type="text/html",
                             headers={"Content-Security-Policy": csp})
        return r.fulfill(path=f, content_type=mimetypes.guess_type(f)[0], headers={"Content-Security-Policy": csp})
    assert u.hostname == "kvhqzctzfaukormgtbov.supabase.co", u.hostname
    if u.path.endswith("/authorize"):
        params = parse_qs(u.query)
        assert params["provider"] == ["google"] and params["code_challenge_method"] == ["s256"]
        callback = params["redirect_to"][0]
        assert callback.split("?")[0] == account
        oauth.append("redirect")
        destination = callback + ("&" if "?" in callback else "?") + "code=fixture"
        return r.fulfill(content_type="text/html", body="<script>location.replace(" + json.dumps(destination) + ")</script>")
    if r.request.method == "OPTIONS":
        return r.fulfill(status=204, headers={"Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"*",
                                             "Access-Control-Allow-Methods":"GET,POST,OPTIONS"})
    if u.path.endswith("/token"):
        assert r.request.post_data_json["code_verifier"]
        oauth.append("exchange")
    if u.path.endswith("/ziokatz") and r.request.post_data_json.get("action") == "gold_account":
        assert r.request.headers["authorization"] == "Bearer mock"
        assert r.request.post_data_json == {"action":"gold_account"}
        gold_requests.append("gold_account")
        return r.fulfill(json={"state":"ready", **connection}, headers={"Access-Control-Allow-Origin":"*"})
    if u.path.endswith("/create-locket-gold-order"):
        body = r.request.post_data_json
        action = body["action"]
        gold_requests.append(action)
        assert action in ("catalog", "quote") and not {"referralLink", "accountToken"} & body.keys()
        price = {"plan":"gold-3", "baseAmount":30000, "amount":30000, "discountAmount":0, "promo":None}
        payload = {"catalog":{"plans":[price]}, "quote":price}
        return r.fulfill(json=payload[action], headers={"Access-Control-Allow-Origin":"*"})
    data = {"settings":{"external":{"google":approved}}, "token":{"access_token":"mock", "refresh_token":"mock",
            "user":user, "expires_in":3600, "token_type":"bearer"}, "user":user,
            "customer_accounts":{"display_name":"Test", "username":"test"}, "my_order_history":{"orders":[],"trials":[]},
            "my_wallet_balance":0, "my_wallet_activity":[], "shop_ratings":{"count":0}}
    return r.fulfill(json=data.get(u.path.split("/")[-1], {}), headers={"Access-Control-Allow-Origin":"*"})


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    context = browser.new_context(viewport={"width":390, "height":844})
    p = context.new_page()
    p.route("**/*", route)
    p.set_default_timeout(5000)
    p.on("pageerror", lambda error: errors.append(str(error)))
    p.add_init_script("sessionStorage.setItem('ha-home-visited-v1','1')")
    # The login form must paint before the auth scripts. Early input survives initialization.
    pending = []
    p.route('**/assets/js/account/entry.js*', lambda r: pending.append(r))
    p.goto(account + '?mode=signup', wait_until='commit')
    expect(p.locator('#google')).to_be_visible()
    expect(p.locator('#title')).to_have_text('Đăng ký')
    expect(p.locator('#to-login')).to_be_visible()
    expect(p.locator('#email-continue')).to_have_text('Đăng ký')
    expect(p.locator('.card-head')).to_have_css('background-image', 'none')
    expect(p.locator('#account-dashboard')).to_be_hidden()
    route(pending.pop())
    expect(p.locator('#google')).to_be_hidden()
    expect(p.locator('#title')).to_have_text('Đăng ký')

    p.goto(account, wait_until='commit')
    expect(p.locator('#google')).to_be_visible()
    expect(p.locator('[data-pane=loading]')).to_be_hidden()
    expect(p.locator('#account-dashboard')).to_be_hidden()
    p.locator('[name=email]').fill(user['email'])
    route(pending.pop())
    expect(p.locator('#google')).to_be_hidden()  # Explicitly disabled by this fixture.
    expect(p.locator('[name=email]')).to_have_value(user['email'])
    expect(p.locator('#account-dashboard')).to_be_hidden()

    approved = True
    p.goto(account, wait_until='commit')
    p.locator('#google').click()
    expect(p.locator('#google')).to_be_disabled()
    assert not oauth
    p.unroute('**/assets/js/account/entry.js*')
    route(pending.pop())
    expect(p.locator('#account-dashboard')).to_be_visible()
    assert oauth == ['redirect', 'exchange']
    oauth.clear()
    p.evaluate("localStorage.removeItem('huuanh-shop-session')")
    approved = False
    # All storefront routes must expose the same compact menu, including on short screens.
    p.set_viewport_size({"width":320, "height":520})
    p.emulate_media(reduced_motion="reduce")
    menu = p.locator("#shop-menu")
    links = None
    for path in ("/", "/install-guide/", "/gioi-thieu/", "/tuy-chinh/"):
        p.goto(shop + path)
        for dark in (False, True):
            if dark:
                p.locator("[data-theme-switch]").click()
            p.locator("#shop-toggle").click()
            expect(menu).to_be_visible()
            expect(menu.locator(".menu-head, .menu-foot")).to_have_count(0)
            expect(menu.locator("nav a[aria-current]")).to_have_attribute("href", path)
            expect(menu).to_have_css("color", "rgb(246, 246, 244)" if dark else "rgb(23, 23, 21)")
            expect(p.locator(".zalo-fab")).to_be_hidden()
            rows = menu.locator("nav a").evaluate_all("rows => rows.map(a => [a.getAttribute('href'), a.innerText])")
            if links is None:
                links = rows
            assert rows == links, path
            assert menu.evaluate("""el => el.scrollWidth <= el.clientWidth &&
                el.getBoundingClientRect().bottom <= innerHeight && el.getBoundingClientRect().left > 0""")
            menu.locator("nav a").last.scroll_into_view_if_needed()
            expect(menu.locator("nav a").last).to_be_in_viewport()
            p.locator("#shop-toggle").click()
            expect(menu).to_be_hidden()
        p.locator("[data-theme-switch]").click()
    print("PASS compact navigation on all storefront pages in light and dark mode")
    p.set_viewport_size({"width":390, "height":844})
    p.emulate_media(reduced_motion="no-preference")
    p.goto(shop)
    p.locator("#shop-toggle").click()
    delays = p.locator("#shop-menu nav a").evaluate_all("""rows => rows.map(row =>
        row.getAnimations()[0]?.effect.getTiming().delay)""")
    assert all(isinstance(x, int) for x in delays) and delays == sorted(set(delays)), delays
    assert p.locator("#shop-menu svg").evaluate_all("items => items.every(i => getComputedStyle(i).borderRadius==='0px')")
    p.evaluate("() => {const b=document.querySelector('#shop-toggle'); b.click(); b.click()}")
    expect(p.locator("#shop-toggle")).to_have_attribute("aria-expanded", "true")
    p.keyboard.press("Escape")
    expect(p.locator("#shop-menu")).to_be_hidden()
    p.locator("#shop-toggle").click()
    p.mouse.click(10, 230)
    expect(p.locator("#shop-menu")).to_be_hidden()
    for mode in ("normal", "fallback", "reduced"):
        if mode == "fallback":
            p.evaluate("document.startViewTransition=undefined")
        if mode == "reduced":
            p.emulate_media(reduced_motion="reduce")
        for dark in (True, False):
            p.locator("[data-theme-switch]").click()
            if mode == "normal":
                p.wait_for_function("""document.getAnimations().some(a=>a.animationName==='theme-sweep')""")
            elif mode == "fallback":
                expect(p.locator(".theme-wash")).to_have_count(1)
            else:
                expect(p.locator(".theme-wash")).to_have_count(0)
            p.wait_for_function("!document.documentElement.classList.contains('theme-changing')")
            assert p.evaluate("document.documentElement.classList.contains('shop-night')") == dark
    expect(p.locator(".lookup-icon")).to_have_attribute("src", "/assets/index/appicons/icon-9.png")
    for width in (320, 375, 390, 430, 719, 1280):
        p.set_viewport_size({"width":width, "height":844})
        p.click("[aria-controls=original-plan]")
        first = p.locator(".official-tier").first.bounding_box()
        rail = p.locator(".official-tier-rail")
        if width <= 719:
            assert rail.evaluate("e=>e.scrollWidth>e.clientWidth")
            rail.evaluate("e=>e.scrollLeft=e.scrollWidth")
            assert rail.evaluate("e=>e.scrollLeft>0")
            rail.evaluate("e=>e.scrollLeft=0")
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
        p.click("[aria-controls=mod-plans]")
        mod = p.locator("#mod-plans .plan").first.bounding_box()
        if width <= 719:
            assert first["x"] == mod["x"] > 0 and first["width"] == mod["width"], (width, first, mod)
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
    print("PASS menu, theme x2, fallback, reduced motion, Gold/Mod widths 320–1280")
    expect(p.locator(".shop-receive")).to_have_text("Nhận Gold")
    for _ in range(2):
        p.locator(".shop-receive").click()
        p.wait_for_url(shop + "/?plan=trial#pricing")
        expect(p.locator("#mod-dialog")).to_have_count(0)
        trial = p.locator("#mod-plans .plan").first
        expect(trial.locator(".pname")).to_be_in_viewport()
        expect(trial.locator(".pdesc")).to_contain_text("3 ngày")
        expect(trial.locator(".price")).to_have_text("Miễn phí")
        trial.locator("button").click()
        p.wait_for_url(account + "?purchase=trial")
        expect(p.locator("#title")).to_have_text("Đăng nhập để dùng thử")
        expect(p.locator("#mod-dialog")).to_have_count(0)
        p.locator("#account-home").click()
        p.wait_for_url(shop + "/")
        p.locator("#mod-plans").evaluate("el => el.scrollLeft = el.scrollWidth")
    p.locator("#shop-toggle").click()
    p.locator("[data-account-label]").click()
    p.wait_for_url(account)
    expect(p.locator("[name=email]")).to_be_visible()
    expect(p.locator("#google")).to_be_hidden()
    p.locator("#account-home").click()
    p.wait_for_url(shop + "/")
    for path in ("?mode=signup#orders", "?purchase=quarter", "?purchase=trial", "?view=wallet", "#wallet", "#orders", "#goldWallet=00000000-0000-4000-8000-000000000001"):
        p.goto(retired + path)
        p.wait_for_url(account + path)
    p.goto(retired + "?walletOrder=4567")
    p.wait_for_url(account + "#wallet")
    p.goto(retired + "?next=https://example.invalid&view=orders&code=discard#untrusted")
    p.wait_for_url(account + "?view=orders")
    p.goto(shop + "/tai-khoan/#error=cancelled")
    expect(p.locator("#status")).to_contain_text("hủy")
    assert p.url == shop + "/tai-khoan/"
    # Existing PKCE links must redeem on www, with no cross-origin code forwarding.
    p.evaluate("localStorage.setItem('huuanh-shop-session-code-verifier', JSON.stringify('fixture/recovery'))")
    p.goto(shop + "/tai-khoan/?code=fixture")
    expect(p.locator('[data-pane=reset]')).to_be_visible()
    assert p.url.startswith(account + "#reset=") and oauth == ["exchange"]
    reset_url = p.url
    copy = context.new_page()
    copy.route("**/*", route)
    copy.goto(reset_url)
    expect(copy.locator('[data-pane=email]')).to_be_visible()
    expect(copy.locator('[data-pane=reset]')).to_be_hidden()
    copy.close()
    p.reload()
    expect(p.locator('[data-pane=reset]')).to_be_visible()
    p.evaluate("location.hash = 'reset=tampered'")
    p.reload()
    expect(p.locator('[data-pane=email]')).to_be_visible()
    expect(p.locator('[data-pane=reset]')).to_be_hidden()
    assert p.url == account
    p.evaluate("localStorage.setItem('huuanh-shop-session-code-verifier', JSON.stringify('fixture/recovery'))")
    p.goto(account + "?code=fixture")
    expect(p.locator('[data-pane=reset]')).to_be_visible()
    assert p.url != reset_url
    p.evaluate("""() => {
        const key = 'huuanh-account-reset'
        const state = JSON.parse(sessionStorage.getItem(key))
        state.expires = Date.now() - 1
        sessionStorage.setItem(key, JSON.stringify(state))
    }""")
    p.reload()
    expect(p.locator('#status')).to_contain_text('hết hạn')
    expect(p.locator('[data-pane=reset]')).to_be_hidden()
    assert p.url == account
    oauth.clear()
    p.evaluate("localStorage.removeItem('huuanh-shop-session')")
    p.goto(shop + "/")  # Leave the recovery document before opening a fragment on the same host.
    approved = True
    p.goto(account + "#orders")
    # A session alone must not expose the dashboard before verification.
    def pause_verification(request):
        if request.request.method == 'OPTIONS':
            return route(request)
        pending.append(request)
        p.evaluate("window.verifyingUser = true")

    p.route('**/auth/v1/user', pause_verification)
    p.locator("#google").click()
    p.wait_for_function("window.verifyingUser === true")
    expect(p.locator('[data-pane=loading]')).to_be_visible()
    expect(p.locator('#account-dashboard')).to_be_hidden()
    expect(p.locator('[name=email]')).to_be_hidden()
    route(pending.pop())
    p.unroute('**/auth/v1/user')
    expect(p.locator('[data-view=orders]')).to_be_visible()
    assert p.url == account and oauth == ["redirect", "exchange"], (p.url, oauth)
    p.locator("#view-back").click()
    p.locator("#account-home").click()
    expect(p.locator(".shop-receive")).to_have_text("Nhận Gold")
    expect(p.locator("[data-account-label] span")).to_have_text("Tài khoản của tôi")
    assert p.evaluate("!!localStorage.getItem('huuanh-shop-session')")
    assert not p.locator("iframe").count()
    # A sign-out in another tab updates the store and cannot revive an older storefront login.
    other = p.context.new_page()
    other.route("**/*",route)
    other.goto(shop + "/")
    other.evaluate("localStorage.setItem('huuanh-account-session', JSON.stringify({user:{id:'old'}}))")
    other.evaluate("localStorage.removeItem('huuanh-shop-session')")
    other.close()
    assert not p.evaluate("async()=> (await (await import('/assets/js/account/store-session.js')).storeSession()).signedIn")
    expect(p.locator("[data-account-label] span")).to_have_text("Đăng nhập")
    p.locator('[aria-controls=original-plan]').click()
    connect = p.locator('#gold-connect')
    expect(connect).to_be_visible()
    expect(connect).to_contain_text('Đăng nhập huuanh.shop')
    expect(connect.locator('input, form')).to_have_count(0)
    expect(connect).not_to_contain_text('@fixture')
    expect(p.locator('#gold-upgrade-dialog')).to_be_hidden()
    p.locator('[aria-controls=mod-plans]').click()
    expect(p.locator('#gold-connect')).to_be_hidden()
    assert not p.evaluate("sessionStorage.getItem('ha-gold-return')")
    p.goto(account)
    p.locator("#google").click()
    expect(p.locator('#account-dashboard')).to_be_visible()
    p.goto(shop + "/#pricing")
    expect(p.locator(".shop-receive")).to_have_text("Nhận Gold")
    # Production redirects www to the apex. Only www is allowlisted by Supabase.
    redirect_www = True
    p.goto(account + '?view=orders')
    expect(p.locator('[name=email]')).to_be_visible()
    assert p.url == 'https://huuanh.shop/tai-khoan/?view=orders'
    p.locator('#google').click()
    expect(p.locator('[data-view=orders]')).to_be_visible()
    assert p.url == 'https://huuanh.shop/tai-khoan/'
    assert oauth[-2:] == ["redirect", "exchange"]

    # A plan-first guest must resume on the same apex tab after the www PKCE callback.
    p.evaluate("localStorage.removeItem('huuanh-shop-session')")
    p.goto('https://huuanh.shop/?plan=trial')
    p.wait_for_url('https://huuanh.shop/tai-khoan/?purchase=trial')
    expect(p.locator('#title')).to_have_text('Đăng nhập để dùng thử')
    p.locator('#google').click()
    p.wait_for_url('https://huuanh.shop/#pricing')
    expect(p.locator('#mod-dialog .md-target')).to_be_visible()
    expect(p.locator('#mod-dialog .md-plan')).to_contain_text('Miễn phí')
    p.locator('#mod-dialog .md-close').click()

    reopen_products = True
    p.evaluate("localStorage.removeItem('huuanh-shop-session')")
    p.reload()  # Reload the same pricing URL with the full catalog fixture.
    expect(connect).to_be_hidden()
    gold_requests.clear()
    p.locator('[aria-controls=original-plan]').click()
    p.locator('[data-gold-plan="gold-3"]').click()
    p.wait_for_url('https://huuanh.shop/tai-khoan/?purchase=gold-3')
    assert "gold_account" not in gold_requests
    p.locator('#google').click()
    p.wait_for_url('https://huuanh.shop/#pricing')
    expect(p.locator('#gold-upgrade-dialog')).to_be_visible()
    expect(p.locator('#gold-upgrade-term')).to_contain_text('3 tháng')
    expect(p.locator('#gold-recipient')).to_contain_text('@fixture')
    expect(p.locator('#gold-checkout-start')).to_be_enabled()
    assert 'gold_account' in gold_requests and 'begin' not in gold_requests
    p.keyboard.press('Escape')

    # Direct connect links open the original Gold connection panel without placing an order.
    gold_requests.clear()
    for path in ['/ket-noi-gold/', '/#gold-connect', '/?connect=gold']:
        p.goto('https://huuanh.shop/tai-khoan/')
        p.goto('https://huuanh.shop' + path)
        p.wait_for_url('https://huuanh.shop/#gold-connect')
        expect(p.locator('[aria-controls=original-plan]')).to_have_attribute('aria-pressed','true')
        expect(connect).to_be_visible()
        expect(connect.locator('.account-chip')).to_contain_text('@fixture')
        expect(p.locator('#gold-upgrade-dialog')).to_be_hidden()
    assert 'gold_account' in gold_requests and 'begin' not in gold_requests
    other = p.context.new_page()
    other.route('**/*',route)
    other.goto('https://huuanh.shop/')
    other.evaluate("localStorage.removeItem('huuanh-shop-session')")
    expect(connect).to_be_visible()
    expect(connect).to_contain_text('Đăng nhập huuanh.shop')
    expect(connect).not_to_contain_text('@fixture')
    other.close()
    print("PASS Gold shop login, provider account check, sign-out and checkout review")
    assert not errors, errors
    print("PASS new/old entry, deep links, error, gated Google PKCE, profile and storefront session")
    browser.close()
