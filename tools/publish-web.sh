#!/bin/sh
# Publishes the committed page (wwwroot) and the accounts (web) on socialstrats.com. Needs wrangler signed in to Cloudflare.
# WRANGLER may point to a wrangler.js already on this computer.
set -e
cd "$(dirname "$0")/.."
git diff --quiet HEAD -- SocialStrats/SocialStrats/wwwroot web || { echo "Commit the changes first. Nothing published."; exit 1; }
v=${MARK:-$(git rev-parse --short HEAD)}
rm -rf page && mkdir page
git archive HEAD:SocialStrats/SocialStrats/wwwroot | tar -x -C page
cp tools/_headers page/_headers
# Browsers keep files for a year. A version in their address makes a new page load its own styles and code.
find page -name '*.html' -exec sed -i -E "s/(app|i18n|mapstyle|account)\.(css|js)\"/\1.\2?$v\"/g" {} +
cd web
if [ -n "$WRANGLER" ]; then node "$WRANGLER" deploy; else npx --yes wrangler@4 deploy; fi
cd ..
sleep 5
# Cloudflare once kept an old file under a new address. If one differs, run this again with MARK=<another 7 to 12 hex letters>.
for f in app.js app.css i18n.js account.js mapstyle.js; do curl -s "https://socialstrats.com/$f?$v" | cmp -s - "page/$f" && echo "same $f" || { echo "OLD FILE LIVE: $f"; bad=1; }; done
exit ${bad:-0}
