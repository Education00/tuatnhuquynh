"""Run from the repository root. Playwright intercepts every request, including Auth and payOS."""

import json
import mimetypes
import shutil
import time
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

user = {
    "id": "00000000-0000-4000-9000-000000000002",
    "email": "test@example.invalid",
    "last_sign_in_at": "2026-12-12T01:11:00Z",
    "email_confirmed_at": "2026-12-11T01:11:00Z",
    "app_metadata": {"provider": "email", "role": "admin", "owner_console": True},
}
me = {"display_name": "Thanh An", "username": "thanh_an", "avatar": None}
token = "1a0fae76-22c0-4567-a4d7-53f97c32abec"
activation = {}
ctv = {"enabled":False}
ctv_calls = []
refund_reason = "Lý do hoàn tiền: Kích hoạt thất bại"
refund_notice = "Tiền hoàn sẽ được cộng vào ví Ha Account, kể cả khi bạn thanh toán bằng QR."
install = "https://manhlocket.click/u/fixture/locketgold.mobileconfig"
branded_install = "https://huuanh.shop/dns/u/fixture/locketgold.mobileconfig"
gold = {
    "token": token,
    "orderCode": "45",
    "plan": "gold-1",
    "amount": 9000,
    "discountAmount": 1000,
    "baseAmount": 10000,
    "promo": None,
    "checkoutPath": "/gold-payment.html#" + token,
    "state": "choose",
    "walletEnabled": True,
}
session = {
    "access_token": "local-testing-only",
    "expires_in": 3600,
    "expires_at": int(time.time() + 3600),
    "refresh_token": "local-fixture",
    "user": user,
    "token_type": "bearer",
}
errors = []
requests = []
fail_wallet = False
needs_profile = False
google_enabled = False
restore_by_account = False
connection = {"connectionId":"a1234567-1234-4567-8123-0123456789ab", "username":"fixture"}
linked = False
gold_activations = []
mod_only = True


def check_gold_begin(request):
    body = request.post_data_json
    assert linked and body["connectionId"] == connection["connectionId"]
    assert not {"referralLink", "accountToken"} & body.keys()
    assert request.headers["x-account-token"] == session["access_token"]


