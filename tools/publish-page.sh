#!/bin/sh
# Puts the committed page (wwwroot) on the gh-pages branch, which is the backup on GitHub Pages, and packs page.zip
# for Cloudflare, which serves socialstrats.com. Upload page.zip there: Workers & Pages, socialstrats, New deployment.
# The price server on Render is separate: start its deploy in the Render dashboard.
set -e
cd "$(dirname "$0")/.."
python tools/pages.py --home
git diff --quiet HEAD -- SocialStrats/SocialStrats/wwwroot/mapa-letov SocialStrats/SocialStrats/wwwroot/flugkarte || { echo "index.html or its texts changed: commit mapa-letov and flugkarte too. Nothing published."; exit 1; }
export GIT_INDEX_FILE="$(git rev-parse --absolute-git-dir)/page-index"
rm -f "$GIT_INDEX_FILE"
git read-tree HEAD:SocialStrats/SocialStrats/wwwroot
if git show HEAD:SocialStrats/SocialStrats/wwwroot/terms.html 2>/dev/null | grep -q "\[[A-Z]"; then echo "terms.html still has blanks in [brackets]. Nothing published."; exit 1; fi
git update-index --add --cacheinfo "100644,$(printf 'socialstrats.com\n' | git hash-object -w --stdin),CNAME"
git update-index --add --cacheinfo "100644,$(git hash-object -w --stdin </dev/null),.nojekyll"
git update-index --add --cacheinfo "100644,$(git hash-object -w tools/_headers),_headers"   # read by Cloudflare only
# Browsers keep files for hours. A version in their address makes a new page always load its own styles and code.
v=$(git rev-parse --short HEAD); home=SocialStrats/SocialStrats/wwwroot
for page in index.html privacy.html terms.html $(git ls-tree -r --name-only HEAD:$home | grep '/index.html$'); do
  git cat-file -e "HEAD:$home/$page" 2>/dev/null || continue   # terms.html comes once the seller is filled in
  blob=$(git show "HEAD:$home/$page" | sed -E "s/(app|i18n|mapstyle|account)\.(css|js)\"/\1.\2?$v\"/g" | git hash-object -w --stdin)
  git update-index --add --cacheinfo "100644,$blob,$page"
done
tree=$(git write-tree); rm -f "$GIT_INDEX_FILE"
git fetch -q origin gh-pages 2>/dev/null && parent="-p $(git rev-parse FETCH_HEAD)" || parent=""
commit=$(git commit-tree "$tree" $parent -m "Page from $(git rev-parse --short HEAD)")
git push -q origin "$commit:refs/heads/gh-pages"
git archive --format=zip -o page.zip "$commit" -- . ':(exclude)CNAME' ':(exclude).nojekyll'
echo "Backup published as $commit. Now upload page.zip to Cloudflare."
