#!/usr/bin/env bash
# migrate.sh: history migration of the OpenSpec change unify-exercise-taxonomy (design.md, decision 9).
#
#   bash migrate.sh <vault root> ["<extra flags for writing commands>"]
#   bash migrate.sh ~/knowledge_base                 # real run (commits and pushes after each write)
#   bash migrate.sh /path/to/copy --no-sync          # rehearsal on a copy: commit only
#
# Writes only through exo commands of the vault's own build (Metrics/tools/exo.js), under the clone's
# writer id (git config exo.writer, expected: mac). Reading is done with `exo query --json`.
#
# Safe to re-run. Every step checks the current state first:
#   - registry: a rename is skipped when the new name exists and the old one already resolves to it;
#     `entity set` is skipped when description and facets already match; `merge` and `alias add`
#     are idempotent in the tool (exit 0, nothing written).
#   - events: every event id is checked against its expected values (date, exercise, set order,
#     reps, kg) before anything is written. An event is either still "original" (it is corrected),
#     already "target" (skipped), or anything else: then the script stops before its first write.
#     A weight is never doubled twice, because the doubled value is the "target" state.
# The ids are those of the Wetware import (Metrics/events/2026-11/import-wetware.jsonl), which the
# import writes once and nobody may change; they were looked up with exo query by date, exercise,
# set order, reps and kg, and the same values are asserted here before every change.

set -euo pipefail

VAULT="${1:?usage: migrate.sh <vault root> [\"<extra flags>\"], e.g. --no-sync}"
EXTRA="${2:-}"
EXO_JS="$VAULT/Metrics/tools/exo.js"
TAG="unify-exercise-taxonomy"
M="gym.set"

[ -f "$EXO_JS" ] || { echo "migrate: $EXO_JS not found" >&2; exit 2; }

exo() { bun "$EXO_JS" --vault "$VAULT" "$@"; }
# Writing command, with the extra flags (e.g. --no-sync) appended.
w() {
  # shellcheck disable=SC2086
  exo "$@" $EXTRA
}
say() { printf '\n== %s\n' "$*"; }
die() { printf 'migrate: %s\n' "$*" >&2; exit 1; }

# One-value query: the SQL must return one row with one text column named s.
val() {
  local out re='"s":"([^"]*)"'
  out=$(exo --json query "$1")
  if [[ $out =~ $re ]]; then printf '%s' "${BASH_REMATCH[1]}"; else die "unexpected query result: $out"; fi
}

# ---------------------------------------------------------------------------------------------
say "Preconditions"
exo --version
exo entity --help >/dev/null 2>&1 || die "this exo build has no 'entity' command; release the new build first"
grep -Eq '^facets: \[equipment, muscle, movement\]' "$VAULT/Metrics/gym.set.md" \
  || die "Metrics/gym.set.md does not list facets: [equipment, muscle, movement] (task 7.3 first)"
exo check   # exits 1 on any error, which stops the script

