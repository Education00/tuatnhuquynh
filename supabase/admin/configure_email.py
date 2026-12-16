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

def inspect_images(settings):
    """Report static image references without logging templates or signed URL parameters."""
    from urllib.parse import urlsplit
    for key, value in settings.items():
        if not key.startswith("mailer_templates_") or not value:
            continue
        print(key, "tree glyph:", "🎄" in value, "svg:", "<svg" in value, "canvas:", "data:image" in value)
        for link in re.findall(r"""(?:src\s*=\s*|background\s*=\s*|url\(\s*)['"]?([^'"\s)>]+)""", value, re.I):
            url = urlsplit(link)
            if url.scheme != "https" or not url.hostname:
                print("Embedded or relative image")
                continue
            path = url.path if not url.query and re.fullmatch(r"/[\w./%-]{1,160}\.(?:jpg|jpeg|webp|svg|png|gif)", url.path, re.I) else "(path hidden)"
            print(url.hostname, path)

current = config()
if "--inspect-images" in sys.argv:
    inspect_images(current)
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
