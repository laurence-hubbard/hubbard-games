#!/usr/bin/env bash
# Run the browser test pages in headless Chromium.
#   Usage: tests/run_browser_tests.sh            (each page logs "TEST PASS/FAIL <name>" then "TEST DONE")
set -u
cd "$(dirname "$0")/.."
PORT=${PORT:-8198}
CH=${CHROME:-$(ls ~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell 2>/dev/null | tail -1)}
if [ -z "$CH" ]; then echo "No headless Chromium found (set CHROME=/path/to/chrome)"; exit 2; fi
[ -f /tmp/chromelibs/ldpath ] && export LD_LIBRARY_PATH=$(cat /tmp/chromelibs/ldpath)

python3 -m http.server --bind 127.0.0.1 "$PORT" >/tmp/fruit-disco-test-server.log 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for _ in $(seq 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.1; done

status=0
for f in tests/*.test.html; do
  n=$(basename "$f" .test.html)
  echo "== $n"
  out=$(timeout 300 "$CH" --no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader --autoplay-policy=no-user-gesture-required \
      --window-size=1280,800 --virtual-time-budget="${BUDGET:-60000}" --enable-logging=stderr --v=0 \
      --dump-dom "http://127.0.0.1:$PORT/tests/$n.test.html" 2>&1 >/dev/null \
    | grep -E 'CONSOLE.*\] "(TEST |Uncaught )' \
    | sed -E 's/^.*CONSOLE[^]]*\] "//; s/", source: [^,]*$//; s/^TEST //')
  echo "$out"
  if echo "$out" | grep -qE '^FAIL|^Uncaught'; then status=1; fi
  if ! echo "$out" | grep -q '^DONE'; then echo "(test page never reported DONE)"; status=1; fi
done
exit $status