# ---------------------------------------------------------------------------------------------
# Event corrections (design.md, "Event corrections", rows 1 to 9, all decided).
# row|event id|date|set_index|exercise now|reps now|kg now|becomes exercise (DELETE = delete)|reps|kg ('' = no weight)
SPEC='
1|01M83JYJ0J3CJEWDKKW3P94AEW|2026-07-26|1|barbell bench press|15|26|DELETE||
1|01M83JYJ0J3CJEWDKKW3P94AEX|2026-07-26|2|barbell bench press|10|30|DELETE||
1|01M83JYJ0J3CJEWDKKW3P94AEY|2026-07-26|3|barbell bench press|7|34|DELETE||
1|01M83JYJ0J3CJEWDKKW3P94AEZ|2026-07-26|4|barbell bench press|5|34|DELETE||
1|01M83JYJ0J3CJEWDKKW3P94AF0|2026-07-26|5|barbell bench press|5|32|DELETE||
2|01M83JYJ0HTJEHBSA7EB5D13WX|2026-07-14|1|barbell bench press|13|32|dumbbell bench press|13|64
2|01M83JYJ0HTJEHBSA7EB5D13WY|2026-07-14|2|barbell bench press|13|32|dumbbell bench press|13|64
2|01M83JYJ0HTJEHBSA7EB5D13WZ|2026-07-14|3|barbell bench press|7|36|dumbbell bench press|7|72
2|01M83JYJ0HTJEHBSA7EB5D13X0|2026-07-14|4|barbell bench press|6|36|dumbbell bench press|6|72
2|01M83JYJ0HTJEHBSA7EB5D13X1|2026-07-14|5|barbell bench press|6|36|dumbbell bench press|6|72
2|01M83JYJ0HTJEHBSA7EB5D13X2|2026-07-14|6|barbell bench press|3|36|dumbbell bench press|3|72
3|01M83JYJ0NF4NSAQPZGYM1M4Y1|2026-09-12|1|barbell bench press|12|26|dumbbell bench press|12|52
4|01M83JYJ0K0TKC3FCQHH4F2Z3P|2026-08-03|1|dumbbell bench press|15|30|dumbbell bench press|15|60
4|01M83JYJ0K0TKC3FCQHH4F2Z3Q|2026-08-03|2|dumbbell bench press|15|32|dumbbell bench press|15|64
4|01M83JYJ0K0TKC3FCQHH4F2Z3R|2026-08-03|3|dumbbell bench press|15|32|dumbbell bench press|15|64
4|01M83JYJ0K0TKC3FCQHH4F2Z3S|2026-08-03|4|dumbbell bench press|15|32|dumbbell bench press|15|64
4|01M83JYJ0K0TKC3FCQHH4F2Z3T|2026-08-03|5|dumbbell bench press|9|32|dumbbell bench press|9|64
5|01M83JYJ0NF4NSAQPZGYM1M4YB|2026-09-27|1|barbell bench press|12|56|dumbbell bench press|12|56
5|01M83JYJ0NF4NSAQPZGYM1M4YC|2026-09-27|2|barbell bench press|8|60|dumbbell bench press|8|60
5|01M83JYJ0NF4NSAQPZGYM1M4YD|2026-09-27|3|barbell bench press|7|64|dumbbell bench press|7|64
5|01M83JYJ0NF4NSAQPZGYM1M4YE|2026-09-27|4|barbell bench press|6|68|dumbbell bench press|6|68
5|01M83JYJ0NF4NSAQPZGYM1M4YF|2026-09-27|5|barbell bench press|5|68|dumbbell bench press|5|68
6|01M83JYJ0GN1FECYS22X8G7Z4Z|2026-07-10|1|biceps curl|20|14|biceps curl|20|28
6|01M83JYJ0GN1FECYS22X8G7Z50|2026-07-10|2|biceps curl|20|16|biceps curl|20|32
6|01M83JYJ0GN1FECYS22X8G7Z51|2026-07-10|3|biceps curl|20|16|biceps curl|20|32
6|01M83JYJ0GN1FECYS22X8G7Z52|2026-07-10|4|biceps curl|20|16|biceps curl|20|32
6|01M83JYJ0J3CJEWDKKW3P94AEN|2026-07-23|1|biceps curl|20|14|biceps curl|20|28
6|01M83JYJ0J3CJEWDKKW3P94AEP|2026-07-23|2|biceps curl|10|16|biceps curl|10|32
6|01M83JYJ0J3CJEWDKKW3P94AEQ|2026-07-23|3|biceps curl|5|18|biceps curl|5|36
6|01M83JYJ0J3CJEWDKKW3P94AER|2026-07-23|4|biceps curl|5|16|biceps curl|5|32
6|01M83JYJ0K0TKC3FCQHH4F2Z3V|2026-08-03|1|biceps curl|15|16|biceps curl|15|32
6|01M83JYJ0K0TKC3FCQHH4F2Z3W|2026-08-03|2|biceps curl|10|18|biceps curl|10|36
6|01M83JYJ0K0TKC3FCQHH4F2Z3X|2026-08-03|3|biceps curl|10|18|biceps curl|10|36
6|01M83JYJ0K0TKC3FCQHH4F2Z3Y|2026-08-03|4|biceps curl|6|18|biceps curl|6|36
6|01M83JYJ0K0TKC3FCQHH4F2Z3Z|2026-08-03|5|biceps curl|10|16|biceps curl|10|32
6|01M83JYJ0MERM8TM0RQT9RYT7A|2026-08-09|1|biceps curl|20|14|biceps curl|20|28
6|01M83JYJ0MERM8TM0RQT9RYT7B|2026-08-09|2|biceps curl|10|16|biceps curl|10|32
6|01M83JYJ0MERM8TM0RQT9RYT7C|2026-08-09|3|biceps curl|8|18|biceps curl|8|36
6|01M83JYJ0MERM8TM0RQT9RYT7D|2026-08-09|4|biceps curl|7|18|biceps curl|7|36
6|01M83JYJ0MERM8TM0RQT9RYT7E|2026-08-09|5|biceps curl|10|16|biceps curl|10|32
6|01M83JYJ0NF4NSAQPZGYM1M4XY|2026-09-12|1|biceps curl|20|12|biceps curl|20|24
6|01M83JYJ0NF4NSAQPZGYM1M4XZ|2026-09-12|2|biceps curl|15|14|biceps curl|15|28
6|01M83JYJ0NF4NSAQPZGYM1M4Y0|2026-09-12|3|biceps curl|6|16|biceps curl|6|32
6|01M83JYJ0PA05YT1A5X3WHV22P|2026-11-04|3|biceps curl|10|16|biceps curl|10|32
6|01M83JYJ0PA05YT1A5X3WHV22Q|2026-11-04|4|biceps curl|5|18|biceps curl|5|36
6|01M83JYJ0PA05YT1A5X3WHV22R|2026-11-04|5|biceps curl|5|18|biceps curl|5|36
6|01M83JYJ0PA05YT1A5X3WHV22S|2026-11-04|6|biceps curl|5|18|biceps curl|5|36
7|01M83JYJ0GN1FECYS22X8G7Z53|2026-07-10|1|overhead press|20|14|overhead press|20|28
7|01M83JYJ0GN1FECYS22X8G7Z54|2026-07-10|2|overhead press|20|16|overhead press|20|32
7|01M83JYJ0GN1FECYS22X8G7Z55|2026-07-10|3|overhead press|20|16|overhead press|20|32
7|01M83JYJ0GN1FECYS22X8G7Z56|2026-07-10|4|overhead press|20|16|overhead press|20|32
8|01M83JYJ0QFSBMM4P8CRFJ20NB|2026-11-13|1|overhead press|10|16|overhead press|10|32
8|01M83JYJ0QFSBMM4P8CRFJ20NC|2026-11-13|2|overhead press|10|16|overhead press|10|32
8|01M83JYJ0QFSBMM4P8CRFJ20ND|2026-11-13|3|overhead press|10|16|overhead press|10|32
8|01M83JYJ0QFSBMM4P8CRFJ20NE|2026-11-13|4|overhead press|10|16|overhead press|10|32
8|01M83JYJ0QFSBMM4P8CRFJ20NF|2026-11-13|5|overhead press|10|16|overhead press|10|32
8|01M83JYJ0R1XF4MZJH9YR0GZR2|2026-11-19|1|overhead press|5|22|overhead press|5|44
8|01M83JYJ0R1XF4MZJH9YR0GZR3|2026-11-19|2|overhead press|5|22|overhead press|5|44
8|01M83JYJ0R1XF4MZJH9YR0GZR4|2026-11-19|3|overhead press|5|22|overhead press|5|44
8|01M83JYJ0R1XF4MZJH9YR0GZR5|2026-11-19|4|overhead press|5|22|overhead press|5|44
8|01M83JYJ0R1XF4MZJH9YR0GZR6|2026-11-19|5|overhead press|5|22|overhead press|5|44
9|01M83JYJ0K0TKC3FCQHH4F2Z3H|2026-07-28|1|hyperextension|4|20|hyperextension|20|
9|01M83JYJ0MERM8TM0RQT9RYT8A|2026-08-19|1|hyperextension|4|20|hyperextension|20|
'
# Expected number of events per row; checked against SPEC so a lost line cannot go unnoticed.
EXPECTED_ROWS="1:5 2:6 3:1 4:5 5:5 6:25 7:4 8:10 9:2"
# Row 1 keeps the real barbell sets of 2026-07-26 (15x60 10x80 9x80); they must still be there.
ROW1_KEPT="01M83JYJ0J3CJEWDKKW3P94AF1 01M83JYJ0J3CJEWDKKW3P94AF2 01M83JYJ0J3CJEWDKKW3P94AF3"

