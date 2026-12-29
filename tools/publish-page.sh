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
tree=$(git write-tree); rm -f "$GIT_INDEX_FILE"
git fetch -q origin gh-pages 2>/dev/null && parent="-p $(git rev-parse FETCH_HEAD)" || parent=""
commit=$(git commit-tree "$tree" $parent -m "Page from $(git rev-parse --short HEAD)")
git push -q origin "$commit:refs/heads/gh-pages"
echo "Published $commit"
