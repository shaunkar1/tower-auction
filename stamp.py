#!/usr/bin/env python3
"""Cache-busting: point every page at the current CSS/JS by a hash of their contents.

    python3 stamp.py      # run after editing anything in css/ or js/
"""
import hashlib
import re
from pathlib import Path

ROOT = Path(__file__).parent
digest = hashlib.sha1()
for path in sorted([*ROOT.glob("css/*.css"), *ROOT.glob("js/*.js")]):
    digest.update(path.read_bytes())
v = digest.hexdigest()[:10]
for page in ROOT.glob("*.html"):
    html = page.read_text()
    new = re.sub(r'((?:css|js)/[a-z-]+\.(?:css|js))\?v=[^"]*"', rf'\1?v={v}"', html)
    if new != html:
        page.write_text(new)
        print(f"stamped {page.name} ({v})")