sqlnum() { if [ -z "$1" ]; then printf 'null'; else printf '%s' "$1"; fi; }

# State of one event: original | target | absent | other: <what it is now>
event_state() {
  local id=$1 d=$2 si=$3 from=$4 reps=$5 kg=$6 to=$7 rn=$8 kn=$9 target
  if [ "$to" = "DELETE" ]; then target="0"
  else target="date = '$d' and entity = '$to' and attrs->>'\$.reps' is $(sqlnum "$rn") and attrs->>'\$.kg' is $(sqlnum "$kn")"
  fi
  val "select coalesce((select case
      when date = '$d' and entity = '$from' and attrs->>'\$.set_index' is $si
           and attrs->>'\$.reps' is $reps and attrs->>'\$.kg' is $(sqlnum "$kg") then 'original'
      when $target then 'target'
      else 'other: ' || date || ' ' || coalesce(entity, '?') || ' set ' || coalesce(attrs->>'\$.set_index', '?')
           || ' ' || coalesce(attrs->>'\$.reps', '?') || 'x' || coalesce(attrs->>'\$.kg', 'BW') end
    from events where id = '$id' and metric = '$M'), 'absent') as s"
}

say "Event corrections: checking every event before any write"
for pair in $EXPECTED_ROWS; do
  r=${pair%%:*}; n=${pair#*:}
  got=$(printf '%s\n' "$SPEC" | grep -c "^$r|" || true)
  [ "$got" = "$n" ] || die "SPEC row $r has $got events, expected $n"
done
todo=0; done_n=0; del_orig=0; del_absent=0; problems=""
while IFS='|' read -r row id d si from reps kg to rn kn; do
  [ -n "$row" ] || continue
  s=$(event_state "$id" "$d" "$si" "$from" "$reps" "$kg" "$to" "$rn" "$kn")
  case "$to:$s" in
    DELETE:original) del_orig=$((del_orig + 1)) ;;
    DELETE:absent)   del_absent=$((del_absent + 1)) ;;
    *:original)      todo=$((todo + 1)) ;;
    *:target)        done_n=$((done_n + 1)) ;;
    *) problems="$problems
  row $row $id: expected $d $from set $si ${reps}x${kg:-BW}, found: $s" ;;
  esac
