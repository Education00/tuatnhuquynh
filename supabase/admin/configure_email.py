"""Apply and verify this storefront's OTP templates using the Supabase Management API."""
import getpass
import json
import os
import re
import sys
import unicodedata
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

def brand_updates(settings):
    # Preserve the existing markup, login links and Go template variables.
    old_name = re.compile(r"\bhữu\s+anh\b", re.IGNORECASE)
    changes = {}
    for key, value in settings.items():
        if not isinstance(value, str):
            continue
        if key != "smtp_sender_name" and not key.startswith(("mailer_templates_", "mailer_subjects_")):
            continue
        normalized = unicodedata.normalize("NFC", value)
        if old_name.search(normalized):
            changes[key] = old_name.sub("huuanh.shop", normalized)
    return changes

def update_header(settings):
    old = "https://kvhqzctzfaukormgtbov.supabase.co/storage/v1/object/public/email-brand-assets/ha-account-noel-mail-header.png"
    new = "https://www.huuanh.shop/assets/logos/ha-account-flower.png"
    keys = [f"mailer_templates_{name}_content" for name in ("confirmation", "magic_link", "recovery")]
    changes = {}
    for key in keys:
        body = settings.get(key) or ""
        if body.count(old) + body.count(new) != 1:
            sys.exit(f"Unexpected header in {key}. No changes applied.")
        if old in body:
            changes[key] = body.replace(old, new)
    if changes:
        config(changes)
    verified = config()
    for key in keys:
        if verified.get(key) != settings[key].replace(old, new):
            sys.exit(f"Could not verify {key}.")
    print(f"Updated {len(changes)} headers. Verified confirmation, magic link and recovery email HTML.")

current = config()
if "--header-only" in sys.argv:
    update_header(current)
    sys.exit(0)
changes = brand_updates(current)
print("Email fields with the former name:", len(changes), flush=True)
if "--brand-only" in sys.argv:
    if changes:
        config(changes)
        verified = config()
        if brand_updates(verified) or any(verified.get(k) != v for k, v in changes.items()):
            sys.exit("Email branding could not be verified.")
    print("Verified email branding without changing login settings.")
    sys.exit(0)

for template in ("confirmation", "magic_link", "recovery"):
    key = "mailer_templates_" + template + "_content"
    body = changes.get(key, current.get(key)) or ""
    if not re.search(r"{{\s*\.Token\s*}}", body):
        otp = "<p>Mã xác minh của bạn trên huuanh.shop là <strong>{{ .Token }}</strong>.</p>"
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
