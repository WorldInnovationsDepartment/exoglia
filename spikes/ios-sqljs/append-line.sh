#!/bin/sh
# Appends one valid synthetic boxing event (100 min, "now") to a spike vault file.
#   append-line.sh <vault path>          append to the newest Metrics/events/*/mac.jsonl (a modify)
#   append-line.sh <vault path> --new    create a brand new .jsonl file with one event (a create)
set -eu
VAULT="${1:?usage: append-line.sh <vault path> [--new]}"
EV="$VAULT/Metrics/events"
[ -d "$EV" ] || { echo "no $EV" >&2; exit 1; }

A=0123456789ABCDEFGHJKMNPQRSTVWXYZ
MS=$(( $(date +%s) * 1000 + 500 ))
T=""; N=$MS; i=0
while [ $i -lt 10 ]; do
  T="$(printf %s "$A" | cut -c$(( N % 32 + 1 )))$T"; N=$(( N / 32 )); i=$(( i + 1 ))
done
rid() { LC_ALL=C tr -dc "$A" </dev/urandom | head -c 16; }
CAP="$T$(rid)"; EVID="$T$(rid)"
NOW=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
DAY=$(TZ=Europe/Kyiv date +%Y-%m-%d)
MON=$(echo "$DAY" | cut -c1-7)

if [ "${2:-}" = "--new" ]; then
  mkdir -p "$EV/$MON"; F="$EV/$MON/tester-$(date +%H%M%S).jsonl"
else
  F=$(ls -d "$EV"/*/mac.jsonl | sort | tail -n 1)
fi

printf '%s\n%s\n' \
 "{\"kind\":\"capture\",\"id\":\"$CAP\",\"recorded_at\":\"$NOW\",\"src\":\"mac\",\"text\":\"boxing 100 min (spike)\"}" \
 "{\"kind\":\"event\",\"id\":\"$EVID\",\"ts\":\"$NOW\",\"recorded_at\":\"$NOW\",\"tz\":\"Europe/Kyiv\",\"date\":\"$DAY\",\"metric\":\"sport.boxing\",\"value\":100,\"attrs\":{},\"src\":\"mac\",\"capture\":\"$CAP\"}" >> "$F"
echo "$(date +%H:%M:%S) appended to $F"
