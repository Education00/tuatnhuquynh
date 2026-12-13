"""Apply and verify this storefront's OTP templates using the Supabase Management API."""
import getpass
import json
import os
import re
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

url = "https://api.supabase.com/v1/projects/kvhqzctzfaukormgtbov/config/auth"
token = os.getenv("SUPABASE_ACCESS_TOKEN")
if not token and sys.stdin.isatty():
    token = getpass.getpass("Supabase access token: ")
if not token:
    sys.exit("SUPABASE_ACCESS_TOKEN is required.")

def config(patch=None):
    request = Request(url, method="PATCH" if patch else "GET",
                      data=json.dumps(patch).encode() if patch else None,
                      headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        detail = json.loads(error.read()).get("message", "")
        sys.exit(f"Supabase HTTP {error.code}: {str(detail).replace(token, '[redacted]')[:450]}")

current = config()
changes = {}
for template in ("confirmation", "magic_link", "recovery"):
    key = "mailer_templates_" + template + "_content"
    body = current.get(key) or ""
    if not re.search(r"{{\s*\.Token\s*}}", body):
        otp = "<p>Mã xác minh Hữu Anh của bạn là <strong>{{ .Token }}</strong>.</p>"
        changes[key] = re.sub(r"</body>", otp + "</body>", body, count=1, flags=re.I) if "</body>" in body.lower() else body + otp
callbacks = ["https://www.huuanh.shop/tai-khoan/", "https://account.huuanh.shop/tai-khoan/"]
allowed = [x.strip() for x in (current.get("uri_allow_list") or "").split(",") if x.strip()]
if not set(callbacks).issubset(allowed):
    config({"uri_allow_list": ",".join(dict.fromkeys([*allowed, *callbacks]))})
if not set(callbacks).issubset((config().get("uri_allow_list") or "").split(",")):
    sys.exit("Callback verification failed.")
print("Callback verified. Custom SMTP configured:", bool(current.get("smtp_host")))
if changes:
    config(changes)
verified = config()
if any(verified.get(k) != v for k, v in changes.items()):
    sys.exit("Auth settings could not be verified.")
print("Verified all three OTP templates and both account callback URLs.")
print("Custom SMTP configured:", bool(verified.get("smtp_host")))
