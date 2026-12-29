#!/bin/sh
# Puts the committed page (wwwroot) on the gh-pages branch, which GitHub Pages serves at socialstrats.com.
# The price server on Render is separate: start its deploy in the Render dashboard.
set -e
cd "$(dirname "$0")/.."
export GIT_INDEX_FILE="$(git rev-parse --absolute-git-dir)/page-index"
rm -f "$GIT_INDEX_FILE"
git read-tree HEAD:SocialStrats/SocialStrats/wwwroot
git update-index --add --cacheinfo "100644,$(printf 'socialstrats.com\n' | git hash-object -w --stdin),CNAME"
git update-index --add --cacheinfo "100644,$(git hash-object -w --stdin </dev/null),.nojekyll"
# Browsers keep files for hours. A version in their address makes a new page always load its own styles and code.
v=$(git rev-parse --short HEAD); home=SocialStrats/SocialStrats/wwwroot
for page in index.html privacy.html; do
  blob=$(git show "HEAD:$home/$page" | sed -E "s/(app|i18n|mapstyle|account)\.(css|js)\"/\1.\2?$v\"/g" | git hash-object -w --stdin)
  git update-index --add --cacheinfo "100644,$blob,$page"
done
tree=$(git write-tree); rm -f "$GIT_INDEX_FILE"
git fetch -q origin gh-pages 2>/dev/null && parent="-p $(git rev-parse FETCH_HEAD)" || parent=""
commit=$(git commit-tree "$tree" $parent -m "Page from $(git rev-parse --short HEAD)")
git push -q origin "$commit:refs/heads/gh-pages"
echo "Published $commit"
