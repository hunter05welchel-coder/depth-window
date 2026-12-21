#!/bin/sh
# Rebuilds lib/webeyetrack/gaze-worker.js from vendor/webeyetrack (WebEyeTrack, MIT).
# Needs: npm i @tensorflow/tfjs@4.22.0 ml-matrix@6.12.1 @mediapipe/tasks-vision@1.5.0 esbuild
# in a folder whose node_modules is passed as NODE_PATH (default ../wetbuild).
set -e
cd "$(dirname "$0")/.."
NM="${NODE_PATH:-$(pwd)/../wetbuild/node_modules}"
NODE_PATH="$NM" "$NM/.bin/esbuild" vendor/webeyetrack/gaze-worker.ts \
  --bundle --format=esm --platform=browser --target=es2020 --minify --legal-comments=eof \
  --outfile=lib/webeyetrack/gaze-worker.js
