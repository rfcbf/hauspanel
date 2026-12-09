#!/usr/bin/env bash
# One file instead of 87.
#
# The panel is written as 85 small modules, which is how it stays readable. The browser pays for
# that: it fetches hauspanel.js, finds an import, fetches that file, finds the next, and so on -
# 87 round trips before anything shows. Over a relayed VPN that is seconds.
#
# This builds the same code into one file. The integration serves it when it exists
# (_entry_file in __init__.py) and the sources when it does not, so a checkout still works
# without a build step. The language files stay separate: they are fetched only when used.
set -euo pipefail
cd "$(dirname "$0")/.."
FE="custom_components/hauspanel/frontend"

npx --yes esbuild@0.24.0 "$FE/hauspanel.js" \
  --bundle \
  --format=esm \
  --target=safari15 \
  --legal-comments=none \
  --outfile="$FE/bundle.js" \
  --log-level=warning

# And packed, in the same breath. Home Assistant serves a ready-made .gz when one lies next to
# the file (its own frontend ships that way), and nobody pays for packing it per request. Behind a
# proxy that compresses anyway this changes little; reached directly - over a VPN, say - it is the
# difference between 1.5 MB and a fifth of that.
#
# Both files are always written together here. A bundle.js changed by hand without its .gz would
# have the server hand out yesterday's code to everyone who accepts gzip, and that is a bad hour.
gzip -9 -kf "$FE/bundle.js"

echo "bundle.js: $(du -k "$FE/bundle.js" | cut -f1) KB aus $(ls "$FE"/lib/*.js | wc -l) Modulen"
echo "bundle.js.gz: $(du -k "$FE/bundle.js.gz" | cut -f1) KB"