done <<EOF
$SPEC
EOF
[ -z "$problems" ] || die "the data does not match the correction table; nothing was written:$problems"
if [ "$del_orig" -ne 0 ] && [ "$del_absent" -ne 0 ]; then
  die "row 1 is half applied ($del_orig of 5 duplicates still live); nothing was written"
fi
if [ "$del_absent" -eq 5 ]; then
  for id in $ROW1_KEPT; do
    s=$(val "select coalesce((select 'live' from events where id = '$id' and date = '2026-07-26' and entity = 'barbell bench press'), 'absent') as s")
    [ "$s" = "live" ] || die "row 1: the five duplicates are gone, but the real barbell set $id of 2026-07-26 is missing too; check the vault by hand"
  done
fi
echo "to correct: $todo; already corrected: $done_n; row 1 duplicates live: $del_orig, already deleted: $del_absent"

# ---------------------------------------------------------------------------------------------
say "Registry: canonical names (renames, merges)"

# rename <old> <new>: skipped when <new> exists and <old> already resolves to it.
rename() {
  local old=$1 new=$2 s
  s=$(val "select case
      when exists (select 1 from entities e, json_each(e.aliases) a where e.metric = '$M' and e.name = '$new' and a.value = '$old') then 'done'
      when exists (select 1 from entities where metric = '$M' and name = '$new') then 'conflict'
      else 'todo' end as s")
  case $s in
    done) echo "skip: \"$old\" is already renamed to \"$new\"" ;;
    todo) w entity rename "$M" "$old" "$new" --text "$TAG: rename \"$old\" to \"$new\"" ;;
    *) die "\"$new\" already exists but \"$old\" does not resolve to it" ;;
  esac
}
# merge <from> <into>: the tool writes nothing when the merge is already in effect.
merge() { w entity merge "$M" "$1" "$2" --text "$TAG: merge \"$1\" into \"$2\""; }

