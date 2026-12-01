#!/usr/bin/env bash
# Warm Cloudflare's edge cache after a deploy. The cache key includes the
# Worker version, so every deploy starts cold, and a cold set takes ~7s
# upstream. Run this once after a deploy, and before a demo.
#
#   bash scripts/warm-cache.sh [base-url]
#
# URLs must match what the app requests exactly (query string order counts).
set -u
BASE="${1:-https://tradevaultfirstedition1.jamesfburt69.workers.dev}"

# Sets people own cards in or list cards from, plus the newest sets.
OWNED="sv6 sv9 sv1 sv3pt5 sv8pt5 sv10 sv3 neo1 base1 base3 swsh12"
NEWEST=$(curl -s "$BASE/api/pokemon/sets" | python -c "import json,sys
d=json.load(sys.stdin).get('data',[])
d.sort(key=lambda s:s.get('releaseDate',''),reverse=True)
print(' '.join(s['id'] for s in d[:12]))" 2>/dev/null)

warm() {
  # Retry because upstream fails about half the time; errors are not cached.
  for _ in 1 2 3 4; do
    code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE$1")
    [ "$code" = "200" ] && { echo "200 $1"; return; }
    sleep 1
  done
  echo "$code $1 (gave up)"
}
export -f warm; export BASE

{
  for s in $OWNED $NEWEST; do
    echo "/api/pokemon/cards?setId=$s&pageSize=250"
    echo "/api/pokemon/sets/$s"
  done
  for q in charizard Charizard pikachu Pikachu eevee mewtwo umbreon; do
    echo "/api/pokemon/search/cards?name=$q&pageSize=12"
  done
} | sort -u | xargs -P 3 -I{} bash -c 'warm "$@"' _ {}
