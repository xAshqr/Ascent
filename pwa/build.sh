#!/bin/sh
# Puts the iPhone web app together in _site: the files in pwa/ plus the shared logic from ui/.
# Used by the deploy-pwa workflow; run it yourself to try the app locally:
#   sh pwa/build.sh && npx serve _site     (or: python3 -m http.server -d _site)
set -e
cd "$(dirname "$0")/.."
rm -rf _site && mkdir -p _site
cp -R pwa/. _site/
rm -f _site/build.sh
for f in syllabus subtopics fsrs study-logic practice-bank practice-logic sync-logic sync calendar-share; do cp "ui/$f.js" _site/; done
VERSION="${GITHUB_SHA:-$(git rev-parse --short HEAD 2>/dev/null || date +%s)}"
sed -i.bak "s/__VERSION__/$VERSION/" _site/sw.js && rm -f _site/sw.js.bak
echo "Built _site ($VERSION)"