rename "vertical pull"   "lat pulldown"
merge  "cable pull vertical"   "lat pulldown"
rename "horizontal pull" "seated cable row"
merge  "cable pull horizontal" "seated cable row"
rename "dips"   "dip"
rename "squats" "squat"
merge  "bench press" "barbell bench press"

# ---------------------------------------------------------------------------------------------
say "Registry: descriptions and facets of the 13 exercises"

# setx <name> <equipment> <muscle> <movement> <description>: skipped when all already match.
setx() {
  local name=$1 eq=$2 mu=$3 mv=$4 desc=$5 s
  s=$(val "select case when exists (select 1 from entities where metric = '$M' and name = '$name'
      and description is '$desc' and facets->>'\$.equipment' is '$eq' and facets->>'\$.muscle' is '$mu'
      and facets->>'\$.movement' is '$mv') then 'done' else 'todo' end as s")
  if [ "$s" = "done" ]; then echo "skip: \"$name\" already has its description and facets"; return; fi
  w entity set "$M" "$name" "description=$desc" "equipment=$eq" "muscle=$mu" "movement=$mv" \
    --text "$TAG: description and facets of \"$name\""
}

setx "barbell bench press"  barbell    chest     push  "Lying on a flat bench, pressing a barbell from the chest up to straight arms."
setx "dumbbell bench press" dumbbell   chest     push  "Lying on a flat bench, pressing two dumbbells from the chest up to straight arms; kg is both dumbbells together."
setx "chest press machine"  machine    chest     push  "Seated in a chest press machine, pushing the handles forward from the chest."
setx "lat pulldown"         cable      back      pull  "Seated at a high cable, pulling a wide bar down from overhead to the upper chest."
setx "seated cable row"     cable      back      pull  "Seated at a low cable, feet braced, pulling a handle horizontally to the waist."
setx "pull-up"              bodyweight back      pull  "Hanging from a bar and pulling the body up until the chin is over the bar."
setx "dip"                  bodyweight chest     push  "Supported on parallel bars, lowering the body by bending the elbows and pressing back up."
setx "overhead press"       dumbbell   shoulders push  "Pressing two dumbbells from the shoulders to straight arms overhead, seated or standing; kg is both dumbbells together."
setx "biceps curl"          dumbbell   arms      curl  "Curling dumbbells from straight arms up to the shoulders by bending the elbows; kg is both dumbbells together."
setx "mid delt pull"        cable      shoulders raise "Cable exercise for the side (middle) deltoids, arm moved out to the side; exact exercise not known yet, logged once as 3 sets of 10x27.5."
setx "hyperextension"       bodyweight back      hinge "Face down on a hyperextension bench with the hips on the pad, lowering the torso and raising it with the lower back."
setx "leg press"            machine    legs      push  "Seated or reclined in a leg press machine, pushing a loaded platform away with the feet."
setx "squat"                bodyweight legs      squat "Bodyweight squat: bending knees and hips to lower the body, then standing back up."

