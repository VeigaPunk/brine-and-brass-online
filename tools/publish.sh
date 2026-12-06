#!/bin/sh
# Publishes the tree of local `main` to the public repository (remote `public`) as one new
# commit on the local `public` branch. The public repository keeps its own short history, so
# files that were removed from the game never appear there.
# Usage: tools/publish.sh ["commit message"]
set -eu
cd "$(dirname "$0")/.."
tree=$(git rev-parse 'main^{tree}')
parent=$(git rev-parse -q --verify refs/heads/public || true)
if [ -n "$parent" ] && [ "$(git rev-parse "$parent^{tree}")" = "$tree" ]; then
  echo "public already matches main"
else
  commit=$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "${1:-Publish $(git rev-parse --short main)}")
  git update-ref refs/heads/public "$commit"
fi
git push public public:main
