#!/bin/sh
# Zhod Christmas Bunker - double-click this file to play on a Mac.
# It starts a small local web server in this folder and opens the game in your browser.
cd "$(dirname "$0")" || exit 1
PORT=8000
while nc -z localhost "$PORT" 2>/dev/null; do PORT=$((PORT + 1)); done
echo "Zhod Christmas Bunker: starting the local web server on http://localhost:$PORT/"
echo "Keep this window open while you play. Close it to stop."
if command -v python3 >/dev/null 2>&1; then
  (sleep 1; open "http://localhost:$PORT/") &
  python3 serve.py "$PORT"
elif command -v node >/dev/null 2>&1; then
  (sleep 1; open "http://localhost:$PORT/") &
  node serve.mjs "$PORT"
else
  echo "Python 3 or Node is needed to start the local server (python3 comes with the Xcode command line tools)."
  printf 'Press Return to close. '; read -r _
  exit 1
fi
