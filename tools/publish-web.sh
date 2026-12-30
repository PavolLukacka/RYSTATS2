#!/bin/sh
# Publishes the committed page (wwwroot) and the accounts (web) on socialstrats.com. Needs wrangler signed in to Cloudflare.
# WRANGLER may point to a wrangler.js already on this computer.
set -e
cd "$(dirname "$0")/.."
git diff --quiet HEAD -- SocialStrats/SocialStrats/wwwroot web || { echo "Commit the changes first. Nothing published."; exit 1; }
mark=$(git rev-parse --short HEAD)
# For a while after a publish some of Cloudflare still has the old files and may keep one under the new address for a year.
# So we wait, compare, and publish the same files under another mark when one is old.
for again in "" a b c; do
  v=$mark$again
  rm -rf page && mkdir page
  git archive HEAD:SocialStrats/SocialStrats/wwwroot | tar -x -C page
  cp tools/_headers page/_headers
  # Browsers keep files for a year. A version in their address makes a new page load its own styles and code.
  find page -name '*.html' -exec sed -i -E "s/(app|i18n|mapstyle|account)\\.(css|js)\"/\\1.\\2?$v\"/g" {} +
  (cd web && if [ -n "$WRANGLER" ]; then node "$WRANGLER" deploy; else npx --yes wrangler@4 deploy; fi)
  for n in 1 2 3 4 5 6 7 8; do sleep 4; curl -s "https://socialstrats.com/?$v$n" | grep -q "app.js?$v\"" && break; done
  bad=0
  for f in app.js app.css i18n.js account.js mapstyle.js; do curl -s "https://socialstrats.com/$f?$v" | cmp -s - "page/$f" && echo "same $f?$v" || { echo "OLD FILE LIVE: $f?$v"; bad=1; }; done
  [ $bad = 0 ] && exit 0
done
exit 1
