"""Apply and verify this storefront's OTP templates using the Supabase Management API."""
import getpass
import json
import os
import re
import sys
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
    with urlopen(request, timeout=30) as response:
        return json.load(response)

current = config()
changes = {}
for template in ("confirmation", "magic_link", "recovery"):
    key = "mailer_templates_" + template + "_content"
    body = current.get(key) or ""
    if not re.search(r"{{\s*\.Token\s*}}", body):
        otp = "<p>Mã xác minh Hữu Anh của bạn là <strong>{{ .Token }}</strong>.</p>"
        changes[key] = re.sub(r"</body>", otp + "</body>", body, count=1, flags=re.I) if "</body>" in body.lower() else body + otp
callback = "https://www.huuanh.shop/tai-khoan/"
allowed = [x.strip() for x in (current.get("uri_allow_list") or "").split(",") if x.strip()]
if callback not in allowed:
    changes["uri_allow_list"] = ",".join([*allowed, callback])
if changes:
    config(changes)
verified = config()
if any(verified.get(k) != v for k, v in changes.items()):
    sys.exit("Auth settings could not be verified.")
print("Verified all three OTP templates and the storefront callback URL.")
print("Custom SMTP configured:", bool(verified.get("smtp_host")))
