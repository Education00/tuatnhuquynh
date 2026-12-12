"""Offline end-to-end checks. Run from the repo root. All network is intercepted."""
import json
import mimetypes
import shutil
import time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

host = 'adminhuuanh.huuanh.shop'
config = json.loads(Path('vercel.json').read_text())
root = next(r for r in config['redirects'] if r['has'] == [{'type':'host', 'value':host}])
assert root['source'] == '/' and root['destination'] == '/quan-tri/'
csp = next(h['value'] for block in config['headers'] if block['source'] == '/(.*)' and block['has'] == root['has']
           for h in block['headers'] if h['key'] == 'Content-Security-Policy')
now = '2026-12-12T05:45:00Z'
user = {'email': 'owner@example.invalid', 'email_confirmed_at': now, 'id':'fixture',
        'app_metadata':{}, 'factors':[{'factor_type':'totp','status':'verified','id':'mock'}]}
orders = [{'plan':'gold-'+str(x), 'amount':x*10000, 'order_code':12345+i,
           'created_at':now, 'paid_at':now if i%3 else None}
          for i,x in enumerate([3,1,1,6,12,1,3,1,1,6,1])]
actions, errors = [], []
write = empty = False

def fixture(route):
    global write
    req = route.request
    u = urlsplit(req.url)
    if u.netloc in (host, 'www.huuanh.shop'):
        path = Path(u.path.lstrip('/'))
        if path.is_dir():
            path /= 'index.html'
        assert path.resolve().is_relative_to(Path.cwd()) and path.is_file(), path
        return route.fulfill(path=path, content_type=mimetypes.guess_type(path)[0],
                             headers={'Content-Security-Policy':csp})
    assert u.netloc == 'kvhqzctzfaukormgtbov.supabase.co' and 'fixture' not in u.query
    headers = {'Access-Control-Allow-Origin':'https://'+host,
               'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info,x-supabase-api-version',
               'Access-Control-Allow-Methods':'POST,GET,OPTIONS,PATCH'}
    if req.method == 'OPTIONS':
        return route.fulfill(status=204,headers=headers)
    body = req.post_data_json or {}
    key = u.path.split('/')[-1]
    session = {'user':user,'token_type':'bearer','access_token':'local-testing-only',
               'refresh_token':'local-fixture','expires_in':3600,'expires_at':int(time.time())+3600}
    if key == 'otp':
        assert body['create_user'] is False
    if key == 'verify' and 'factors' in u.path:
        write = True
    if key == 'owner-admin':
        assert set(req.headers) & {'x-supabase-api-version'} == set()
        action = body['action']
        actions.append(action)
        assert action in ('admin_snapshot','admin_users','admin_pricing'), action
        data = {'admin_snapshot':{'orders':[] if empty else orders,'topups':[], 'audit':[],
                                  'capabilities':{'write':write}},
                'admin_users':{'users':[{'email':'member@example.invalid','email_confirmed':True,
                                         'user_id':'member','balance':10000, 'wallet_frozen':False}]},
                'admin_pricing':{'coupons':[], 'rules':[], 'enabled':False}}[action]
    else:
        data = {'token':session, 'user':user, 'logout':{}, 'otp':{}, 'verify':session,
                'challenge':{'id':'test','expires_at':int(time.time())+120}}[key]
    route.fulfill(json=data,headers=headers)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page(viewport={'width':1360,'height':920}, service_workers='block')
    page.set_default_timeout(4500)
    page.route('**/*',fixture)
    page.on('pageerror',lambda err:errors.append(str(err)))
    def click(label):
        page.get_by_role('button',name=label,exact=True).click()
    def signin():
        page.fill('[name=email]',user['email'])
        page.fill('[name=password]','offline-fixture')
        click('Đăng nhập')
    def fits():
        assert page.locator('.ha-admin').evaluate('e => e.scrollWidth <= e.clientWidth')
    page.goto('https://www.huuanh.shop/quan-tri/')
    expect(page.locator('#login form')).to_be_hidden()
    page.goto('https://'+host+root['destination'])
    expect(page.locator('#login form')).to_be_visible()
    assert not actions
    for claims in [{},{'role':'admin'},{'owner_console':True}]:
        user['app_metadata'] = claims
        signin()
        expect(page.locator('#message')).to_contain_text('Không thể mở')
        expect(page.locator('.ha-admin')).to_have_count(0)
        assert not actions
    user['app_metadata'] = {'role':'admin','owner_console':True}
    signin()
    expect(page.locator('.ha-admin-notice')).to_contain_text('Chỉ xem')
    assert actions == ['admin_snapshot']
    assert page.evaluate("!localStorage.length && !sessionStorage.length")
    fits()
    for w in [390,320]:
        page.set_viewport_size({'width':w,'height':844})
        fits()
        click('Đơn hàng')
        click('Đã trả')
        expect(page.locator('tbody tr')).to_have_count(7)
        page.fill('[type=search]','99999')
        expect(page.locator('.ha-admin-empty')).to_be_visible()
        fits()
        click('Ví số dư')
        expect(page.locator('.ha-admin-empty')).to_contain_text('Chưa có lượt')
        click('Người dùng')
        page.fill('[type=search]','@member')
        click('Tìm tài khoản')
        click('Chọn tài khoản')
        expect(page.get_by_text('Kiểm tra và xác nhận')).to_be_disabled()
        fits()
        click('Ưu đãi')
        expect(page.get_by_text('Lưu giảm giá').first).to_be_disabled()
        click('Mã ưu đãi')
        expect(page.get_by_text('Tạo mã',exact=True)).to_be_disabled()
        fits()
        click('Bảo mật')
        expect(page.locator('.ha-admin-empty')).to_contain_text('Chưa có thao tác')
        fits()
    click('Xác minh 2 bước')
    click('Bắt đầu xác minh')
    page.fill('[aria-label="Mã xác thực 6 số"]','123456')
    click('Xác minh')
    expect(page.locator('.ha-admin-notice')).to_contain_text('Đã xác minh')
    click('Ưu đãi')
    page.get_by_text('Lưu giảm giá').first.click()
    click('Hủy')
    empty = True
    click('Tổng quan')
    click('Làm mới')
    expect(page.locator('.ha-admin-pane')).to_contain_text('Chưa có đơn Gold để thống kê')
    click('Đăng xuất')
    expect(page.locator('#login form')).to_be_visible()
    page.fill('[name=email]',user['email'])
    click('Nhận mã qua email')
    page.fill('[name=otp]','123456')
    click('Xác nhận mã')
    expect(page.locator('.ha-admin')).to_be_visible()
    assert not errors, errors
    print('PASS admin login, roles, MFA, no-op, desktop/mobile, empty data, OTP and logout')
    browser.close()