# ---------------------------------------------------------------------------------------------
say "Registry: Ukrainian aliases"

# The tool writes nothing for an alias that already means the target.
alias_add() { w alias add "$M" "$1" "$2" --text "$TAG: alias \"$1\" = \"$2\""; }

alias_add "barbell bench press"          "barbell bench press"
alias_add "bench press"                 "barbell bench press"
alias_add "barbell press"                 "barbell bench press"
alias_add "dumbbell press"               "dumbbell bench press"
alias_add "dumbbell bench press"        "dumbbell bench press"
alias_add "machine press"            "chest press machine"
alias_add "machine chest press" "chest press machine"
alias_add "upper cable pull"       "lat pulldown"
alias_add "pull vertical"           "lat pulldown"
alias_add "lower cable pull"        "seated cable row"
alias_add "pull horizontal"         "seated cable row"
alias_add "pull-ups"               "pull-up"
alias_add "dips"                      "dip"
alias_add "parallel bar dips"       "dip"
alias_add "overhead press"            "overhead press"
alias_add "seated dumbbell press"        "overhead press"
alias_add "biceps"                     "biceps curl"
alias_add "biceps curl"         "biceps curl"
alias_add "hyperextension"             "hyperextension"
alias_add "leg press"                 "leg press"
alias_add "squats"                 "squat"

n=$(val "select cast(count(*) as text) as s from entities where metric = '$M'")
[ "$n" = "13" ] || die "after the registry part $M has $n exercises, expected 13"
echo "$M exercises: $n"

# ---------------------------------------------------------------------------------------------
say "Event corrections: writing"

# Row 1: one delete record per duplicate, in one command.
if [ "$del_orig" -eq 5 ]; then
  ids=$(printf '%s\n' "$SPEC" | grep '^1|' | cut -d'|' -f2 | tr '\n' ' ')
  # shellcheck disable=SC2086
  w undo --event $ids --text "$TAG row 1: barbell bench press 2026-07-26, first 5 sets duplicate the dumbbell bench press sets of that day (per dumbbell)" \
    --dedupe "$TAG:row1"
else
  echo "skip: row 1 already deleted"
fi

while IFS='|' read -r row id d si from reps kg to rn kn; do
  [ -n "$row" ] || continue
  [ "$to" != "DELETE" ] || continue
  s=$(event_state "$id" "$d" "$si" "$from" "$reps" "$kg" "$to" "$rn" "$kn")
  case $s in
    target) echo "skip: row $row $id already corrected"; continue ;;
    original) ;;
    *) die "row $row $id changed while the script ran ($s); stopping" ;;
  esac
  set -- fix "$id"
  [ "$to" = "$from" ] || set -- "$@" "exercise=$to"
  [ "$rn" = "$reps" ] || set -- "$@" "reps=$rn"
  [ "$kn" = "$kg" ]   || set -- "$@" "kg=$kn"
  w "$@" --text "$TAG row $row: $d $from ${reps}x${kg} becomes $to ${rn}x${kn:-BW}" --dedupe "$TAG:fix:$id"
done <<EOF
$SPEC
EOF

# ---------------------------------------------------------------------------------------------
say "Result"
exo check
exo entities --metric "$M"
exo query "select entity, count(*) as sets, min(attrs->>'\$.kg') as min_kg, max(attrs->>'\$.kg') as max_kg from events where metric = '$M' group by entity order by entity"
exo query "select count(*) as gym_sets from events where metric = '$M'"
