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
test_route = next(r for r in config['redirects'] if r['source'] == '/kiem-thu-mod')
assert test_route['destination'] == 'https://' + host + '/quan-tri/?view=mod-test'
assert test_route['has'] == [{'type':'host', 'value':'www.huuanh.shop'}] and not test_route['permanent']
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
trials = [{'order_code':'TR-123ABC', 'plan':'trial', 'amount':0, 'created_at':'2026-12-13T05:45:00Z',
           'issued':True, 'expires_at':'2099-12-16T05:45:00Z', 'ha_account':'@tester','locket_handle':'trial_real'},
          {'order_code':'TR-XYZ', 'plan':'trial', 'amount':0, 'created_at':now,
           'issued':True, 'expires_at':'2001-12-13T05:45:00Z'},
          {'order_code':'TR-000', 'plan':'trial', 'amount':0, 'created_at':now, 'issued':False}]
mod_orders = [{'plan':'month','amount':10000,'order_code':801,'locket_handle':'locket_test',
               'created_at':now,'wallet_paid_at':now},
              {'plan':'quarter','amount':22500,'order_code':802,'locket_handle':'refund_qr',
               'created_at':now,'paid_at':now,'mod_state':'refunded'},
              {'plan':'year','amount':58500,'order_code':803,'locket_handle':'refund_wallet',
               'created_at':now,'paid_at':now,'wallet_paid_at':now,'mod_state':'refunded'}]
actions, errors = [], []
write = True
empty = False
logins = []
connection = 'missing'
referral_calls = []
ctv = {'members':[], 'prices':{k:{'amount':None,'retail':10000}
                             for k in ['month','quarter','halfYear','year','lifetime']}}
claim = {'id':'21468b88-c1d4-4cae-aef1-0a5fbd729f91','round':2,'username':'inviter','handle':'recipient',
         'created_at':now,'status':'pending','note':None,
         'activations':[{'kind':'trial' if i else 'paid','username':f'friend{i}','handle':f'locket{i}',
                         'created_at':now,'activated_at':now} for i in range(3)]}
first_claim = {**claim,'id':'38334ca3-8efb-4456-a136-67d82b80b569','round':1,'status':'delivered',
               'note':'Đã cấp đợt đầu','created_at':'2026-12-11T05:45:00Z',
               'activations':[{**friend,'username':f'previous{i}','handle':f'previous_locket{i}'}
                              for i,friend in enumerate(claim['activations'])]}

