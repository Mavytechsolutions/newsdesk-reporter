#!/bin/bash
# Publishes a LIVE UPDATE of the MAVY NEWS app (new screens/fixes) — no Play Store build needed.
# Runs in the "mavy-update" container (Hostinger VPS). Takes a few minutes.
# Result: /out/updates/<runtimeVersion>/<timestamp>/  — served by the API at /api/v1/updates/manifest.
# Phones running a build with the same runtimeVersion pick it up the next time the app is opened.
set -eo pipefail
cd /src/apps/mobile
RT=$(node -p "require('./app.json').expo.runtimeVersion")
STAMP=$(date -u +%Y%m%d%H%M%S)
echo "== installing app packages"
npm install --no-audit --no-fund --loglevel=error --cache /cache/npm
echo "== making the update (runtime $RT, server $API_URL)"
export EXPO_PUBLIC_API_URL="$API_URL" CI=1
rm -rf dist
npx expo export --platform android --output-dir dist
npx expo config --type public --json > dist/expoConfig.json
DEST="/out/updates/$RT/$STAMP"
mkdir -p "/out/updates/$RT"
cp -r dist "$DEST.tmp" && mv "$DEST.tmp" "$DEST"
# keep the newest 5 updates (older ones can be deleted safely)
ls -1d /out/updates/"$RT"/2* | sort | head -n -5 | xargs -r rm -rf
echo "== LIVE UPDATE PUBLISHED: runtime $RT, $STAMP ($(git -C /src log -1 --format=%h' '%s))"