def fulfill(r):
    global needs_profile, linked
    u = urlsplit(r.request.url)
    assert connection["connectionId"] not in r.request.url
    assert "/referrals/" not in unquote(r.request.url)
    assert u.path != "/rest/v1/gold_recipients"
    if u.netloc == "pay.payos.vn":
        return r.fulfill(body="Test")
    if u.path == "/api/locket-profile":
        return r.fulfill(
            json={"username": "tester", "displayName": "Test", "uid": "testuid", "membership": "Free"}
        )
    if u.netloc in ["www.huuanh.shop", "payment.huuanh.shop"]:
        path = Path(unquote(u.path).lstrip("/"))
        if u.path.startswith("/o/"):
            path = Path("payment.html")
        if path.is_dir():
            path = path / "index.html"
        if path.is_file() and path.resolve().is_relative_to(Path.cwd()):
            if path == Path("index.html"):
                html = path.read_text().replace(" data-mod-only", "")
                if mod_only:
                    html = html.replace("<main>", "<main data-mod-only>")
                if u.query == "legacy-shop-fixture":
                    # Check the old order retry path without listing digital goods in the new catalog.
                    html = html.replace('<div class="dns-wrap">',
                        '<div class="dns-wrap"><button class="vip-shop" data-app="shop">Gian hàng số</button>')
                return r.fulfill(body=html, content_type="text/html")
            return r.fulfill(
                path=path, content_type=mimetypes.guess_type(path)[0] or "application/octet-stream"
            )
        errors.append("missing " + str(path))
        return r.abort()
    k = u.path.split("/")[-1]
    if r.request.method == "OPTIONS":
        return r.fulfill(
            status=204,
            headers={
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Headers": "*",
                "Access-Control-Allow-Methods": "POST,GET,OPTIONS,PATCH,PUT",
            },
        )
    body = r.request.post_data_json or {}
    requests.append((k, body.get("action")))
    data = {
        "settings": {"external": {"google": google_enabled}},
        "user": user,
        "customer_accounts": me,
        "my_ctv": ctv,
        "my_wallet_balance": 100000,
        "my_wallet_activity": [
            {"id":"r49", "kind":"refund", "order_code":49, "amount":9000,
             "created_at":"2026-12-12T02:11:00Z", "paid_at":"2026-12-12T02:11:00Z"},
            {"kind":"credit", "amount":100000, "created_at":"2026-12-12T01:11:00Z"}
        ],
        "my_order_history": {
            "trials": [{"plan":"trial", "expires_at":"2099-01-01T00:00:00Z",
                        "dns_install_url":"https://manhlocket.click/u/trial/test.mobileconfig"}],
            "orders": [
                {"order_code":49, "plan":"month", "amount":9000, "checkout_token":token,
                 "paid_at":"2026-12-12T02:11:00Z", "created_at":"2026-12-12T02:11:00Z",
                 "locket_handle":"refunded", "mod_state":"refunded", "dns_install_url":install},
                {"order_code":48, "plan":"quarter", "amount":25000, "checkout_token":token,
                 "paid_at":"2026-12-12T01:11:00Z", "created_at":"2026-12-12T01:11:00Z",
                 "locket_handle":"tester", "dns_install_url":install},
                {"order_code":47, "plan":"month", "amount":10000, "checkout_token":token,
                 "paid_at":None, "created_at":"2026-12-12T01:11:00Z", "dns_install_url":install},
                {"order_code":46, "plan":"month", "amount":10000, "checkout_token":token,
                 "paid_at":"2026-12-12T01:11:00Z", "created_at":"2026-12-12T01:11:00Z",
                 "dns_install_url":"https://manhlocket.click.example.invalid/test"},
                {
                    "order_code": 50,
                    "plan": "zio-dns",
                    "zio_id": "zio-dns-fixture",
                    "zio_kind": "dns",
                    "zio_title": "50-in-1 Apps · Gói 1 Tháng",
                    "zio_state": "ready",
                    "zio_method": "free",
                    "zio_discount": 20000,
                    "amount": 0,
                    "paid_at": "2026-12-12T03:11:00Z",
                    "created_at": "2026-12-12T03:11:00Z",
                    "dns_install_url": "https://dns.ziokatzhub.online/p/12345678-1111-4111-8111-abcdefabcdef",
                    "dns_guide_url": "https://dns.ziokatzhub.online/doh/secret",
                },
                {
                    "order_code": 45,
                    "checkout_token": token,
                    "amount": 9000,
                    "paid_at": "2026-12-12T01:11:00Z",
                    "created_at": "2026-12-12T01:11:00Z",
                    "plan": "gold-1",
                }
            ],
        },
        "rate_order": {},
        "shop_ratings": {"count": 0},
        "owner-admin": {"orders": [], "topups": [], "capabilities": {"write": False}, "audit": []},
    }
    data.update(
        {
            "otp": {},
            "verify": session,
            "token": session,
            "recover": {},
        }
    )
    if "/factors/" in u.path:
        assert "/factors/test-totp/" in u.path
        if k == "challenge":
            data[k] = {"id":"fixture-challenge"}
        elif k == "verify":
            assert body["challenge_id"] == "fixture-challenge"
            if body["code"] != "123456":
                return r.fulfill(status=400,json={"error_code":"mfa_verification_failed","code":"mfa_verification_failed","message":"Invalid code"},
                                 headers={"Access-Control-Allow-Origin":"*"})
            data[k] = {**session, "access_token":"verified-token"}
    if k == "user" and r.request.method == "PUT" and user.get("factors"):
        assert r.request.headers["authorization"] == "Bearer verified-token"
    if k == "customer_accounts" and needs_profile:
        if r.request.method == "POST":
            needs_profile = False
            me.update(body)
        else:
            data[k] = []
    if k == "ziokatz":
        if body["action"] == "catalog" and body["app"] == "shop":
            data[k] = {"items":[{"product":"sample","title":"Sản phẩm thử","amount":15000}]}
        elif body["action"] == "begin" and body["app"] == "shop":
            assert body["amount"] == 10000 and body["customerInput"] == "fixture"
            assert body["method"] == "wallet" and body["promo"] == "SAVE"
            activation["vip_request"] = body["id"]
            return r.abort()
        elif body["action"] == "refresh":
            assert body["id"] == activation["vip_request"]
            data[k] = {"order_code":322,"title":"Sản phẩm thử","state":"ready","method":"wallet","amount":10000}
        elif body["action"] == "gold_account":
            assert r.request.headers["authorization"] == "Bearer " + session["access_token"]
            assert body == {"action":"gold_account"}
            data[k] = {"state":"ready", **connection} if linked else {"state":"unlinked"}
        elif body["action"] == "gold_login":
            assert r.request.headers["authorization"] == "Bearer " + session["access_token"]
            if body.get("password") == "wrongpass":
                return r.fulfill(status=401, json={"error":"invalid_credentials"}, headers={"Access-Control-Allow-Origin":"*"})
            assert body == {"action":"gold_login", "email":"khach@gmail.com", "password":"secret"}
            data[k] = {"state":"phone", "challengeId":token, "username":"fixture"}
        elif body["action"] == "gold_send_otp":
            assert body == {"action":"gold_send_otp", "challengeId":token, "phone":"0987654321"}
            data[k] = {"state":"otp", "challengeId":token, "phoneMasked":"09•••••321", "retryAfter":30}
        elif body["action"] == "gold_verify_otp":
            if body.get("code") == "000000":
                return r.fulfill(status=400, json={"error":"invalid_otp"}, headers={"Access-Control-Allow-Origin":"*"})
            assert body == {"action":"gold_verify_otp", "challengeId":token, "phone":"0987654321", "code":"123456"}
            linked = True
            data[k] = {"state":"ready", **connection}
        elif body["action"] in ("gold_cancel_auth", "gold_disconnect"):
            linked = False
            data[k] = {"state":"unlinked"}
        elif body["action"] == "gold":
            assert r.request.headers["authorization"] == "Bearer " + session["access_token"]
            gold_activations.append(body)
            if "connectionId" in body:
                assert body == {"action":"gold", "code":45, "connectionId":connection["connectionId"]}
                data[k] = {"state":"ready"}
            else:
                assert body == {"action":"gold", "code":45}
                data[k] = {"state":"new", **connection}
        elif body["action"] == "catalog":
            data[k] = {"items":[
                {"product":body["app"],"package":"1month","label":"Gói 1 tháng","amount":21000},
                {"product":body["app"],"package":"3month","label":"Gói 3 tháng","amount":45000},
            ]}
        elif body["action"] == "quote":
            promo = body["promo"].upper()
            if promo == "BAD":
                return r.fulfill(status=422, json={"error":"invalid_promo"},headers={"Access-Control-Allow-Origin":"*"})
            base = body["listAmount"]
            discount = {"SAVE":5000,"FREE":base,"":0}[promo]
            data[k] = {"amount":base-discount,"discountAmount":discount,"promo":promo or None,
                       "owner":user["id"],"walletEnabled":True,"balance":40000}
        elif body["action"] == "begin":
            assert body["owner"] == user["id"] and body["listAmount"] == 45000
            assert body["product"] == "50in1" and body["package"] == "3month"
            method = body["method"]
            assert body["amount"] == (0 if method=="free" else 40000)
            assert body["promo"] == ("FREE" if method=="free" else "SAVE")
            data[k] = {"url":"https://pay.payos.vn/web/dns"} if method=="qr" else {
                "receipt":{"order_code":321,"title":"50-in-1","method":method,"state":"queued",
                           "amount":body["amount"],"discountAmount":45000-body["amount"]}
            }
        else:
            raise AssertionError(body)
    if k == "customer-wallet":
        data[k] = {
            "url": "https://pay.payos.vn/web/test",
            "state": "ready",
            "balance": 100000,
            "amount": 9000,
            "plan": "gold-1",
        }
    if k == "create-locket-gold-order":
        assert not {"referralLink", "accountToken"} & body.keys()
        if body.get("action") == "begin":
            check_gold_begin(r.request)
        if body.get("action") == "catalog":
            data[k] = {"plans": [gold]}
        elif body.get("action") == "confirm_qr":
            data[k] = {**gold, "state": "pending", "qr": "test", "expiresAt": int((time.time() + 900) * 1000)}
        else:
            data[k] = gold
    if k == "mod-ctv":
        assert body["action"] == "lookup" and body["target"] in ("tester", "expired")
        data[k] = {"username":"tester", "uid":"testuid", "membership":"Free", "trialEligible":True}
        if body["target"] == "expired":
            data[k].update(username="expired",trialEligible=False,expiresAt="2026-01-01T00:00:00Z")
        if restore_by_account:
            data[k].update(membership="Gold",trialEligible=False,expiresAt="2099-01-01T00:00:00Z")
            if restore_by_account in ("lifetime", "unknown_expiry", "other_owner"):
                data[k].update(expiresAt=None)
                if restore_by_account == "lifetime":
                    data[k].update(lifetime=True)
    if k == "ctv-order":
        assert body["expectedOwner"]==user["id"] and body["expectedAmount"]==7000
        assert body["handle"]=="tester" and body["plan"]=="month"
        assert r.request.headers["authorization"]=="Bearer "+session["access_token"]
        ctv_calls.append(body)
        if len(ctv_calls)==1:
            return r.abort()
        data[k]={"checkoutPath":"/o/"+token}
        activation.update(plan="month",amount=7000,method="wallet",activation="ready",links={"dns_install_url":install})
    if k == "create-locket-order":
        if body.get("action") == "catalog":
            return r.fulfill(json={"plans":[{"plan":"month","amount":9500,"discountAmount":500}]},
                             headers={"Access-Control-Allow-Origin":"*"})
        if body.get("action") == "quote":
            signed_in = "x-account-token" in r.request.headers
            if body.get("promo") not in (None,"SAVE10","FREE100"):
                return r.fulfill(status=409,json={"error":"invalid_promo"},headers={"Access-Control-Allow-Origin":"*"})
            price = dict(month=10000,quarter=25000,halfYear=45000,year=65000,lifetime=99000)[body["plan"]]
            saved = price if body.get("promo") == "FREE100" else price//10 if body.get("promo") else 0
            automatic = 500 if body["plan"] == "month" else 0
            saved = max(automatic, saved)
            return r.fulfill(json={"planDiscountAmount":automatic,"applied":"plan" if automatic and automatic==saved else "coupon" if saved else "none","amount":price-saved,"discountAmount":saved,"promo":body.get("promo"),
                "balance":(0 if body["plan"]=="quarter" else 100000) if signed_in else None,"owner":user["id"] if signed_in else None,
                "walletEnabled":True}, headers={"Access-Control-Allow-Origin":"*"})
        if body.get("action") == "wallet":
            assert r.request.headers.get("x-account-token") == session["access_token"]
            assert body["plan"] == "month" and body["promo"] == "SAVE10" and body["expectedAmount"] == 9000
            assert body["expectedOwner"] == user["id"]
            activation.update(amount=9000,plan="month",method="wallet")
        if body.get("action") == "begin":
            assert "x-account-token" in r.request.headers
            if body.get("promo") == "FREE100":
                assert body["expectedAmount"] == 0
                activation.update(amount=0,plan=body["plan"],method="free")
            else:
                assert body["expectedAmount"] == 65000
        data[k] = {
            "checkoutPath": "/o/" + token,
            "plan": "year",
            "amount": 5000,
            "orderCode": 99,
            "handle": "tester",
            "paid": True,
            **activation,
        }
        if body.get("action") in ("trial", "trial_receipt"):
            assert r.request.headers.get("x-account-token") == session["access_token"]
            assert len(body["trialToken"]) == 36
        if body.get("action") == "trial":
            if body["handle"] == "expired":
                return r.fulfill(status=409, json={"error":"trial_unavailable"}, headers={"Access-Control-Allow-Origin":"*"})
            if body["handle"] == "active":
                return r.fulfill(status=409, json={"error":"trial_active"}, headers={"Access-Control-Allow-Origin":"*"})
            assert body["handle"] == "tester"
            data[k] = {"links":{"dns_guide_url":"https://manhlocket.click/kich-hoat?dns_token=trial"}}
        if body.get("action") == "trial_receipt":
            if restore_by_account:
                assert body["handle"] == "tester"
                if restore_by_account == "other_owner":
                    return r.fulfill(status=409, json={"error":"trial_active"}, headers={"Access-Control-Allow-Origin":"*"})
                if restore_by_account in ("lifetime", "unknown_expiry"):
                    return r.fulfill(json={"plan":"lifetime", "orderCode":456, "expiresAt":None,
                        "accountReceipt":True, "links":{"dns_install_url":install}}, headers={"Access-Control-Allow-Origin":"*"})
                paid_receipt = {"plan":"month","orderCode":123} if restore_by_account == "paid" else {}
                return r.fulfill(json={"expiresAt":"2099-01-01T00:00:00Z", "accountReceipt":True,
                    **paid_receipt, "links":{"dns_install_url":install}}, headers={"Access-Control-Allow-Origin":"*"})
            if body["handle"] == "tester":
                return r.fulfill(json={"expiresAt":"2026-12-17T10:30:00Z", "links":{"dns_install_url":install}}, headers={"Access-Control-Allow-Origin":"*"})
            assert body["trialToken"] == token
            data[k] = {"links":{"dns_install_url":install}}
    if k not in data:
        errors.append("unexpected " + k)
    if k == "customer_accounts" and r.request.method == "PATCH":
        me.update(body)
    return r.fulfill(
        status=503 if fail_wallet and k == "my_wallet_activity" else 200,
        json=data.get(k, {}),
        headers={"Access-Control-Allow-Origin": "*"},
    )


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=shutil.which("chromium"))

    def open_page():
        page = b.new_page(
            viewport={"width": 390, "height": 844}, reduced_motion="reduce", service_workers="block"
        )
        page.set_default_timeout(5000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/*", fulfill)
        return page

    def login_for_trial(tab):
        # Neither the private receipt token nor the Locket handle belongs in the login URL.
        tab.wait_for_url("https://www.huuanh.shop/tai-khoan/?purchase=trial")
        assert ("create-locket-order", "trial") not in requests
        assert ("create-locket-order", "trial_receipt") not in requests
        tab.fill("[name=email]", user["email"])
        tab.locator("#email-continue").click()
        tab.fill("[name=code]", "123456")
        tab.wait_for_url("https://www.huuanh.shop/#pricing", timeout=10000)

    ordinary = open_page()
    ordinary.goto("https://www.huuanh.shop/?plan=trial")
    ordinary.wait_for_url("https://www.huuanh.shop/tai-khoan/?purchase=trial")
    ordinary.goto("https://www.huuanh.shop/#pricing")
    ordinary.locator("#mod-plans .plan").first.locator("button").click()
    login_for_trial(ordinary)
    ordinary.locator("#mod-dialog .md-target").fill("tester")
    ordinary.get_by_text("Kiểm tra link Locket").click()
    expect(ordinary.locator(".md-person span")).to_have_text("@tester")
    ordinary.evaluate("localStorage.removeItem('huuanh-shop-session')")
    ordinary.get_by_text("Xác nhận dùng thử 0đ").click()
    expect(ordinary.get_by_text("Phiên đăng nhập đã hết hạn", exact=True)).to_be_visible()
    ordinary.get_by_text("Đăng nhập lại", exact=True).click()
    login_for_trial(ordinary)
    expect(ordinary.get_by_text("Xác nhận dùng thử 0đ")).to_be_visible()
    assert ("create-locket-order", "trial") not in requests
    ordinary.close()

    private = open_page()
    private.goto("https://www.huuanh.shop/payment.html?plan=trial#handle=active&receipt=" + token)
    login_for_trial(private)
    expect(private.locator(".dns-install")).to_have_attribute("href", branded_install)
    assert requests.count(("create-locket-order", "trial_receipt")) == 1
    assert ("create-locket-order", "trial") not in requests
    private.close()
    requests.clear()

    guest_context = b.new_context(viewport={"width":390,"height":844},service_workers="block")
    guest = guest_context.new_page()
    guest.set_default_timeout(5000)
    guest.route("**/*", fulfill)
    guest.goto("https://www.huuanh.shop/payment.html?plan=trial#handle=tester")
    login_for_trial(guest)
    expect(guest.locator(".md-person span")).to_have_text("@tester")
    assert ("create-locket-order", "trial") not in requests
    guest.get_by_text("Xác nhận dùng thử 0đ").click()
    expect(guest.get_by_text("Xem hướng dẫn DNS")).to_be_visible()
    expect(guest.locator(".md-receipt")).to_contain_text("17/12/2026")
    assert guest.locator("iframe").count() == 0
    assert requests.count(("create-locket-order", "trial")) == 1
    expect(guest.locator('#dns-url, .dns-copy')).to_have_count(0)
    expect(guest.locator('.dns-install')).to_have_count(0)
    guest.goto("https://www.huuanh.shop/payment.html?plan=trial#handle=active")
    expect(guest.locator(".md-person span")).to_have_text("@active")
    guest.get_by_text("Xác nhận dùng thử 0đ").click()
    expect(guest.get_by_text('Tài khoản đang có gói còn hạn')).to_be_visible()
    expect(guest.get_by_text('Kiểm tra lại DNS')).to_have_count(0)
    expect(guest.locator('.dns-install')).to_have_count(0)
    expect(guest.get_by_text('Mở đơn hàng để cài DNS')).to_have_attribute('href','https://www.huuanh.shop/tai-khoan/?view=orders')
    expect(guest.locator('#trial-receipt, #dns-url')).to_have_count(0)
    def new_tab():
        tab = guest.context.new_page()
        tab.set_default_timeout(5000)
        tab.route('**/*', fulfill)
        return tab
    authorized = new_tab()
    authorized.goto("https://www.huuanh.shop/payment.html?plan=trial#handle=active&receipt="+token)
    expect(authorized.locator(".dns-install")).to_have_attribute("href", branded_install)
    expect(authorized.locator("#dns-url, .dns-copy")).to_have_count(0)
    assert 'receipt=' not in authorized.url
    authorized.close()
    expect(guest.locator(".dns-install")).to_have_attribute("href", branded_install)
    expect(guest.locator("#dns-url, .dns-copy")).to_have_count(0)
    expect(guest.get_by_text('Cài đặt hồ sơ DNS ngay')).to_have_attribute('href', branded_install)
    guest.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>window.copied=s}})")
    guest.locator('.md-save').click()
    assert guest.evaluate('window.copied') == "https://www.huuanh.shop/payment.html?plan=trial#handle=active&receipt="+token
    reopened = new_tab()
    reopened.goto("https://www.huuanh.shop/payment.html?plan=trial#handle=active")
    expect(reopened.locator(".dns-install")).to_have_attribute("href", branded_install)
    expect(reopened.locator("#dns-url, .dns-copy")).to_have_count(0)
    assert reopened.evaluate("!JSON.stringify(localStorage).includes('mobileconfig')")
    assert requests.count(("create-locket-order","trial_receipt")) == 4
    assert requests.count(("create-locket-order","trial")) == 2
    reopened.close()
    for width in (320,390,768,1280):
        guest.set_viewport_size({"width":width,"height":844})
        assert guest.evaluate("document.documentElement.scrollWidth<=innerWidth")
    guest.goto("https://www.huuanh.shop/payment.html?plan=trial#handle=expired")
    guest.get_by_text("Xác nhận dùng thử 0đ").click()
    guest.get_by_text("Nâng cấp gói trả phí").click()
    expect(guest.locator(".md-option")).to_have_count(5)
    guest.evaluate("localStorage.removeItem('huuanh-shop-session')")
    guest.locator(".md-option").first.click()
    guest.wait_for_url("https://www.huuanh.shop/tai-khoan/?purchase=month",timeout=10000)
    assert ("create-locket-order", "begin") not in requests
    guest.evaluate("s=>localStorage.setItem('huuanh-shop-session', JSON.stringify(s))", session)
    guest.reload()
    guest.wait_for_url("https://www.huuanh.shop/#pricing")
    expect(guest.locator(".md-person span")).to_have_text("@expired")
    expect(guest.locator(".md-action")).to_contain_text("9.500")
    assert ("create-locket-order", "begin") not in requests
    guest_context.close()
    print("Trial sign-in, private receipt, confirmation, cross-tab restore and paid upgrade OK")
    requests.clear()
    page = open_page()
    page.add_init_script(
        "if (location.hostname === 'www.huuanh.shop') localStorage.setItem('huuanh-shop-session',"
        + json.dumps(json.dumps(session))
        + ");sessionStorage.setItem('ha-home-visited-v1','1')"
    )

    def go(p):
        page.goto("https://www.huuanh.shop/" + p, wait_until="load")

    try:
        go("tai-khoan/")
        page.locator("[data-go=wallet]").first.wait_for()
        expect(page.locator("[data-go=ctv]")).to_be_hidden()
        ctv.update(enabled=True,owner=user["id"],prices={"month":7000},balance=10000,sales=1,total=7000,
                   orders=[dict(order_code=35,plan="month",amount=7000,mod_state="ready",locket_handle="tester",checkout_token=token)])
        page.set_viewport_size({"width":320,"height":740})
        page.reload()
        page.locator("[data-go=ctv]").click()
        panel=page.locator("[data-view=ctv]")
        expect(panel).to_contain_text("1 đơn thành công")
        expect(panel.locator("a")).to_have_attribute("href","https://payment.huuanh.shop/o/"+token)
        assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth && document.documentElement.scrollWidth<=innerWidth")
        panel.locator("input").fill("@tester")
        for attempt in range(2):
            page.once("dialog",lambda d:d.accept())
            panel.locator("button.ctv-submit").click()
            if attempt==0:
                expect(panel.get_by_role("status")).to_contain_text("Chưa xác nhận")
        page.wait_for_url("https://payment.huuanh.shop/o/"+token)
        expect(page.locator(".dns-install").first).to_be_visible()
        assert len(ctv_calls)==2 and ctv_calls[0]==ctv_calls[1]
        ctv.clear()
        ctv.update(enabled=False)
        activation.clear()
        print("CTV wallet checkout, safe retry, mobile and DNS receipt OK")
        page.set_viewport_size({"width":390,"height":844})
        go("tai-khoan/")
        page.locator("[data-go=wallet]").first.wait_for()
        expect(page.locator("[data-go=ctv]")).to_be_hidden()
        page.locator("[data-go=wallet]").first.click()
        expect(page.locator("#wallet-history")).to_contain_text("Cộng tiền")
        refund = page.locator("#wallet-history .wallet-entry").filter(has_text="#49")
        expect(refund).to_contain_text("+9.000")
        expect(refund).to_contain_text("Hoàn tiền Locket Mod")
        expect(refund).to_contain_text(refund_reason)
        expect(refund).not_to_contain_text("Nạp tiền")
        expect(refund.locator("a")).to_have_count(0)
        fail_wallet = True
        page.locator("#wallet-refresh").click()
        expect(page.locator("#wallet-status")).to_contain_text("Chưa tải được")
        fail_wallet = False
        page.locator("#wallet-form button").click()
        page.wait_for_url("https://pay.payos.vn/web/test")
        print("wallet, error handling and top-up OK")
        contact = "Liên hệ"
        for link in ("?buy=gold-3", "?resume=gold-1"):
            go(link)
            expect(page.locator("#original-plan")).to_be_visible()
            expect(page.locator("[data-gold-plan]:disabled + .maintenance-contact:visible")).to_have_text([contact] * 5)
            expect(page.locator("#gold-upgrade-dialog")).to_be_hidden()
        expect(page.locator(".vip-card button:disabled + .maintenance-contact:visible")).to_have_text([contact] * 9)
        expect(page.locator(".vip-bottom strong:visible")).to_have_count(0)
        expect(page.locator(".vip-shop")).to_have_count(0)
        expect(page.locator(".vip-shop + .maintenance-contact")).to_have_count(0)
        expect(page.locator('a.maintenance-contact[href="https://zalo.me/0369587039"][target="_blank"][rel~="noopener"]')).to_have_count(14)
        expect(page.locator("#mod-plans button:enabled")).to_have_count(6)
        assert ("ziokatz", "gold_account") not in requests and ("create-locket-gold-order", "begin") not in requests
        activation["vip_request"] = token
        go("?zio=" + token)
        expect(page.locator(".zio-result")).to_contain_text("#322")
        print("Mod-only sales, disabled Gold/VIP/shop, deep links and existing receipts OK")

        # Keep checking all checkout paths with the storefront reopened.
        mod_only = False
        requests.clear()
        go("")
        expect(page.locator(".maintenance-contact")).to_have_count(0)
        expect(page.locator(".vip-card")).to_have_count(9)
        expect(page.locator(".vip-bottom strong:visible")).to_have_count(9)
        expect(page.locator(".vip-shop")).to_have_count(0)
        page.locator(".dns-entry").click()
        page.locator('[data-kind="single"]').click()
        expect(page.locator(".vip-card:visible")).to_have_count(7)
        page.locator("#dns-search").fill("tat man hinh")
        expect(page.locator(".vip-card:visible")).to_have_id("vip-youtube")
        page.locator(".dns-search button").click()
        page.locator('[data-kind="bundle"]').click()
        expect(page.locator(".vip-card:visible")).to_have_count(2)
        page.locator("#dns-search").fill("spotify")
        expect(page.locator(".vip-card:visible")).to_have_id("vip-combo")
        page.locator(".dns-term select").select_option("3month")
        expect(page.locator("#vip-combo .dns-price")).to_contain_text("45.000")
        page.locator("#vip-combo button").click()
        expect(page.locator(".dns-benefits img")).to_have_count(8)
        expect(page.locator('.zio-plans [aria-pressed="true"]')).to_contain_text("3 tháng")
        expect(page.locator(".vip-pay")).to_contain_text("45.000")
        page.locator(".vip-close").click()
        page.locator("#dns-search").fill("unmatched-app")
        page.locator(".dns-empty button").click()
        expect(page.locator(".vip-card:visible")).to_have_count(9)
        page.locator(".dns-term select").select_option("1month")
        expect(page.locator("#zio-product")).to_have_count(0)
        page.locator("#vip-50in1").scroll_into_view_if_needed()
        expect(page.locator("#vip-50in1 .vip-bottom strong")).to_contain_text("21.000")
        page.locator("#vip-50in1 button").click()
        expect(page.locator("#vip-product-name")).to_contain_text("50-in-1")
        expect(page.locator(".dns-benefits li")).to_have_text(["Alight Motion","Adobe Mobile","PicsArt","CamScanner"])
        expect(page.locator(".vip-pay")).to_contain_text("21.000")
        page.locator(".zio-plans button").nth(1).click()
        expect(page.locator(".vip-pay")).to_contain_text("45.000")
        assert ("ziokatz", "begin") not in requests
        page.locator(".vip-pay").click()
        expect(page.locator(".vip-review")).to_be_visible()
        pay = page.locator(".vip-pay")
        code = page.locator("#vip-code")
        apply = page.locator(".vip-coupon button")
        wallet = page.locator(".vip-method input[value=wallet]")
        expect(wallet).to_be_disabled()
        code.fill("BAD")
        apply.click()
        expect(page.locator(".vip-status")).to_contain_text("Mã không áp dụng")
        expect(pay).to_be_disabled()
        code.fill("save")
        apply.click()
        expect(page.locator(".vip-total")).to_contain_text("40.000")
        expect(wallet).to_be_enabled()
        apply.click()
        expect(page.locator(".vip-total")).to_contain_text("45.000")
        expect(wallet).to_be_disabled()
        for method in ["wallet","free","qr"]:
            if method != "wallet":
                page.locator("#vip-50in1 button").click()
                page.locator(".zio-plans button").nth(1).click()
                pay.click()
            code.fill("FREE" if method=="free" else "SAVE")
            apply.click()
            expect(apply).to_have_text("Bỏ mã")
            if method=="free":
                expect(page.locator(".vip-method")).to_be_hidden()
                expect(pay).to_contain_text("Xác nhận đơn 0")
            else:
                expect(pay).to_contain_text("40.000")
            if method=="wallet":
                wallet.check()
                expect(pay).to_contain_text("bằng ví")
                for width in [320,390,768]:
                    page.set_viewport_size({"width":width,"height":780})
                    assert page.locator("#vip-details").evaluate("d=>d.scrollWidth<=d.clientWidth")
                    if width==390:
                        assert page.locator("#vip-details").evaluate("d=>d.scrollHeight<=d.clientHeight")
                assert ("ziokatz", "begin") not in requests
            pay.click()
            if method!="qr":
                expect(page.locator("#vip-details")).to_be_hidden()
                expect(page.locator(".zio-result")).to_contain_text("Số dư ví" if method=="wallet" else "Miễn phí")
        page.wait_for_url("https://pay.payos.vn/web/dns",timeout=8000)
        assert requests.count(("ziokatz","begin"))==3
        go("?legacy-shop-fixture")
        page.locator(".vip-shop").click()
        page.locator(".zio-plans button").first.click()
        page.locator(".vip-input").fill("fixture")
        pay.click()
        code.fill("SAVE")
        apply.click()
        expect(page.locator(".vip-total")).to_contain_text("10.000")
        wallet.check()
        pay.click()
        expect(pay).to_have_text("Kiểm tra lại đơn này")
        pay.click()
        expect(page.locator(".zio-result")).to_contain_text("#322")
        assert requests.count(("ziokatz","begin"))==4
        assert requests.count(("ziokatz","refresh"))==1
        print("VIP and shop prices, promo, insufficient funds, wallet, free, payOS and lost response OK")
        go("tai-khoan/#orders")
        expect(page.locator('[data-view=orders]')).to_be_visible()
        history = page.locator('#orders-history')
        expect(history.get_by_text("Xem đơn ứng dụng và DNS")).to_have_count(0)
        expect(history.get_by_text("Xem biên nhận")).to_have_count(0)
        expect(history.locator('.order-dns')).to_have_count(3)
        dns_entry = history.locator(".wallet-entry").filter(has_text="#50")
        expect(dns_entry).to_contain_text("50-in-1 Apps")
        expect(dns_entry).to_contain_text("0\u00a0₫")
        expect(dns_entry.locator('.order-dns a.dns-install-btn')).to_have_text('Cài DNS nhanh')
        expect(dns_entry.locator('.order-dns a.dns-install-btn')).to_have_attribute(
            'href', 'https://huuanh.shop/dns/zio/12345678-1111-4111-8111-abcdefabcdef.mobileconfig'
        )
        expect(dns_entry).not_to_contain_text('ziokatzhub')
        refund = history.locator(".wallet-entry").filter(has_text="#49")
        expect(refund).to_contain_text("9.000")
        expect(refund).to_contain_text("Đã hoàn tiền vào ví Ha Account")
        expect(refund).to_contain_text(refund_reason)
        expect(refund).not_to_contain_text("Đã thanh toán")
        expect(refund.locator(".order-dns")).to_have_count(0)
        expect(refund.get_by_text("Xem biên nhận")).to_have_count(0)
        assert not gold_activations
        history.locator('.zio-gold button').click()
        expect(history.locator('.zio-gold')).to_contain_text('@fixture')
        expect(history.locator('.zio-gold input, .zio-gold form')).to_have_count(0)
        assert gold_activations == [{"action":"gold", "code":45}]
        history.locator('.zio-gold button').click()
        expect(history.locator('.zio-gold')).to_contain_text('Đã hoàn tất')
        assert len(gold_activations) == 2 and gold_activations[-1]["connectionId"] == connection["connectionId"]
        expect(history.locator('.wallet-entry').first).to_contain_text('dùng thử')
        expect(history.locator('.order-dns input').first).to_have_value('https://huuanh.shop/dns/u/trial/test.mobileconfig')
        paid = history.locator('.wallet-entry').filter(has_text="@tester")
        expect(paid.locator('.order-dns input')).to_have_value(branded_install)
        expect(paid.locator('.order-dns a.dns-install-btn')).to_have_text('Cài DNS nhanh')
        expect(paid.locator('.order-dns a')).to_have_attribute("href", branded_install)
        page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>window.copied=s}})")
        paid.get_by_text('Sao chép', exact=True).click()
        expect(paid.get_by_role('status')).to_contain_text('Đã sao chép')
        assert page.evaluate('window.copied') == branded_install
        page.evaluate("Object.defineProperty(navigator,'clipboard',{value:null})")
        paid.get_by_text('Sao chép', exact=True).click()
        expect(paid.get_by_role('status')).to_contain_text('Nhấn giữ')
        assert paid.locator('input').evaluate('e=>e.selectionEnd-e.selectionStart===e.value.length')
        for width in (320,390,768):
            page.set_viewport_size({"width":width,"height":844})
            assert history.evaluate("e=>e.scrollWidth<=e.clientWidth && document.documentElement.scrollWidth<=innerWidth")
        page.set_viewport_size({"width":390,"height":844})
        print('Private trial and paid DNS history, copy fallback and mobile widths OK')
        page.locator("#view-back").click()
        page.locator("[data-go=profile]").click()
        page.locator("#edit-open").click()
        page.fill("#edit-name", "Trần An")
        page.locator("#edit-profile button").click()
        expect(page.locator("#edit-message")).to_contain_text("Đã cập nhật")
        print("orders and profile OK")
        go("tai-khoan/?view=admin")
        expect(page.locator("#admin-link")).to_have_attribute("href", "https://adminhuuanh.huuanh.shop/")
        expect(page.locator(".ha-admin")).to_have_count(0)
        assert ("owner-admin", "admin_snapshot") not in requests
        go("tai-khoan/#goldWallet=" + token)
        expect(page.locator("#ha-private-dialog")).to_contain_text("9.000")
        go("")
        expect(page.locator('.shop-receive')).to_have_text('Nhận Gold')
        expect(page.locator('[data-account-label] span')).to_have_text('Tài khoản của tôi')
        assert page.evaluate("!!localStorage.getItem('huuanh-shop-session')")
        page.locator("#shop-toggle").click()
        page.keyboard.press("Escape")
        gold_api = "create-locket-gold-order"
        connect = page.locator('#gold-connect')
        status = page.locator('#purchase-status')
        review = page.locator('#gold-upgrade-dialog')

        # Only the authenticated account response may enable the review, including on deep links.
        go("?resume=gold-1#pricing")
        expect(connect).to_be_visible()
        expect(review).to_be_hidden()
        expect(connect.locator('#gold-email')).to_be_visible()
        connect.locator('#gold-email').fill('khach@gmail.com')
        connect.locator('#gold-password').fill('wrongpass')
        connect.locator('button[type="submit"]').click()
        expect(connect.locator('#gold-status')).to_contain_text('Email hoặc mật khẩu')
        expect(connect.locator('#gold-password')).to_have_value('')
        connect.locator('#gold-password').fill('secret')
        connect.locator('button[type="submit"]').click()
        expect(connect.locator('#gold-phone')).to_be_visible()
        expect(connect.locator('#gold-info')).to_contain_text('@fixture')
        connect.locator('#gold-phone').fill('0987654321')
        connect.locator('button[type="submit"]').click()
        expect(connect.locator('#gold-otp')).to_be_visible()
        connect.locator('#gold-otp').fill('000000')
        connect.locator('button[type="submit"]').click()
        expect(connect.locator('#gold-status')).to_contain_text('Mã OTP')
        expect(connect.locator('#gold-otp')).to_have_value('')
        connect.locator('#gold-otp').fill('123456')
        connect.locator('button[type="submit"]').click()
        expect(review).to_be_visible()
        expect(page.locator('#gold-recipient')).to_contain_text('@fixture')
        assert (gold_api,'begin') not in requests
        page.keyboard.press('Escape')
        expect(connect.locator('.account-chip')).to_contain_text('@fixture')
        connect.get_by_text('Đổi tài khoản Locket').click()
        expect(connect.locator('#gold-email')).to_be_visible()
        linked = False
        assert not page.evaluate("JSON.stringify(localStorage).includes('secret') || JSON.stringify(sessionStorage).includes('secret')")

        # Opening pricing alone never requests the linked account or submits an order.
        before_checks = requests.count(("ziokatz","gold_account"))
        linked = True
        go("")
        expect(connect).to_be_hidden()
        expect(page.locator('[aria-controls=mod-plans]')).to_have_attribute('aria-pressed','true')
        assert requests.count(("ziokatz","gold_account")) == before_checks
        page.locator('[aria-controls=original-plan]').click()
        expect(page.locator('#official-gold-title')).to_be_visible()
        expect(connect.locator('.account-chip')).to_contain_text('@fixture')
        expect(review).to_be_hidden()
        assert requests.count(("ziokatz","gold_account")) == before_checks + 1
        count_quotes = lambda: requests.count((gold_api, "quote"))
        before = count_quotes()
        page.locator('[data-gold-plan="gold-1"]').click()
        price = page.locator("#gold-upgrade-price")
        confirm = page.locator("#gold-checkout-start")
        expect(price).to_contain_text("9.000")
        expect(confirm).to_be_enabled()
        expect(page.locator('#gold-recipient')).to_contain_text('@fixture')
        assert (gold_api, "begin") not in requests
        assert count_quotes() == before

        # A private coupon must not replace the public price, even when free.
        def free_quote(route):
            assert route.request.post_data_json["promo"] == "FREE"
            route.fulfill(json={**gold, "promo": "FREE", "amount": 0, "discountAmount": 10000},
                          headers={"Access-Control-Allow-Origin": "*"})
        page.route("**/" + gold_api, free_quote, times=1)
        page.fill("#gold-promo-code", "free")
        expect(confirm).to_be_disabled()
        page.locator("#gold-promo-check").click()
        expect(confirm).to_have_text("Xác nhận đơn 0đ")
        page.fill("#gold-promo-code", "")
        expect(price).to_contain_text("9.000")
        expect(confirm).to_be_enabled()
        assert count_quotes() == before

        # The server's price wins. Require a second click before any reservation.
        def changed(route):
            body = route.request.post_data_json
            assert body["action"] == "begin" and body["expectedAmount"] == 9000
            check_gold_begin(route.request)
            gold.update(amount=10000, discountAmount=0)
            route.fulfill(status=409, json={"error": "price_changed"},
                          headers={"Access-Control-Allow-Origin": "*"})
        page.route("**/" + gold_api, changed, times=1)
        confirm.click()
        expect(page.locator("#gold-promo-status")).to_contain_text("Giá đã cập nhật")
        expect(price).to_contain_text("10.000")
        assert count_quotes() == before + 1
        assert (gold_api, "begin") not in requests
        confirm.click()
        page.wait_for_url("**/gold-payment.html#*")
        page.locator("[value=qr]").check()
        page.locator("button.gold-primary").click()
        page.locator(".transfer-qr").wait_for()
        print("admin, wallet selection, Gold, QR OK")
        go("")
        page.locator('[aria-controls="mod-plans"]').click()
        expect(page.locator('#mod-plans .price')).to_have_count(6)
        page.locator("#mod-plans .plan").first.locator("button").click()
        expect(page.get_by_text('Đăng nhập Ha Account')).to_have_count(0)
        dialog = page.locator("#mod-dialog")
        for attempt in range(2):
            dialog.locator(".md-target").fill("tester")
            dialog.get_by_text("Kiểm tra link Locket").click()
            expect(dialog.locator(".md-person span")).to_have_text("@tester")
            expect(dialog.locator(".md-badge")).to_have_text("BẢN FREE")
            if not attempt:
                dialog.locator(".md-change").click()
        assert ("create-locket-order","trial") not in requests
        page.get_by_text('Xác nhận dùng thử 0đ').click()
        expect(page.get_by_text("Xem hướng dẫn DNS")).to_have_attribute("href", "https://manhlocket.click/kich-hoat?dns_token=trial")
        expect(dialog.locator(".md-receipt")).to_contain_text("17/12/2026")
        dialog.locator(".md-close").click()
        go("?plan=trial")
        dialog.locator(".md-target").fill("tester")
        dialog.get_by_text("Kiểm tra link Locket").click()
        expect(dialog.locator(".dns-install")).to_have_attribute("href", branded_install)
        expect(dialog.locator("#dns-url, .dns-copy")).to_have_count(0)
        # A second browser has the same verified Ha Account but no local guest token.
        page.evaluate("localStorage.clear(); sessionStorage.clear()")
        restore_by_account = True
        go("?plan=trial")
        dialog.locator(".md-target").fill("tester")
        dialog.get_by_text("Kiểm tra link Locket").click()
        expect(dialog.locator(".dns-install")).to_have_attribute("href", branded_install)
        expect(dialog.locator("#dns-url, .dns-copy")).to_have_count(0)
        expect(dialog.locator(".md-save")).to_have_count(0)
        assert not page.evaluate("localStorage.getItem('mod-trial:tester:receipt')")
        assert requests.count(("create-locket-order","trial")) == 1
        restore_by_account = "paid"
        go("?plan=trial")
        dialog.locator(".md-target").fill("tester")
        dialog.get_by_text("Kiểm tra link Locket").click()
        expect(dialog.get_by_text("Cài đặt hồ sơ DNS ngay")).to_have_attribute("href", branded_install)
        expect(dialog.locator(".md-dns-copy input")).to_have_value(branded_install)
        page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>window.copiedMod=s}})")
        dialog.locator(".md-copy-btn").click()
        expect(dialog.locator(".md-dns-copy .dns-status")).to_contain_text("Đã sao chép")
        assert page.evaluate("window.copiedMod") == branded_install
        page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:null})")
        dialog.locator(".md-copy-btn").click()
        expect(dialog.locator(".md-dns-copy .dns-status")).to_contain_text("Nhấn giữ")
        for width in (320, 390):
            page.set_viewport_size({"width": width, "height": 844})
            assert dialog.evaluate("e => e.scrollWidth <= e.clientWidth && document.documentElement.scrollWidth <= innerWidth")
        page.set_viewport_size({"width": 390, "height": 844})
        expect(dialog.locator(".md-receipt")).to_contain_text("Locket Mod 1 tháng")
        expect(dialog.locator(".md-receipt")).to_contain_text("123")
        expect(dialog.locator(".md-receipt")).not_to_contain_text("Free 3 Days")
        expect(dialog.locator(".md-save")).to_have_count(0)
        assert not page.evaluate("localStorage.getItem('mod-trial:tester:receipt')")
        # Gold can lack an expiry. Ask only for an owned receipt, never a new trial.
        for restore_by_account in ("lifetime", "unknown_expiry", "other_owner"):
            reads = requests.count(("create-locket-order", "trial_receipt"))
            go("?plan=trial")
            dialog.locator(".md-target").fill("tester")
            dialog.get_by_text("Kiểm tra link Locket").click()
            if restore_by_account == "other_owner":
                expect(dialog.get_by_text("Mở đơn hàng để cài DNS")).to_be_visible()
                expect(dialog.locator(".dns-install, .md-receipt")).to_have_count(0)
                assert install not in dialog.inner_html()
            else:
                expect(dialog.locator(".dns-install")).to_have_attribute("href", branded_install)
                expect(dialog.locator(".md-receipt")).to_contain_text("Locket Mod trọn đời")
                expect(dialog.locator(".md-receipt")).to_contain_text("Không giới hạn thời gian")
                expect(dialog.locator(".md-receipt")).to_contain_text("456")
            expect(dialog.locator(".md-save")).to_have_count(0)
            assert requests.count(("create-locket-order", "trial_receipt")) == reads + 1
            assert not page.evaluate("localStorage.getItem('mod-trial:tester:receipt')")
        assert requests.count(("create-locket-order","trial")) == 1
        assert ("create-locket-order","begin") not in requests and ("create-locket-order","wallet") not in requests
        restore_by_account = False
        go("?plan=trial")
        dialog.locator(".md-target").fill("expired")
        dialog.get_by_text("Kiểm tra link Locket").click()
        dialog.get_by_text("Nâng cấp gói trả phí").click()
        expect(dialog.locator(".md-option")).to_have_count(5)
        for index, price in enumerate(["9.500","25.000","45.000","65.000","99.000"]):
            dialog.locator(".md-option").nth(index).click()
            expect(dialog.locator(".md-person span")).to_have_text("@expired")
            expect(dialog.locator(".md-action")).to_contain_text(price)
            if index == 1:
                expect(dialog.locator(".md-methods")).to_contain_text("Thiếu 25.000")
                expect(dialog.locator('input[value="wallet"]')).to_be_disabled()
                expect(dialog.locator('input[value="qr"]')).to_be_checked()
            dialog.get_by_text("Chọn gói khác").click()
        go("")
        page.fill("#lookup-input", "expired")
        page.locator("#profile-lookup button").click()
        page.locator("#lookup-response .md-upgrade").click()
        expect(dialog.locator(".md-option")).to_have_count(5)
        expect(dialog.locator(".md-hint")).to_contain_text("@expired")
        assert requests.count(("create-locket-order","trial")) == 1
        assert ("create-locket-order","begin") not in requests
        print("Trial upgrade, preserved handle, all paid prices OK")
        go("")
        page.fill("#lookup-input", "tester")
        page.locator("#profile-lookup button").click()
        page.locator("#lookup-response a").click()
        page.locator("#mod-plans .plan:has([data-plan=year]) button").click()
        expect(dialog.locator(".md-action")).to_contain_text("65.000")
        dialog.locator(".md-action").click()
        page.wait_for_url("**/o/*")
        expect(page.locator("#checkout-content")).to_contain_text("Thanh toán thành công")
        expect(page.locator(".payment-redirect-notice")).to_contain_text("trang chủ sau")
        page.get_by_role("button", name="Ở lại trang này").click()
        expect(page.locator(".payment-redirect-notice")).to_have_count(0)
        activation.update(paid=False, amount=65000)
        go("")
        page.locator('[aria-controls="mod-plans"]').click()
        page.locator("#mod-plans .plan:has([data-plan=year]) button").click()
        dialog.locator(".md-target").fill("tester")
        dialog.get_by_text("Kiểm tra link Locket").click()
        expect(dialog.get_by_text("Tạo mã QR mới")).to_be_visible()
        expect(dialog.locator(".md-description")).to_contain_text("đang chờ thanh toán")
        activation.clear()
        dialog.get_by_text("Tiếp tục thanh toán", exact=False).click()
        page.wait_for_url("**/o/*")
        assert requests.count(("create-locket-order","begin")) == 1
        activation.update(paid=False, amount=65000, transfer={"qr":"fixture", "bin":"test", "account":"12345"})
        page.reload()
        expect(page.locator('.transfer-qr')).to_be_visible()
        expect(page.get_by_text("Mã QR chỉ sử dụng 1 lần", exact=True)).to_be_visible()
        expect(page.locator(".mod-qr-notice")).to_contain_text(refund_notice)
        activation.clear()
        activation.update(activation="review", amount=65000)
        page.get_by_text("Kiểm tra giao dịch ngay").click()
        for refresh in range(2):
            if refresh:
                page.reload()
            expect(page.locator('.mod-activation-error')).to_contain_text("Lỗi kích hoạt Locket Mod")
            expect(page.locator('#checkout-content .gold-card')).to_contain_text("Mã đơn 99")
            expect(page.locator('#checkout-content h2')).to_have_text("Thanh toán thành công")
            expect(page.locator('#checkout-content .gold-contact')).to_have_attribute("href", "https://zalo.me/0369587039")
            expect(page.locator('.transfer-qr, .mod-qr-notice, .payment-redirect-notice, #dns-url')).to_have_count(0)
        assert requests.count(("create-locket-order","begin")) == 1
        activation.clear()
        print("Mod checkout OK")
        activation.update(activation="ready", links={"dns_install_url":install,"dns_guide_url": "https://manhlocket.click/kich-hoat?dns_token=fixture"})
        page.reload()
        expect(page.locator("#mod-dialog").get_by_text("Xem hướng dẫn DNS")).to_have_count(0)
        expect(page.locator(".payment-redirect-notice")).to_have_count(0)
        expect(page.get_by_text("Cài đặt hồ sơ DNS ngay")).to_have_attribute("href", branded_install)
        steps = page.get_by_role("link", name="4 bước cài DNS trên iPhone")
        expect(steps).to_have_attribute("href", "https://www.huuanh.shop/install-guide/#dns-steps")
        expect(steps).to_have_attribute("target", "_blank")
        expect(page.locator('#mod-dialog').get_by_text('Lịch sử đơn hàng')).to_have_attribute('href','https://www.huuanh.shop/tai-khoan/?view=orders')
        expect(page.locator("#dns-url, .dns-copy")).to_have_count(0)
        go("")
        page.locator('[aria-controls="mod-plans"]').click()
        expect(page.locator('#mod-plans .plan:has([data-plan=month]) .price')).to_contain_text('9.500')
        page.locator('#mod-plans .plan:has([data-plan=month]) button').click()
        assert '9.500' in dialog.locator('.md-plan b').inner_text()
        expect(dialog.locator('.md-coupon summary')).to_have_text('+ Bạn có mã giảm giá?')
        dialog.locator(".md-target").fill("tester")
        dialog.locator(".md-coupon summary").click()
        dialog.locator(".md-code input").fill("invalid")
        dialog.locator(".md-apply").click()
        expect(dialog.locator(".md-coupon p")).to_contain_text("không hợp lệ")
        expect(dialog.locator(".md-action")).to_be_disabled()
        dialog.locator(".md-code input").fill("save10")
        dialog.locator(".md-apply").click()
        expect(dialog.locator(".md-plan b")).to_contain_text("9.000")
        dialog.locator(".md-action").click()
        expect(dialog.locator(".md-methods")).to_contain_text("100.000")
        dialog.locator(".md-apply").click()
        expect(dialog.locator(".md-action")).to_contain_text("9.500")
        dialog.locator(".md-code input").fill("save10")
        dialog.locator(".md-apply").click()
        expect(dialog.locator(".md-action")).to_contain_text("9.000")
        dialog.locator('input[value="wallet"]').check()
        expect(dialog.locator(".md-methods")).to_contain_text(refund_notice)
        expect(dialog.locator(".md-action")).to_contain_text("Thanh toán bằng ví")
        for width in (320,390):
            page.set_viewport_size({"width":width,"height":844})
            assert dialog.locator(".md-panel").evaluate("e=>e.scrollWidth<=e.clientWidth")
        page.once("dialog", lambda d: d.accept())
        dialog.locator(".md-action").click()
        page.wait_for_url("**/o/*")
        expect(page.locator(".gold-tag")).to_have_text("Ví Ha Account")
        expect(page.locator("#order-price")).to_contain_text("9.000")
        expect(page.locator(".dns-install")).to_have_attribute("href", branded_install)
        expect(page.locator("#dns-url, .dns-copy")).to_have_count(0)
        assert requests.count(("create-locket-order","wallet")) == 1
        assert requests.count(("create-locket-order","begin")) == 1
        print("Mod coupon, apply/remove, wallet and activation OK")

        # A refund is final, even if a cached response includes a stale DNS link.
        for method, amount, price in (("wallet", 9000, "9.000"), ("qr", 65000, "65.000")):
            plan = "year" if method == "qr" else "month"
            activation.clear()
            activation.update(method=method, plan=plan, amount=amount)
            if method == "qr":
                activation.update(paid=False, transfer={"qr":"fixture", "bin":"test", "account":"12345"})
                page.goto("https://payment.huuanh.shop/o/" + token)
                expect(page.locator(".transfer-qr")).to_be_visible()
            activation.update(paid=True, activation="refunded", links={"dns_install_url":install})
            if method == "qr":
                page.get_by_text("Kiểm tra giao dịch ngay").click()
            else:
                page.reload()
            for width in (320, 390):
                page.set_viewport_size({"width":width, "height":844})
                if width == 390:
                    page.reload()
                receipt = page.locator("#checkout-content")
                expect(receipt.locator(".gold-tag")).to_have_text("VietQR" if method=="qr" else "Ví Ha Account")
                expect(receipt.locator("h2")).to_have_text("Đã hoàn tiền vào ví Ha Account")
                expect(receipt.locator(".gold-card")).to_contain_text(price)
                expect(receipt).to_contain_text(refund_reason)
                expect(receipt).not_to_contain_text("Thanh toán thành công")
                expect(page.locator(".transfer-qr, #mod-dialog, .payment-redirect-notice, .dns-install")).to_have_count(0)
                expect(receipt.get_by_text("Xem số dư ví")).to_have_attribute("href", "https://www.huuanh.shop/tai-khoan/?view=wallet")
                assert receipt.evaluate("e=>e.scrollWidth<=e.clientWidth && document.documentElement.scrollWidth<=innerWidth")
            receipt.get_by_text("Xem số dư ví").click()
            expect(page.locator("#wallet-history")).to_contain_text(refund_reason)
            go("payment.html?plan=" + plan + "#handle=tester")
            expect(dialog.locator(".md-description")).to_contain_text(refund_reason)
            expect(dialog.locator(".md-description")).to_contain_text(price)
            expect(dialog.locator(".md-action")).to_have_text("Xem đơn hàng")
            assert requests.count(("create-locket-order","wallet")) == 1
            assert requests.count(("create-locket-order","begin")) == 1
        activation.clear()
        activation.update(activation="ready", links={"dns_install_url":install})
        print("Wallet and QR refund receipt, wallet, order history, reload and no repeat payment OK")
        gold.update(state="paid",method="wallet",amount=9000,discountAmount=1000,activation="pending",elapsed=40)
        page.goto("https://payment.huuanh.shop/gold-payment.html#" + token)
        progress = page.locator(".gold-progress")
        expect(progress).to_contain_text("Đang nâng cấp Gold")
        expect(progress).to_contain_text("Gold 1 tháng")
        expect(progress.locator(".active")).to_contain_text("Kích hoạt Locket Gold")
        expect(page.locator(".payment-redirect-notice")).to_have_count(0)
        for w in (320,390,1280):
            page.set_viewport_size({"width":w,"height":820})
            assert progress.evaluate("e=>e.scrollWidth<=e.clientWidth && document.documentElement.scrollWidth<=innerWidth")
        gold.update(activation="review",elapsed=125)
        page.reload()
        expect(progress).to_have_class("gold-progress check")
        expect(progress).to_contain_text("Đang đối soát đơn hàng")
        expect(progress).to_contain_text("Trạng thái đơn")
        gold.update(activation="waiting",elapsed=119)
        page.reload()
        expect(progress).to_contain_text("Đã chờ 01:59")
        expect(progress).not_to_contain_text("Đã hoàn")
        gold.update(activation="refunded", elapsed=120)
        expect(progress).to_have_class("gold-progress stopped",timeout=8500)
        expect(progress).to_contain_text("Đã hoàn 9.000",timeout=8500)
        expect(progress).to_contain_text("Trạng thái đơn")
        expect(progress).to_contain_text("Kích hoạt thất bại")
        expect(progress.locator("a")).to_have_attribute("href","https://huuanh.shop/tai-khoan/?view=wallet")
        gold.update(activation="ready")
        page.reload()
        expect(progress).to_have_class("gold-progress end")
        expect(progress).to_contain_text("Đã nâng cấp Gold!")
        gold.pop("activation")
        gold.pop("elapsed")
        page.set_viewport_size({"width":390,"height":844})
        print("Gold Zio progress, refund, receipt and mobile widths OK")
        gold.update({"state": "paid", "method": "wallet","amount":10000,"discountAmount":0})
        page.reload()  # Same receipt URL, now returning a legacy payment without Zio tracking.
        expect(page.locator(".payment-redirect-notice")).to_contain_text("10 giây")
        page.get_by_role("button", name="Ở lại trang này").click()
        expect(page.locator(".payment-redirect-notice")).to_have_count(0)
        go("payment.html?plan=quarter#handle=tester")
        dialog.locator(".md-coupon summary").click()
        dialog.locator(".md-code input").fill("FREE100")
        dialog.locator(".md-apply").click()
        expect(dialog.locator(".md-methods")).to_be_hidden()
        dialog.get_by_text("Xác nhận kích hoạt 0đ").click()
        page.wait_for_url("**/o/*")
        expect(page.locator(".dns-install")).to_have_attribute("href", branded_install)
        expect(page.locator("#dns-url, .dns-copy")).to_have_count(0)
        expect(page.locator(".gold-tag")).to_have_text("Miễn phí")
        assert requests.count(("create-locket-order","wallet")) == 1
        gold.update(amount=0,discountAmount=10000,method="free",promo="FREE100")
        go("")
        page.locator('[aria-controls=original-plan]').click()
        page.locator('[data-gold-plan="gold-1"]').click()
        expect(review).to_be_visible()
        page.fill("#gold-promo-code", "FREE100")
        page.locator("#gold-promo-check").click()
        page.get_by_text("Xác nhận đơn 0đ",exact=True).click()
        page.wait_for_url("**/gold-payment.html#*")
        expect(page.get_by_text("Đã xác nhận đơn 0đ")).to_be_visible()
        expect(page.locator(".transfer-qr, [value=wallet]")).to_have_count(0)
        gold.update(promo=None)
        page.goto("https://payment.huuanh.shop/gold-payment.html?plan=gold-1")
        page.wait_for_url("https://www.huuanh.shop/#pricing")
        expect(page.locator("#gold-upgrade-dialog")).to_be_visible()
        page.get_by_text("Xác nhận đơn 0đ",exact=True).click()
        expect(page.get_by_text("Đã xác nhận đơn 0đ")).to_be_visible()
        print("Provider-confirmed Gold account, linked checkout and Mod checkout OK")
        def check_auth_step(step):
            expect(page.locator('body')).to_have_attribute('data-account-stage',step)
            expect(page.locator('[data-pane="'+step+'"]')).to_be_visible()
            expect(page.locator('.card-head')).to_have_css('background-image','none')
            expect(page.locator('#title')).to_have_css('font-family','Georgia, serif')
            assert page.evaluate("""() => {
              const css = (s) => getComputedStyle(document.querySelector(s))
              return css('body').backgroundImage === 'none' &&
                     css('.card-body').borderRadius === '28px' &&
                     document.documentElement.scrollWidth <= innerWidth
            }"""), step

        for mode in ("signup", "signup_wallet", "password", "recovery", "recovery_mfa"):
            page.close()
            page = open_page()
            needs_profile = mode.startswith("signup")
            google_enabled = mode in ("signup", "recovery")
            go("tai-khoan/" + ("#goldWallet=" + token if mode == "signup_wallet" else ""))
            check_auth_step("email")
            if mode == "signup":
                page.locator("#to-signup a").click()
                page.wait_for_url("**/tai-khoan/?mode=signup")
                check_auth_step("email")
                expect(page.locator("#title")).to_have_text("Đăng ký")
                expect(page.locator("#email-continue")).to_have_css("background-color","rgb(23, 23, 21)")
                expect(page.locator("#to-login a")).to_be_visible()
                page.emulate_media(color_scheme="dark")
                expect(page.locator("#email-continue")).to_have_css("background-color","rgb(246, 246, 244)")
                page.set_viewport_size({"width":320,"height":720})
                check_auth_step("email")
                page.locator("#signup-back").click()
                expect(page.locator("#title")).to_have_text("Chào mừng trở lại")
                page.locator("#to-signup a").click()
                expect(page.locator("#title")).to_have_text("Đăng ký")
            page.fill("[name=email]", user["email"])
            if google_enabled:
                expect(page.locator("#google")).to_be_visible()
            else:
                expect(page.locator("#google")).to_be_hidden()
            page.locator("#email-continue").click()
            check_auth_step("otp")
            if mode.startswith("signup"):
                page.fill("[name=code]", "123456")
                check_auth_step("setup")
                if mode == "signup":
                    page.locator("#signup-back").click()
                    check_auth_step("otp-review")
                    page.locator("#signup-back").click()
                    check_auth_step("email-review")
                    page.locator("#from-email-review").click()
                    page.locator("#from-otp-review").click()
                    check_auth_step("setup")
                page.fill("[data-pane=setup] [name=name]", "Trần An")
                page.fill("#setup-username", "tran_an")
                page.fill("#setup-new-password", "Example-Test-Only")
                page.fill("#setup-confirm-password", "Example-Test-Only")
                page.locator(".setup-submit").click()
                if mode == "signup":
                    check_auth_step("signup-success")
                else:
                    expect(page.locator("#ha-private-dialog")).to_contain_text("Xác nhận trừ")
                assert ("customer-wallet", "gold_pay") not in requests
            else:
                page.locator("#use-password").click()
                check_auth_step("password")
                if mode == "recovery_mfa":
                    user["factors"] = [{"id":"test-totp","factor_type":"totp","status":"verified"}]
                if mode.startswith("recovery"):
                    page.locator("#forgot").click()
                    check_auth_step("otp")
                    page.fill("[name=code]", "123456")
                    check_auth_step("reset")
                    page.fill("[data-pane=reset] [name=password]", "Test-Reset-Only")
                    page.fill("[data-pane=reset] [name=confirm]", "Test-Reset-Only")
                    assert "#reset=" in page.url
                    mfa = page.locator("[name=totp]")
                    if mode == "recovery_mfa":
                        expect(mfa).to_be_visible()
                        mfa.fill("654321")
                        page.locator("[data-pane=reset] button.primary").click()
                        expect(page.locator("#status")).to_contain_text("Mã xác thực chưa đúng")
                        mfa.fill("123456")
                    else:
                        expect(mfa).to_be_hidden()
                    page.locator("[data-pane=reset] button.primary").click()
                else:
                    page.fill("[data-pane=password] [name=password]", "Test-Only")
                    page.locator("[data-pane=password] button.primary").click()
                expect(page.locator("[data-go=profile]")).to_be_visible()
            if mode.startswith("recovery"):
                assert "#reset=" not in page.url and not page.evaluate("sessionStorage.getItem('huuanh-account-reset')")
                user.pop("factors", None)
            print(mode + " OK")
        go("install-guide/")
        expect(page.locator(".lk-guide .lk-facts, .lk-guide .dns-caution, .lk-guide a[href='#dns-steps']")).to_have_count(0)
        go("install-guide/#dns-steps")
        page.wait_for_url("**/install-guide/#dns-steps")
        expect(page.locator("#dns-steps .lk-step")).to_have_count(4)
        gallery = page.locator("#dns-steps + .dns-gallery")
        images = gallery.locator("img")
        expect(images).to_have_count(9)
        gallery.scroll_into_view_if_needed()
        previous = gallery.get_by_role("button", name="Ảnh trước")
        following = gallery.get_by_role("button", name="Ảnh sau")
        expect(previous).to_be_disabled()
        for i in range(9):
            if i:
                following.click()
            expect(gallery.locator("[aria-live]")).to_have_text(f"Ảnh {i + 1} / 9")
            image = images.nth(i)
            image.evaluate("img => img.decode()")
            expect(image).to_have_css("object-fit", "contain")
            assert image.evaluate("img => img.parentElement.href === img.src")
        expect(following).to_be_disabled()
        previous.click()
        expect(gallery.locator("[aria-live]")).to_have_text("Ảnh 8 / 9")
        expect(page.locator(".lk-faq details")).to_have_count(4)
        page.locator(".lk-faq summary").first.click()
        expect(page.locator(".lk-faq details").first.locator("p")).to_be_visible()
        page.locator("[data-theme-switch]").click()
        expect(page.locator("html")).to_have_class("site-index font-inter shop-night")
        go("tuy-chinh/")
        for n, expected in [(2, 8), (3, 33), (4, 12), (1, 3), (0, 56)]:
            page.locator(".cs-tab").nth(n).click()
            expect(page.locator("button.cs-card:visible")).to_have_count(expected)
        page.locator("button.cs-card").nth(2).click()
        expect(page.locator(".cs-preview-name")).to_have_text("Quốc kỳ")
        with page.expect_download() as download:
            page.locator(".cs-dock button:visible,.cs-preview button:visible").first.click()
        assert download.value.suggested_filename == "khung-quoc-ky.webp", download.value.suggested_filename
        print("frames OK")

        assert not errors, errors
    finally:
        if errors:
            print("errors", errors)
        b.close()