def fixture(route):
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
               'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info,x-supabase-api-version,content-profile',
               'Access-Control-Allow-Methods':'POST,GET,OPTIONS,PATCH'}
    if req.method == 'OPTIONS':
        return route.fulfill(status=204,headers=headers)
    body = req.post_data_json or {}
    key = u.path.split('/')[-1]
    session = {'user':user,'token_type':'bearer','access_token':'local-testing-only',
               'refresh_token':'local-fixture','expires_in':3600,'expires_at':int(time.time())+3600}
    if key == 'otp':
        assert body['create_user'] is False
    assert 'factors' not in u.path
    if key == 'token':
        logins.append(u.query)
    if key == 'logout':
        assert u.query == 'scope=local'
    if key == 'mod-ctv':
        assert write
        if body['action'] == 'admin_mod_account':
            return route.fulfill(json={'balance':0, 'automatic':True},headers=headers)
        assert body['action'] == 'admin_mod_history'
        if body.get('trialHandles'):
            return route.fulfill(json={'handles':{'TR-XYZ':'legacy_handle'}},headers=headers)
        return route.fulfill(json={'rows':[{'username':'@sample','cost':0}]},headers=headers)
    if key == 'manage_ctv':
        assert write and req.headers['authorization'] == 'Bearer local-testing-only'
        op, values = body['p_action'], body['p_data']
        if op == 'list':
            return route.fulfill(json=ctv,headers=headers)
        if op == 'member':
            assert values['user_id']=='3'
            ctv['members']=[dict(values,email='member3@example.invalid',sales=0,total=0)]
        else:
            assert op == 'price' and values == {'plan':'month','amount':7000,'previous':None}
            ctv['prices']['month']['amount']=7000
        return route.fulfill(json={'ok':True},headers=headers)
    if key == 'review_referrals':
        assert write and req.method == 'POST' and u.path == '/rest/v1/rpc/review_referrals'
        assert req.headers['authorization'] == 'Bearer local-testing-only'
        action = body['p_action']
        referral_calls.append(action)
        if action == 'list':
            assert body == {'p_claim':None,'p_action':'list','p_note':None}
        else:
            before, after, note = {
                'approve':('pending','approved',None),
                'deliver':('approved','delivered','Đã cấp 2 tháng'),
                'reject':('approved','rejected','Lượt không hợp lệ')
            }[action]
            assert body == {'p_claim':claim['id'],'p_action':action,'p_note':note}
            if claim['status'] != before:
                return route.fulfill(json={'error':'conflict'},headers=headers)
            claim.update(status=after, note=note)
        # Change row positions after delivery. Both rewards have the same inviter and recipient.
        items = [first_claim,claim] if claim['status'] == 'delivered' else [claim,first_claim]
        return route.fulfill(json={'items':items},headers=headers)
    if key == 'owner-pricing':
        assert write
        actions.append(body['action'])
        row = {'key':'gold:gold-1','group':'Locket Gold gốc','label':'1 tháng','amount':10000,'baseAmount':10000,'updatedAt':None}
        if body['action']=='admin_list_prices':
            return route.fulfill(json={'items':[row,{**row,'key':'mod:trial','amount':0,'label':'Dùng thử 3 ngày','group':'Locket Mod','available':False}], 'writeEnabled':True},headers=headers)
        assert body == {'action':'admin_set_price','key':'gold:gold-1','amount':12500,'expectedUpdatedAt':None}
        return route.fulfill(json={'item':{**row,'amount':12500,'updatedAt':now}},headers=headers)
    if key == 'owner-admin':
        assert set(req.headers) & {'x-supabase-api-version'} == set()
        action = body['action']
        actions.append(action)
        if action == 'admin_dns_orders':
            assert write and body.get('userId','0') == '0'
            rows = [{'id':'one','user_id':'0','order_code':123,'title':'Spotify Premium · 1 tháng',
                     'amount':0,'paid_at':now,'state':'ready'},
                    {'id':'two','user_id':'0','order_code':456,'title':'Spotify Premium · 3 tháng',
                     'amount':50000,'paid_at':now,'state':'queued'}]
            return route.fulfill(json={'orders':[r for r in rows if not body.get('code') or r['order_code']==body['code']]},headers=headers)
        if action == 'admin_dns_links':
            assert write and body == {'action':action,'id':'one','userId':'0'}
            return route.fulfill(json={'safari':'https://dns.ziokatzhub.online/install-test',
                'doh':'https://dns.ziokatzhub.online/dns-test'},headers=headers)
        if action == 'admin_mod_preflight':
            assert write and body == {'action': action}
            return route.fulfill(json={'connection':connection, 'paymentConfigured': True,
               'proposed':{'month':10000,'quarter':25000,'halfYear':45000,'year':65000,'lifetime':99000}},
               headers=headers)
        if action == 'admin_mod_connection':
            assert write and body == {'action': action}
            return route.fulfill(json={'connection':connection, 'private':'DO_NOT_RENDER'}, headers=headers)
        if action == 'admin_set_discount':
            assert write and body == {'action':action,'plan':'year','percent':20,'enabled':True}
            return route.fulfill(json=body, headers=headers)
        assert action in ('admin_snapshot','admin_users','admin_pricing'), action
        if action == 'admin_users':
            directory = [{'email':f'member{i}@example.invalid', 'username':f'member{i}',
                          'display_name':f'Tài khoản {i}', 'email_confirmed':i != 1, 'created_at':now,
                          'user_id':str(i), 'balance':10000, 'wallet_frozen':i == 2} for i in range(21)]
            matches = [u for u in directory if body['query'] in ('', '@'+u['username'])]
            start = body['page'] * 20
            return route.fulfill(json={'total': len(matches), 'users':matches[start:start+20]}, headers=headers)
        data = {'admin_snapshot':{'userCount':21,'orders':[] if empty else orders,
                                  'trials':[] if empty else trials,'modOrders':[] if empty else mod_orders,'topups':[], 'audit':[],
                                  'capabilities':{'write':write}},
                'admin_pricing':{'coupons':[], 'rules':[], 'enabled':False}}[action]
    else:
        data = {'token':session, 'user':user, 'logout':{}, 'otp':{}, 'verify':session,
                'challenge':{'id':'test','expires_at':int(time.time())+120}}[key]
    route.fulfill(json=data,headers=headers)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    context = browser.new_context(viewport={'width':1360,'height':920}, service_workers='block')
    context.set_default_timeout(5500)
    context.route('**/*',fixture)
    context.on('weberror',lambda e:errors.append(str(e.error)))
    page = context.new_page()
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
    page.goto(test_route['destination'])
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
    expect(page.locator('.ha-admin-notice')).to_contain_text('Có quyền cập nhật')
    assert actions == ['admin_snapshot']
    assert page.evaluate("!!localStorage.getItem('huuanh-admin') && !localStorage.getItem('huuanh-shop-session')")
    assert not page.locator('body').get_by_text('Xác minh 2 bước').count()
    expect(page.locator('.ha-mod-test')).to_be_visible()
    card = page.locator('.ha-mod-connection')
    expect(card).to_be_visible()
    expect(card.locator('input')).to_have_count(0)
    expect(card.locator('a')).to_have_attribute('href','https://supabase.com/dashboard/project/kvhqzctzfaukormgtbov/functions/secrets')
    assert actions == ['admin_snapshot']
    for width, connection, label in [(1360,'missing','Chưa có khóa'), (320,'rejected','từ chối'),
                                     (390,'responded','API đã phản hồi'), (390,'unavailable','Chưa kết nối')]:
        page.set_viewport_size({'width':width,'height':844})
        click('Kiểm tra kết nối')
        expect(card.get_by_role('status')).to_contain_text(label)
        expect(card).not_to_contain_text('DO_NOT_RENDER')
        fits()
    assert actions[1:] == ['admin_mod_connection'] * 4
    assert 'admin_mod_preflight' not in actions
    click('Xem số dư CTV')
    expect(page.get_by_text('Đã bật tự động')).to_be_visible()
    click('Lịch sử CTV')
    expect(page.get_by_text('@sample')).to_be_visible()
    test_box = page.locator('.ha-mod-test')
    for width, connection in [(320, 'responded'), (390, 'rejected'), (1360, 'responded')]:
        page.set_viewport_size({'width':width,'height':844})
        click('Kiểm tra 5 gói Mod')
        expect(test_box.get_by_role('status')).to_contain_text('từ chối' if connection=='rejected' else 'API đã phản hồi')
        expect(test_box.locator('tbody tr')).to_have_count(5)
        expect(test_box.locator('tbody td:nth-child(2)')).to_have_text(['10.000 ₫','25.000 ₫','45.000 ₫','65.000 ₫','99.000 ₫'])
        expect(test_box.locator('tbody td:nth-child(3)')).to_have_text(['10.000 ₫','25.000 ₫','45.000 ₫','65.000 ₫','99.000 ₫'])
        expect(test_box.locator('a, input, form')).to_have_count(0)
        expect(test_box).to_contain_text('Không chuyển tiền')
        fits()
    assert actions.count('admin_mod_preflight') == 3
    print('PASS owner-only preflight, all 5 quotes, live checkout prices, no order creation')
    page.set_viewport_size({'width':1360,'height':920})
    admin_url = page.url
    login_count = len(logins)
    page.reload()
    expect(page.locator('.ha-admin')).to_be_visible()
    page.close()
    page = context.new_page()
    page.goto(admin_url)
    expect(page.locator('.ha-admin')).to_be_visible()
    assert len(logins) == login_count and actions.count('admin_snapshot') == 3 and actions.count('admin_mod_connection') == 4
    page.evaluate('''() => {
      const key='huuanh-admin', session=JSON.parse(localStorage.getItem(key))
      session.expires_at=1
      localStorage.setItem(key,JSON.stringify(session))
    }''')
    page.reload()
    expect(page.locator('.ha-admin')).to_be_visible()
    assert 'grant_type=refresh_token' in logins
    write = False
    page.reload()
    expect(page.locator('.ha-admin-notice')).to_contain_text('Chỉ xem')
    fits()
    click('Tổng quan')
    expect(page.locator('.ha-admin-metric').nth(1)).to_contain_text('7')
    expect(page.locator('.ha-order-table tbody tr').first).to_contain_text('TR-123ABC')
    for w in [1360,390,320]:
        page.set_viewport_size({'width':w,'height':844})
        fits()
        click('Đơn hàng')
        expect(page.get_by_role('button',name='DNS',exact=True)).to_have_count(0)
        expect(page.locator('tbody tr')).to_have_count(17)
        expect(page.locator('tbody tr').first).to_contain_text('Mod dùng thử 3 ngày')
        expect(page.get_by_text('Đã hoàn vào ví',exact=True)).to_have_count(2)
        fits()
        click('Đã hoàn')
        expect(page.locator('tbody tr')).to_have_count(2)
        for handle, method, amount in [('refund_qr','QR','22.500 ₫'),('refund_wallet','ví','58.500 ₫')]:
            row = page.locator('tbody tr').filter(has_text='@'+handle)
            expect(row).to_contain_text('Đã hoàn vào ví')
            expect(row).to_contain_text('Thanh toán bằng '+method)
            expect(row).to_contain_text('Lý do hoàn tiền: Kích hoạt thất bại')
            expect(row).to_contain_text(amount)
        fits()
        click('Dùng thử')
        expect(page.locator('tbody tr')).to_have_count(3)
        expect(page.locator('tbody tr').first).to_contain_text('Còn hạn')
        expect(page.locator('tbody tr').first).to_contain_text('0 ₫')
        expect(page.locator('tbody tr').nth(1)).to_contain_text('Đã hết hạn')
        expect(page.locator('tbody tr').last).to_contain_text('Chưa xác nhận')
        page.fill('[type=search]', '@trial_REAL')
        expect(page.locator('tbody tr')).to_have_count(1)
        expect(page.locator('td[data-label="Username Locket"]')).to_have_text('@trial_real')
        page.fill('[type=search]', 'tr-123')
        expect(page.locator('tbody tr')).to_have_count(1)
        page.fill('[type=search]', 'TeSTer')
        expect(page.locator('tbody tr')).to_have_count(1)
        expect(page.locator('tbody tr')).to_contain_text('TR-123ABC')
        fits()
        click('Chưa ghi nhận')
        expect(page.locator('tbody tr')).to_have_count(4)
        expect(page.locator('tbody')).not_to_contain_text('@refund_')
        click('Đã trả')
        expect(page.locator('tbody tr')).to_have_count(8)
        expect(page.locator('tbody')).not_to_contain_text('@refund_')
        expect(page.locator('tbody')).to_contain_text('Mod 1 tháng')
        page.fill('[type=search]','@locket_test')
        expect(page.locator('td[data-label="Username Locket"]')).to_have_text('@locket_test')
        page.fill('[type=search]','99999')
        expect(page.locator('.ha-admin-empty')).to_be_visible()
        fits()
        click('Ví số dư')
        expect(page.locator('.ha-admin-empty')).to_contain_text('Chưa có lượt')
        click('Người dùng')
        expect(page.locator('.ha-admin-user')).to_have_count(20)
        expect(page.locator('.ha-admin-user').first).to_contain_text('member0@example.invalid')
        expect(page.locator('.ha-admin-user').nth(1)).to_contain_text('Chưa xác minh email')
        expect(page.locator('.ha-admin-user').nth(2)).to_contain_text('Ví đang tạm khóa')
        fits()
        click('Trang sau')
        expect(page.locator('.ha-admin-user')).to_have_count(1)
        expect(page.locator('.ha-admin-user')).to_contain_text('member20@example.invalid')
        click('Trang trước')
        expect(page.locator('.ha-admin-user')).to_have_count(20)
        page.fill('[type=search]','@unknown')
        click('Tìm tài khoản')
        expect(page.get_by_text('Không tìm thấy tài khoản')).to_be_visible()
        click('Xem tất cả')
        expect(page.locator('.ha-admin-user')).to_have_count(20)
        page.fill('[type=search]','@member0')
        click('Tìm tài khoản')
        click('Chọn tài khoản')
        expect(page.get_by_text('Kiểm tra và xác nhận')).to_be_disabled()
        fits()
        click('Ưu đãi')
        expect(page.get_by_role('button',name='Giới thiệu',exact=True)).to_have_count(0)
        expect(page.locator('.ha-admin-rule')).to_have_count(10)
        expect(page.get_by_text('Lưu giảm giá').last).to_be_disabled()
        click('Mã ưu đãi')
        expect(page.get_by_text('Tạo mã',exact=True)).to_be_disabled()
        expect(page.locator('.ha-admin-coupon-form option[value^="zio"]')).to_have_count(14)
        expect(page.locator('.ha-admin-coupon-form option[value="mod"]')).to_have_text('Tất cả gói Mod trả phí')
        expect(page.locator('.ha-admin-coupon-form option[value="year"]')).to_have_text('Mod 1 năm')
        fits()
        click('Bảo mật')
        expect(page.locator('.ha-mod-connection, .ha-mod-test')).to_have_count(0)
        expect(page.locator('.ha-admin-empty')).to_contain_text('Chưa có thao tác')
        fits()
    write = True
    click('Làm mới')
    expect(page.locator('.ha-admin-notice')).to_contain_text('Có quyền cập nhật')
    click('Đơn hàng')
    expect(page.locator('.ha-order-table')).to_contain_text('@legacy_handle')
    click('DNS')
    expect(page.locator('.ha-dns-order')).to_have_count(2)
    assert 'admin_dns_links' not in actions
    expect(page.get_by_text('Đang chờ cấp DNS')).to_be_visible()
    page.fill('[type=search]','#123')
    click('Tìm đơn')
    expect(page.locator('.ha-dns-order')).to_have_count(1)
    click('Xem link DNS')
    expect(page.get_by_label('Cài DNS bằng Safari')).to_have_value('https://dns.ziokatzhub.online/install-test')
    fits()
    page.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>window.copied=s}})")
    click('Sao chép DoH')
    assert page.evaluate('window.copied') == 'https://dns.ziokatzhub.online/dns-test'
    click('Ẩn link')
    expect(page.locator('.ha-dns-line')).to_have_count(0)
    click('Người dùng')
    click('CTV')
    page.get_by_placeholder('Email hoặc @tên đăng nhập').fill('@member3')
    click('Tìm tài khoản')
    click('Cấp quyền CTV')
    page.locator('dialog').get_by_role('button',name='Cấp quyền CTV').click()
    expect(page.get_by_text('Đang hoạt động',exact=True)).to_be_visible()
    page.get_by_placeholder('Chưa mở bán').first.fill('7000')
    page.get_by_role('button',name='Lưu giá',exact=True).first.click()
    click('Xác nhận')
    expect(page.get_by_text('Đã lưu.',exact=False)).to_be_visible()
    assert ctv['prices']['month']['amount']==7000
    click('Thu hồi quyền')
    page.locator('dialog').get_by_role('button',name='Thu hồi quyền').click()
    expect(page.get_by_text('Chưa có quyền',exact=True)).to_be_visible()
    page.set_viewport_size({'width':320,'height':780})
    fits()
    print('PASS CTV grant, wholesale pricing and revoke')
    click('Tất cả tài khoản')
    page.locator('.ha-admin-user button').first.click()
    click('Xem link DNS')
    expect(page.locator('.ha-dns-line')).to_have_count(2)
    fits()
    page.set_viewport_size({'width':1360,'height':920})
    fits()
    click('Thu gọn')
    expect(page.locator('.ha-dns-line')).to_have_count(0)
    click('Ưu đãi')
    click('Giới thiệu')
    first = page.get_by_role('article',name='Đợt 1 · Locket @recipient',exact=True)
    second = page.get_by_role('article',name='Đợt 2 · Locket @recipient',exact=True)
    def open_second():
        second.get_by_role('button',name='Xem lượt kích hoạt').click()
    expect(first).to_contain_text('Đã cấp')
    expect(second).to_contain_text('Chờ duyệt')
    assert referral_calls == ['list']
    first.get_by_role('button',name='Xem lượt kích hoạt').click()
    previous = page.get_by_role('group',name='Đợt 1 · Locket @recipient',exact=True)
    expect(previous).to_contain_text('Ghi chú đợt 1 đã gửi · Đã cấp đợt đầu')
    expect(previous).to_contain_text('@previous1')
    expect(previous.get_by_role('button')).to_have_count(0)
    first.get_by_role('button',name='Thu gọn').click()
    open_second()
    expect(page.locator('tbody tr')).to_have_count(3)
    expect(page.locator('tbody')).to_contain_text('@friend1')
    expect(page.locator('tbody')).to_contain_text('@locket2')
    expect(page.locator('tbody')).to_contain_text('Dùng thử')
    expect(page.locator('tbody')).to_contain_text('Trả phí')
    expect(page.get_by_text('Đánh dấu đã cấp',exact=True)).to_have_count(0)
    fits()
    page.set_viewport_size({'width':320,'height':844})
    fits()
    click('Từ chối')
    expect(page.get_by_text('Ghi chú cho khách cần từ 5 đến 200 ký tự.')).to_be_visible()
    click('Duyệt yêu cầu')
    expect(page.locator('dialog[open]')).to_contain_text('Đợt 2 · Locket @recipient')
    expect(page.locator('dialog[open]')).to_contain_text('@inviter')
    click('Hủy')
    assert referral_calls == ['list']
    click('Duyệt yêu cầu')
    click('Xác nhận')
    expect(second).to_contain_text('Đã duyệt · Chờ cấp')
    expect(first).to_contain_text('Đã cấp')
    assert referral_calls == ['list','approve']
    open_second()
    expect(page.get_by_text('Duyệt yêu cầu',exact=True)).to_have_count(0)
    note = page.get_by_label('Ghi chú cho khách đợt 2 ·')
    note.fill('   ok   ')
    click('Đánh dấu đã cấp')
    expect(page.get_by_text('Ghi chú cho khách cần từ 5 đến 200 ký tự.')).to_be_visible()
    note.fill('  Đã cấp 2 tháng  ')
    click('Đánh dấu đã cấp')
    expect(page.locator('dialog[open]')).to_contain_text('Đợt 2 · Locket @recipient')
    expect(page.locator('dialog[open]')).to_contain_text('Ghi chú cho khách · Đã cấp 2 tháng')
    expect(page.locator('dialog[open]')).to_contain_text('không tự cấp')
    click('Xác nhận')
    expect(second).to_contain_text('Đã cấp')
    expect(page.get_by_text('Đợt 2 · Locket @recipient · Đã xác nhận',exact=False)).to_be_visible()
    assert referral_calls == ['list','approve','deliver']
    open_second()
    first.get_by_role('button',name='Xem lượt kích hoạt').click()
    expect(previous).to_contain_text('Ghi chú đợt 1 đã gửi · Đã cấp đợt đầu')
    expect(page.get_by_role('group',name='Đợt 2 · Locket @recipient')).to_contain_text('Ghi chú đợt 2 đã gửi · Đã cấp 2 tháng')
    expect(page.locator('.ha-admin-user-detail button')).to_have_count(0)
    claim.update(status='pending',note=None)
    lost = claim['activations'].pop()
    click('Làm mới')
    expect(page.get_by_text('Chờ duyệt',exact=True)).to_be_visible()
    open_second()
    expect(page.get_by_text('Không còn đủ 3 lượt hợp lệ.',exact=False)).to_be_visible()
    expect(page.get_by_text('Duyệt yêu cầu',exact=True)).to_have_count(0)
    claim['activations'].append(lost)
    click('Làm mới')
    expect(page.get_by_text('Không còn đủ 3 lượt hợp lệ.',exact=False)).to_have_count(0)
    open_second()
    # The same claim was just approved in another tab.
    claim.update(status='approved')
    click('Duyệt yêu cầu')
    click('Xác nhận')
    expect(page.get_by_text('Yêu cầu đã thay đổi.',exact=False)).to_be_visible()
    expect(page.locator('.ha-admin-user-detail button')).to_have_count(0)
    click('Làm mới')
    expect(page.get_by_text('Đã duyệt · Chờ cấp',exact=True)).to_be_visible()
    open_second()
    note.fill('Lượt không hợp lệ')
    click('Từ chối')
    expect(page.locator('dialog[open]')).to_contain_text('Đợt 2 · Locket @recipient')
    click('Xác nhận')
    expect(second).to_contain_text('Đã từ chối')
    expect(first).to_contain_text('Đã cấp')
    assert referral_calls[-2:] == ['list','reject']
    page.set_viewport_size({'width':1360,'height':920})
    click('Giảm theo gói')
    discount = page.locator('.ha-admin-rule input[type=number]').first
    discount.fill('100')
    assert discount.evaluate("e=>e.checkValidity()")
    page.locator('.ha-admin-rule input[type=checkbox]').first.check()
    page.get_by_text('Lưu giảm giá').first.click()
    expect(page.get_by_text('miễn phí cho mọi khách',exact=False)).to_be_visible()
    click('Hủy')
    rule = page.locator('.ha-admin-rule').filter(has_text='Mod 1 năm')
    rule.locator('input[type=number]').fill('20')
    rule.locator('input[type=checkbox]').check()
    rule.locator('button').click()
    page.locator('dialog').get_by_role('button',name='Lưu giảm giá').click()
    expect(rule).to_contain_text('Đã lưu bản nháp')
    click('Giá bán')
    editor=page.locator('.ha-admin-rule').filter(has_text='Giá gốc hiện tại').first
    expect(editor).to_contain_text('10.000')
    expect(page.locator('.ha-admin-rule').filter(has_text='Dùng thử 3 ngày').locator('input')).to_be_disabled()
    editor.locator('input').fill('12500')
    editor.get_by_role('button',name='Lưu giá').click()
    expect(page.locator('dialog[open]')).to_contain_text('12.500')
    click('Hủy')
    assert 'admin_set_price' not in actions
    editor.get_by_role('button',name='Lưu giá').click()
    page.locator('dialog[open]').get_by_role('button',name='Lưu giá').click()
    expect(editor.get_by_role('status')).to_contain_text('12.500')
    assert actions.count('admin_set_price')==1
    click('Ưu đãi')
    click('Mã ưu đãi')
    pct = page.locator('.ha-admin-coupon-form input[type=number]').first
    pct.fill('101')
    assert not pct.evaluate("e=>e.checkValidity()")
    pct.fill('100')
    assert pct.evaluate("e=>e.checkValidity()")
    empty = True
    click('Tổng quan')
    expect(page.locator('.ha-admin-metric').last).to_contain_text('21')
    page.locator('.ha-admin-metric').last.click()
    expect(page.locator('.ha-admin-user')).to_have_count(20)
    page.locator('.ha-admin-user button').first.click()
    click('Thu gọn')
    expect(page.locator('.ha-admin-user-detail')).to_have_count(0)
    click('Tổng quan')
    click('Làm mới')
    expect(page.locator('.ha-admin-pane')).to_contain_text('Chưa có đơn Gold để thống kê')
    other = context.new_page()
    other.goto(admin_url)
    expect(other.locator('.ha-admin')).to_be_visible()
    click('Đăng xuất')
    expect(page.locator('#login form')).to_be_visible()
    expect(other.locator('.ha-admin')).to_have_count(0)
    other.close()
    page.reload()
    expect(page.locator('#login form')).to_be_visible()
    assert page.evaluate("!localStorage.getItem('huuanh-admin')")
    page.fill('[name=email]',user['email'])
    click('Nhận mã qua email')
    page.fill('[name=otp]','123456')
    click('Xác nhận mã')
    expect(page.locator('.ha-admin')).to_be_visible()
    user['app_metadata'] = {'role':'admin'}
    count = len(actions)
    page.reload()
    expect(page.locator('#message')).to_contain_text('Không thể mở')
    expect(page.locator('.ha-admin')).to_have_count(0)
    assert count == len(actions)
    assert not errors, errors
    print('PASS admin login, roles, reload, reopen, refresh, no MFA prompt, no-op, desktop/mobile, referral review, empty data, OTP and logout')
    browser.close()
