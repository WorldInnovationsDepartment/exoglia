#!/bin/bash
# test-sync.sh <path-to-sync.sh>
# Exercises sync.sh against a throwaway bare remote and clones. Prints PASS/FAIL
# per check and exits non-zero if any check fails. Runs under bash 3.2 and 5.

SUT=$1
[ -f "$SUT" ] || { echo "usage: $0 <path-to-sync.sh>"; exit 2; }
SUT=$(cd "$(dirname "$SUT")" && pwd)/$(basename "$SUT")

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
mkdir -p "$HERE/runs"
ROOT=$(mktemp -d "$HERE/runs/run.XXXXXX") || exit 2
REAL_GIT=$(command -v git)
export REAL_GIT

# Isolate from the user's git config.
export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL="$ROOT/gitconfig"
printf '[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n' >"$GIT_CONFIG_GLOBAL"
unset GIT_DIR GIT_WORK_TREE EXO_LOCK_TIMEOUT EXO_LOCK_STALE_SECONDS GIT_SSH_COMMAND GIT_SSH
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
skip() { echo "SKIP [$SCEN] $*"; }
# sync.sh buffers its output under $TMPDIR; give it a private one we can inspect.
export TMPDIR="$ROOT/tmp"
mkdir -p "$TMPDIR"

PASSES=0
FAILS=0
SCEN=""
pass() { PASSES=$((PASSES + 1)); echo "PASS [$SCEN] $*"; }
failc() { FAILS=$((FAILS + 1)); echo "FAIL [$SCEN] $*"; }
check() { # check "description" command...
	local d=$1
	shift
	if "$@"; then pass "$d"; else failc "$d"; fi
}
out_has() { grep -qF -- "$1" "$OUT"; }
out_lacks() { ! grep -qF -- "$1" "$OUT"; }
show_out() { sed 's/^/    | /' "$OUT"; }

G() { "$REAL_GIT" "$@"; }

# setup: fresh remote with seed commit (including the sync.sh under test), clones A and B.
setup() {
	T="$ROOT/$1"
	mkdir -p "$T"
	R="$T/remote.git"
	G init -q --bare "$R"
	G -C "$R" symbolic-ref HEAD refs/heads/main
	G clone -q "$R" "$T/seed" 2>/dev/null
	cfg "$T/seed" seed
	mkdir -p "$T/seed/notes" "$T/seed/Poznámky" "$T/seed/Metrics/events/2026-11"
	echo "line one" >"$T/seed/notes/shared.md"
	echo "plan" >"$T/seed/notes/Plan.md"
	echo "evict me" >"$T/seed/notes/Evicted.md"
	echo "společné" >"$T/seed/Poznámky/shared note.md"
	printf '{"a":1}\n' >"$T/seed/Metrics/events/2026-11/mac.jsonl"
	cp "$SUT" "$T/seed/sync.sh"
	chmod 755 "$T/seed/sync.sh"
	G -C "$T/seed" add -A
	G -C "$T/seed" commit -q -m seed
	G -C "$T/seed" push -q origin main 2>/dev/null
	A="$T/A"
	B="$T/B"
	G clone -q "$R" "$A" 2>/dev/null
	G clone -q "$R" "$B" 2>/dev/null
	cfg "$A" alice
	cfg "$B" bob
	OUT="$T/out.txt"
}
cfg() {
	G -C "$1" config user.name "$2"
	G -C "$1" config user.email "$2@example.test"
}
gitdir_of() { G -C "$1" rev-parse --absolute-git-dir; }
lock_of() { echo "$(gitdir_of "$1")/exo.lock.d"; }
remote_has() { G --git-dir="$R" cat-file -e "main:$1" 2>/dev/null; }
remote_head() { G --git-dir="$R" rev-parse main; }
b_commit_push() { # b_commit_push <file> <content>
	mkdir -p "$(dirname "$B/$1")"
	printf '%s\n' "$2" >"$B/$1"
	G -C "$B" add -A && G -C "$B" commit -q -m "bob: $1" && G -C "$B" pull -q --rebase 2>/dev/null && G -C "$B" push -q 2>/dev/null
}
no_lock() { # no lock dir or stale tombs left in clone $1
	local gd
	gd=$(gitdir_of "$1")
	[ ! -e "$gd/exo.lock.d" ] && [ -z "$(find "$gd" -maxdepth 1 -name 'exo.lock.d*' 2>/dev/null)" ]
}
no_rebase() { local gd; gd=$(gitdir_of "$1"); [ ! -e "$gd/rebase-merge" ] && [ ! -e "$gd/rebase-apply" ] && [ ! -e "$gd/MERGE_HEAD" ]; }
no_tmp() { [ -z "$(find "$TMPDIR" -name 'sync.sh.*' 2>/dev/null)" ]; }
first_is() { head -n 1 "$1" | grep -q "^$2"; }
last_is() { tail -n 1 "$1" | grep -q "^$2"; }
no_markers() { # no conflict markers in any tracked file of clone $1 (work tree and HEAD)
	! G -C "$1" grep -q -e '^<<<<<<< ' -e '^>>>>>>> ' -e '^=======$' &&
		! G -C "$1" grep -q -e '^<<<<<<< ' -e '^>>>>>>> ' -e '^=======$' HEAD
}
# run_sync <clone> [VAR=value ...] : runs ./sync.sh from inside the clone
run_sync() {
	local c=$1
	shift
	(cd "$c" && env "$@" /bin/bash ./sync.sh) >"$OUT" 2>&1
	RC=$?
}
dead_pid() { sh -c 'exit 0' & local p=$!; wait "$p" 2>/dev/null; echo "$p"; }
now() { date +%s; }

echo "sync.sh under test: $SUT"
echo "bash: $BASH_VERSION   git: $(G --version)   run dir: $ROOT"
echo

# ---------------------------------------------------------------------------
SCEN="0 invocation"
setup s0
for form in abs bash dot symlinkdir subdir; do
	echo "$form" >>"$A/notes/inv.md"
	case $form in
	abs) (cd "$T" && "$A/sync.sh") >"$OUT" 2>&1 ;;
	bash) (cd / && bash "$A/sync.sh") >"$OUT" 2>&1 ;;
	dot) (cd "$A" && ./sync.sh) >"$OUT" 2>&1 ;;
	symlinkdir) ln -s "$A" "$T/link to A" && (cd / && "$T/link to A/sync.sh") >"$OUT" 2>&1 ;;
	subdir) (cd "$A/notes" && ../sync.sh) >"$OUT" 2>&1 ;;
	esac
	RC=$?
	check "$form: exit 0" [ "$RC" = 0 ]
	check "$form: 'sync: ok'" out_has "sync: ok"
	check "$form: change reached remote" sh -c "'$REAL_GIT' --git-dir='$R' show main:notes/inv.md | grep -qx '$form'"
	[ "$RC" = 0 ] || show_out
done
check "start line has UTC timestamp" grep -Eq '^sync: start [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z' "$OUT"
check "lock released" no_lock "$A"

# ---------------------------------------------------------------------------
SCEN="1 plain"
setup s1
b_commit_push notes/from-bob.md "bob was here"
echo "alice edit" >>"$A/notes/from-alice.md"
# hostile local config: explicit flags must win
G -C "$A" config rebase.autoStash true
G -C "$A" config pull.rebase false
G -C "$A" config pull.ff only
run_sync "$A"
check "exit 0" [ "$RC" = 0 ]
check "'sync: ok' reported" out_has "sync: ok"
check "alice's change on remote" remote_has notes/from-alice.md
check "bob's change pulled into A" [ -f "$A/notes/from-bob.md" ]
check "history linear (no merge commit)" [ "$(G -C "$A" rev-list --merges --count HEAD)" = 0 ]
check "commit message is 'update'" [ "$(G -C "$A" log -1 --format=%s HEAD)" = update ]
check "work tree clean, nothing written into repo" [ -z "$(G -C "$A" status --porcelain --ignored)" ]
check "lock released" no_lock "$A"
(cd "$B" && /bin/bash ./sync.sh) >"$OUT" 2>&1
check "B run exit 0" [ $? = 0 ]
check "B received alice's change" [ -f "$B/notes/from-alice.md" ]
check "B lock released" no_lock "$B"
run_sync "$A"
check "idle rerun: exit 0, nothing to commit" sh -c "[ $RC = 0 ] && grep -q 'sync: ok.*nothing to commit' '$OUT'"
echo "no tmp" >"$A/notes/notmp.md"
run_sync "$A" TMPDIR="$T/no-such-dir"
check "mktemp fails (TMPDIR missing): falls back to streaming, exit 0" sh -c "[ $RC = 0 ] && grep -q '^sync: ok' '$OUT'"
check "mktemp fails: change still pushed" remote_has notes/notmp.md
[ "$RC" = 0 ] || show_out

# ---------------------------------------------------------------------------
SCEN="2 rejected push"
setup s2
mkdir -p "$T/shim"
cat >"$T/shim/git" <<'EOF'
#!/bin/bash
# git shim: before a push from the clone under test, push a competing commit from B.
# Find the git subcommand, skipping global options such as -c k=v and -C dir.
sub=""
skipnext=0
for a in "$@"; do
	if [ "$skipnext" = 1 ]; then skipnext=0; continue; fi
	case $a in -c | -C) skipnext=1 ;; -*) ;; *) sub=$a; break ;; esac
done
if [ -n "$SHIM_REC" ] && { [ "$sub" = pull ] || [ "$sub" = push ]; }; then
	printf '%s|GIT_SSH_COMMAND=%s|ARGS=%s\n' "$sub" "${GIT_SSH_COMMAND-<unset>}" "$*" >>"$SHIM_REC"
fi
if [ "$sub" = push ]; then
	n=$(cat "$SHIM_DIR/count" 2>/dev/null || echo 0)
	n=$((n + 1)); echo "$n" >"$SHIM_DIR/count"
	if [ "$n" -le "${SHIM_COMPETE:-1}" ]; then
		f=${SHIM_FILE:-notes/compete-$n.md}
		mkdir -p "$(dirname "$SHIM_B/$f")"
		echo "${SHIM_TEXT:-competing $n}" >"$SHIM_B/$f"
		"$REAL_GIT" -C "$SHIM_B" add -A >/dev/null 2>&1
		"$REAL_GIT" -C "$SHIM_B" commit -q -m "bob compete $n" >/dev/null 2>&1
		"$REAL_GIT" -C "$SHIM_B" pull -q --rebase >/dev/null 2>&1
		"$REAL_GIT" -C "$SHIM_B" push -q >/dev/null 2>&1 || echo "shim: competing push failed" >&2
	fi
	"$REAL_GIT" "$@"; rc=$?
	echo "push $n rc=$rc" >>"$SHIM_DIR/pushlog"
	exit $rc
fi
exec "$REAL_GIT" "$@"
EOF
chmod +x "$T/shim/git"
echo "alice" >"$A/notes/alice-2.md"
run_sync "$A" PATH="$T/shim:$PATH" SHIM_DIR="$T/shim" SHIM_B="$B"
check "exit 0" [ "$RC" = 0 ]
check "first push genuinely rejected" grep -qx 'push 1 rc=1' "$T/shim/pushlog"
check "second push succeeded" grep -qx 'push 2 rc=0' "$T/shim/pushlog"
check "retry announced" out_has "push rejected; pulling again and retrying once"
check "'sync: ok' with push retried" sh -c "grep -q 'sync: ok.*push retried' '$OUT'"
check "alice's commit on remote" remote_has notes/alice-2.md
check "bob's competing commit on remote" remote_has notes/compete-1.md
check "lock released" no_lock "$A"
[ "$RC" = 0 ] || show_out

SCEN="2b rejected twice"
setup s2b
cp -R "$ROOT/s2/shim" "$T/shim"
rm -f "$T/shim/count" "$T/shim/pushlog"
echo "alice" >"$A/notes/alice-2b.md"
head_before=$(remote_head)
run_sync "$A" PATH="$T/shim:$PATH" SHIM_DIR="$T/shim" SHIM_B="$B" SHIM_COMPETE=2
check "exit 1" [ "$RC" = 1 ]
check "'sync: FAILED push' reported" out_has "sync: FAILED push:"
check "exactly two pushes attempted" [ "$(wc -l <"$T/shim/pushlog" | tr -d ' ')" = 2 ]
check "alice's commit kept locally" G -C "$A" cat-file -e HEAD:notes/alice-2b.md
check "alice's commit not on remote" sh -c "! '$REAL_GIT' --git-dir='$R' cat-file -e main:notes/alice-2b.md 2>/dev/null"
check "no rebase in progress" no_rebase "$A"
check "lock released" no_lock "$A"
run_sync "$A"
check "next run pushes the kept commit" sh -c "[ $RC = 0 ] && '$REAL_GIT' --git-dir='$R' cat-file -e main:notes/alice-2b.md"

# ---------------------------------------------------------------------------
SCEN="3 rebase conflict"
setup s3
b_commit_push "Poznámky/shared note.md" "bob's version"
echo "alice's version" >"$A/Poznámky/shared note.md"
head_before=$(remote_head)
run_sync "$A"
check "exit 1" [ "$RC" = 1 ]
check "'sync: CONFLICT' reported" out_has "sync: CONFLICT"
check "conflicting file named" out_has 'Poznámky/shared note.md'
check "no rebase in progress" no_rebase "$A"
check "local commit still present" sh -c "'$REAL_GIT' -C '$A' show HEAD:'Poznámky/shared note.md' | grep -qx \"alice's version\""
check "local commit is the 'update' commit" [ "$(G -C "$A" log -1 --format=%s)" = update ]
check "nothing pushed (remote unchanged)" [ "$(remote_head)" = "$head_before" ]
check "no conflict markers in tracked files" no_markers "$A"
check "work tree clean" [ -z "$(G -C "$A" status --porcelain)" ]
check "no 'sync: ok'" out_lacks "sync: ok"
check "lock released" no_lock "$A"
check "buffered output emitted on failure: start line first" first_is "$OUT" "sync: start "
check "buffered output emitted on failure: CONFLICT line last" last_is "$OUT" "sync: CONFLICT "
check "no temp file left" no_tmp
[ "$RC" = 1 ] || show_out

SCEN="3b conflict on retry pull"
setup s3b
cp -R "$ROOT/s2/shim" "$T/shim"
rm -f "$T/shim/count" "$T/shim/pushlog"
echo "alice line" >"$A/notes/shared.md"
run_sync "$A" PATH="$T/shim:$PATH" SHIM_DIR="$T/shim" SHIM_B="$B" SHIM_FILE=notes/shared.md SHIM_TEXT="bob line"
check "exit 1" [ "$RC" = 1 ]
check "'sync: CONFLICT' reported" out_has "sync: CONFLICT"
check "only one push attempted" [ "$(wc -l <"$T/shim/pushlog" | tr -d ' ')" = 1 ]
check "no rebase in progress" no_rebase "$A"
check "local commit kept" sh -c "'$REAL_GIT' -C '$A' show HEAD:notes/shared.md | grep -qx 'alice line'"
check "remote has bob's line only" sh -c "'$REAL_GIT' --git-dir='$R' show main:notes/shared.md | grep -qx 'bob line'"
check "no conflict markers" no_markers "$A"
check "lock released" no_lock "$A"

# ---------------------------------------------------------------------------
SCEN="4 lock held then released"
setup s4
L=$(lock_of "$A")
echo "x" >"$A/notes/s4.md"
sh -c 'mkdir "$1" && echo "$$ $(date +%s) holder" >"$1/owner"; sleep 3; rm -f "$1/owner"; rmdir "$1"' _ "$L" &
HOLDER=$!
while [ ! -f "$L/owner" ]; do sleep 0.1; done
t0=$(now)
run_sync "$A" EXO_LOCK_TIMEOUT=30
t1=$(now)
wait "$HOLDER"
check "exit 0" [ "$RC" = 0 ]
check "announced waiting on holder pid" out_has "waiting for lock held by pid $HOLDER (holder)"
check "actually waited (>=2s)" [ $((t1 - t0)) -ge 2 ]
check "change pushed" remote_has notes/s4.md
check "lock released" no_lock "$A"
[ "$RC" = 0 ] || show_out

# ---------------------------------------------------------------------------
SCEN="5 lock timeout"
setup s5
L=$(lock_of "$A")
echo "x" >"$A/notes/s5.md"
sh -c 'mkdir "$1" && echo "$$ $(date +%s) holder" >"$1/owner"; exec sleep 60' _ "$L" &
HOLDER=$!
while [ ! -f "$L/owner" ]; do sleep 0.1; done
head_before=$(G -C "$A" rev-parse HEAD)
run_sync "$A" EXO_LOCK_TIMEOUT=2
check "exit 75" [ "$RC" = 75 ]
check "'sync: LOCKED by pid <holder> (holder) since' reported" out_has "sync: LOCKED by pid $HOLDER (holder) since"
check "no commit made" [ "$(G -C "$A" rev-parse HEAD)" = "$head_before" ]
check "nothing staged (no git add ran)" G -C "$A" diff --cached --quiet
check "holder's lock left intact" grep -q "^$HOLDER .* holder$" "$L/owner"
check "buffered output emitted on exit 75: start line first" first_is "$OUT" "sync: start "
check "buffered output emitted on exit 75: LOCKED line last" last_is "$OUT" "sync: LOCKED by pid "
check "no temp file left" no_tmp
# A TERM while waiting must still flush the buffer and leave no temp file.
(cd "$A" && exec env EXO_LOCK_TIMEOUT=30 /bin/bash ./sync.sh) >"$T/term.out" 2>&1 &
SP=$!
sleep 2
kill -TERM "$SP"
wait "$SP"
TRC=$?
check "TERM while waiting: exit 143" [ "$TRC" = 143 ]
check "TERM while waiting: buffered output flushed (start + waiting lines)" sh -c "head -n 1 '$T/term.out' | grep -q '^sync: start ' && grep -q '^sync: waiting for lock held by pid $HOLDER' '$T/term.out'"
check "TERM while waiting: holder's lock untouched" grep -q "^$HOLDER .* holder$" "$L/owner"
check "TERM while waiting: no temp file left" no_tmp
kill "$HOLDER" 2>/dev/null
wait "$HOLDER" 2>/dev/null
rm -f "$L/owner"
rmdir "$L"
check "lock gone after holder cleanup" no_lock "$A"
[ "$RC" = 75 ] || show_out

# ---------------------------------------------------------------------------
SCEN="6 stale lock"
setup s6
L=$(lock_of "$A")
DP=$(dead_pid)
mkdir "$L"
echo "$DP $(($(now) - 30)) ghost" >"$L/owner"
echo "x" >"$A/notes/s6.md"
run_sync "$A" EXO_LOCK_STALE_SECONDS=10 EXO_LOCK_TIMEOUT=5
check "lowered threshold: dead pid, 30s old -> broken, exit 0" [ "$RC" = 0 ]
check "stale break reported" out_has "broke stale lock: pid $DP (ghost)"
check "change pushed" remote_has notes/s6.md
check "lock released, no tombs" no_lock "$A"
[ "$RC" = 0 ] || show_out

mkdir "$L"
echo "$DP $(($(now) - 700)) ghost" >"$L/owner"
echo "y" >"$A/notes/s6b.md"
run_sync "$A" EXO_LOCK_TIMEOUT=5
check "default threshold: dead pid, 700s old -> broken, exit 0" [ "$RC" = 0 ]
check "lock released" no_lock "$A"

mkdir "$L"
echo "$DP $(now) ghost" >"$L/owner"
echo "z" >"$A/notes/s6c.md"
run_sync "$A" EXO_LOCK_TIMEOUT=2
check "dead pid but young lock -> not broken, exit 75" [ "$RC" = 75 ]
check "LOCKED names the ghost" out_has "sync: LOCKED by pid $DP (ghost)"
check "young lock left intact" grep -q "^$DP .* ghost$" "$L/owner"
rm -rf "$L"

sleep 60 &
LIVE=$!
mkdir "$L"
echo "$LIVE $(($(now) - 100000)) livelong" >"$L/owner"
run_sync "$A" EXO_LOCK_TIMEOUT=2 EXO_LOCK_STALE_SECONDS=10
check "live pid with ancient epoch -> not broken, exit 75" [ "$RC" = 75 ]
check "live lock left intact" grep -q "^$LIVE .* livelong$" "$L/owner"
kill "$LIVE"
wait "$LIVE" 2>/dev/null
rm -rf "$L"

mkdir "$L"
echo "$$ $(($(now) - 1000)) recycled" >"$L/owner"
run_sync "$A" EXO_LOCK_TIMEOUT=3
check "owner pid recycled as a live unrelated pid (harness) and old -> not broken" [ "$RC" = 75 ]
rm -rf "$L"
check "lock gone" no_lock "$A"

SCEN="6b lock owned by another user's live process"
if [ "$(id -u)" = 0 ]; then
	skip "running as root: kill -0 1 succeeds, so the EPERM case cannot be exercised"
else
	mkdir "$L"
	echo "1 $(($(now) - 100000)) init" >"$L/owner"
	echo "w" >"$A/notes/s6d.md"
	run_sync "$A" EXO_LOCK_TIMEOUT=2 EXO_LOCK_STALE_SECONDS=10
	check "pid 1 (root, kill -0 gets EPERM) with ancient epoch -> not broken, exit 75" [ "$RC" = 75 ]
	check "'sync: LOCKED by pid 1 (init)' reported" out_has "sync: LOCKED by pid 1 (init)"
	check "pid 1 lock left intact" grep -q "^1 .* init$" "$L/owner"
	rm -rf "$L"
	check "lock gone" no_lock "$A"
fi

# ---------------------------------------------------------------------------
SCEN="7 lock without owner file"
setup s7
L=$(lock_of "$A")
mkdir "$L"
echo "x" >"$A/notes/s7.md"
run_sync "$A" EXO_LOCK_TIMEOUT=2
check "fresh ownerless lock -> not broken, exit 75" [ "$RC" = 75 ]
check "LOCKED reported with unknown pid" out_has "sync: LOCKED by pid unknown"
check "fresh ownerless lock left intact" [ -d "$L" ]
touch -t 202001010000 "$L"
run_sync "$A" EXO_LOCK_TIMEOUT=5
check "old ownerless lock (mtime 2020) -> broken, exit 0" [ "$RC" = 0 ]
check "stale break reported" out_has "broke stale lock: pid unknown"
check "change pushed" remote_has notes/s7.md
check "lock released" no_lock "$A"
[ "$RC" = 0 ] || show_out
mkdir "$L"
echo "garbage" >"$L/owner"
touch -t 202001010000 "$L"
run_sync "$A" EXO_LOCK_TIMEOUT=5
check "malformed owner + old mtime -> broken, exit 0" [ "$RC" = 0 ]
check "lock released" no_lock "$A"

# ---------------------------------------------------------------------------
SCEN="8 iCloud artefacts"
setup s8
cd "$A" || exit 2
mkdir -p "Metrics/events/2026-11" notes "Poznámky" "Kapítoly"
printf '{"b":2}\n' >"Metrics/events/2026-11/mac 2.jsonl"
printf '{"c":3}\n' >"Metrics/events/2026-11/host.jsonl"
echo "conflict copy" >"notes/Plan 2.md"
echo "placeholder" >".foo.md.icloud"
echo "placeholder" >"notes/.bar.md.icloud"
echo "draft" >"notes/Draft.md"
echo "draft copy" >"notes/Draft 2.md"
echo "idea" >"notes/Idea [draft].md"
echo "idea copy" >"notes/Idea [draft] 2.md"
echo "chapter" >"notes/Chapter 2.md"
echo "year" >"notes/Report 2026.md"
echo "čeština" >"Poznámky/Deník 23 listopadu.md"
echo "kapitola" >"Kapítoly/Kapitola 2.md"
echo "spaces" >"notes/a note with spaces.md"
echo "quotes" >"notes/he said \"hi\" & 'bye'.md"
cd "$ROOT" || exit 2
run_sync "$A"
check "exit 0" [ "$RC" = 0 ]
for p in "Metrics/events/2026-11/mac 2.jsonl" "notes/Plan 2.md" ".foo.md.icloud" "notes/.bar.md.icloud" "notes/Draft 2.md" "notes/Idea [draft] 2.md"; do
	check "REFUSED reported: $p" grep -qxF "sync: REFUSED iCloud copy: $p" "$OUT"
	check "not on remote: $p" sh -c "! '$REAL_GIT' --git-dir='$R' cat-file -e 'main:$p' 2>/dev/null"
	check "still on disk, untracked: $p" sh -c "[ -f '$A/$p' ] && [ -z \"\$('$REAL_GIT' -C '$A' ls-files -- ':(literal)$p')\" ]"
done
for p in "Metrics/events/2026-11/host.jsonl" "notes/Draft.md" "notes/Idea [draft].md" "notes/Chapter 2.md" "notes/Report 2026.md" "Poznámky/Deník 23 listopadu.md" "Kapítoly/Kapitola 2.md" "notes/a note with spaces.md" "notes/he said \"hi\" & 'bye'.md"; do
	check "committed and pushed: $p" G --git-dir="$R" cat-file -e "main:$p"
done
check "'sync: ok' with refusals" sh -c "grep -q 'sync: ok.*iCloud path(s) refused' '$OUT'"
check "lock released" no_lock "$A"
[ "$RC" = 0 ] || show_out
(cd "$B" && ./sync.sh) >"$OUT" 2>&1
check "B receives Cyrillic note" [ -f "$B/Poznámky/Deník 23 listopadu.md" ]
check "B receives 'Chapter 2.md'" [ -f "$B/notes/Chapter 2.md" ]
check "B does not receive 'Plan 2.md'" [ ! -e "$B/notes/Plan 2.md" ]
run_sync "$A"
check "rerun still refuses and stays ok" sh -c "[ $RC = 0 ] && grep -q 'sync: REFUSED iCloud copy: notes/Plan 2.md' '$OUT'"

SCEN="8b evicted file (placeholder replaces a tracked note)"
setup s8b
rm "$A/notes/Evicted.md"
echo "placeholder" >"$A/notes/.Evicted.md.icloud"
echo "other work" >"$A/notes/other.md"
rb=$(remote_head)
run_sync "$A"
check "exit 1 (whole run refused)" [ "$RC" = 1 ]
check "evicted deletion REFUSED" out_has "sync: REFUSED iCloud copy: notes/Evicted.md"
check "placeholder REFUSED" grep -qxF "sync: REFUSED iCloud copy: notes/.Evicted.md.icloud" "$OUT"
check "'sync: FAILED pull' names the left-out file" out_has 'sync: FAILED pull: tracked files changed but left out of the commit: "notes/Evicted.md"'
check "other work committed locally" G -C "$A" cat-file -e HEAD:notes/other.md
check "deletion not committed" G -C "$A" cat-file -e HEAD:notes/Evicted.md
check "nothing pushed" [ "$(remote_head)" = "$rb" ]
check "no rebase in progress" no_rebase "$A"
check "lock released" no_lock "$A"

SCEN="8c tracked look-alikes are never refused"
setup s8c
mkdir -p "$A/Metrics/events/2026-11"
echo "main" >"$A/notes/Main.md"
echo "main two" >"$A/notes/Main 2.md"
echo "main four" >"$A/notes/Main 4.md"
printf '{"old":1}\n' >"$A/Metrics/events/2026-11/old name.jsonl"
echo "placeholder history" >"$A/notes/.tracked.md.icloud"
G -C "$A" add -A
G -C "$A" commit -q -m "tracked look-alikes"
G -C "$A" push -q 2>/dev/null
echo "main two, edited" >"$A/notes/Main 2.md"
printf '{"old":2}\n' >>"$A/Metrics/events/2026-11/old name.jsonl"
rm "$A/notes/Main 4.md"
echo "edited" >"$A/notes/.tracked.md.icloud"
echo "new copy" >"$A/notes/Main 3.md"
run_sync "$A"
check "exit 0" [ "$RC" = 0 ]
check "'sync: ok' reported" out_has "sync: ok"
check "tracked 'notes/Main 2.md' modification pushed" sh -c "'$REAL_GIT' --git-dir='$R' show 'main:notes/Main 2.md' | grep -qx 'main two, edited'"
check "tracked 'Metrics/.../old name.jsonl' modification pushed" sh -c "'$REAL_GIT' --git-dir='$R' show 'main:Metrics/events/2026-11/old name.jsonl' | grep -qF '{\"old\":2}'"
check "tracked 'notes/Main 4.md' deletion pushed" sh -c "! '$REAL_GIT' --git-dir='$R' cat-file -e 'main:notes/Main 4.md' 2>/dev/null"
check "already-tracked .icloud file modification not refused" sh -c "'$REAL_GIT' --git-dir='$R' show 'main:notes/.tracked.md.icloud' | grep -qx edited"
check "NEW 'notes/Main 3.md' refused" grep -qxF "sync: REFUSED iCloud copy: notes/Main 3.md" "$OUT"
check "NEW 'notes/Main 3.md' not on remote" sh -c "! '$REAL_GIT' --git-dir='$R' cat-file -e 'main:notes/Main 3.md' 2>/dev/null"
check "only one REFUSED line" [ "$(grep -c '^sync: REFUSED' "$OUT")" = 1 ]
check "lock released" no_lock "$A"
[ "$RC" = 0 ] || show_out

# ---------------------------------------------------------------------------
SCEN="9 operation in progress"
setup s9
b_commit_push notes/shared.md "bob"
echo "alice" >"$A/notes/shared.md"
G -C "$A" commit -q -am "alice manual"
G -C "$A" pull -q --rebase --no-autostash >/dev/null 2>&1
check "precondition: rebase in progress" [ -d "$(gitdir_of "$A")/rebase-merge" ]
echo "new" >"$A/notes/untracked-new.md"
snap() { (G -C "$A" rev-parse HEAD; G -C "$A" ls-files -s; G -C "$A" status --porcelain; ls "$(gitdir_of "$A")/rebase-merge") 2>&1 | cksum; }
before=$(snap)
rbefore=$(remote_head)
run_sync "$A"
check "rebase: exit 1" [ "$RC" = 1 ]
check "rebase: 'sync: FAILED preflight' reported" out_has "sync: FAILED preflight: rebase-merge"
check "rebase: nothing changed" [ "$(snap)" = "$before" ]
check "rebase: remote unchanged" [ "$(remote_head)" = "$rbefore" ]
check "rebase: lock released" no_lock "$A"
G -C "$A" rebase --abort
setup s9m
b_commit_push notes/shared.md "bob"
echo "alice" >"$A/notes/shared.md"
G -C "$A" commit -q -am "alice manual"
G -C "$A" fetch -q
G -C "$A" merge -q origin/main >/dev/null 2>&1
check "precondition: merge in progress" [ -f "$(gitdir_of "$A")/MERGE_HEAD" ]
snap() { (G -C "$A" rev-parse HEAD; G -C "$A" ls-files -s; G -C "$A" status --porcelain) 2>&1 | cksum; }
before=$(snap)
run_sync "$A"
check "merge: exit 1" [ "$RC" = 1 ]
check "merge: 'sync: FAILED preflight' reported" out_has "sync: FAILED preflight: MERGE_HEAD"
check "merge: nothing changed" [ "$(snap)" = "$before" ]
check "merge: lock released" no_lock "$A"

# ---------------------------------------------------------------------------
SCEN="10 commit rejected by hook"
setup s10
b_commit_push notes/bob10.md "bob"
printf '#!/bin/sh\necho "hook: rejecting" >&2\nexit 1\n' >"$(gitdir_of "$A")/hooks/pre-commit"
chmod +x "$(gitdir_of "$A")/hooks/pre-commit"
echo x >"$A/notes/s10.md"
hb=$(G -C "$A" rev-parse HEAD)
rb=$(remote_head)
run_sync "$A"
check "exit 1" [ "$RC" = 1 ]
check "'sync: FAILED commit' reported" out_has "sync: FAILED commit:"
check "no pull happened (HEAD unchanged)" [ "$(G -C "$A" rev-parse HEAD)" = "$hb" ]
check "no push happened" [ "$(remote_head)" = "$rb" ]
check "lock released" no_lock "$A"

SCEN="10b pull fails (remote unreachable)"
setup s10b
G -C "$A" remote set-url origin "$T/does-not-exist.git"
echo x >"$A/notes/s10b.md"
run_sync "$A"
check "exit 1" [ "$RC" = 1 ]
check "'sync: FAILED pull' reported" out_has "sync: FAILED pull:"
check "local commit kept" G -C "$A" cat-file -e HEAD:notes/s10b.md
check "no rebase in progress" no_rebase "$A"
check "lock released" no_lock "$A"

SCEN="10c separate git dir (Mac layout)"
T="$ROOT/s10c"
mkdir -p "$T"
G clone -q --separate-git-dir="$T/outside-gitdir" "$ROOT/s1/remote.git" "$T/C" 2>/dev/null
R="$ROOT/s1/remote.git"
OUT="$T/out.txt"
cfg "$T/C" carol
check "precondition: .git is a pointer file" [ -f "$T/C/.git" ]
mkdir "$T/outside-gitdir/exo.lock.d"
echo "$$ $(now) harness" >"$T/outside-gitdir/exo.lock.d/owner"
echo x >"$T/C/notes/carol.md"
run_sync "$T/C" EXO_LOCK_TIMEOUT=1
check "lock looked up in the outside git dir (exit 75)" [ "$RC" = 75 ]
rm -rf "$T/outside-gitdir/exo.lock.d"
run_sync "$T/C"
check "sync ok with separate git dir" [ "$RC" = 0 ]
check "change pushed" remote_has notes/carol.md
check "lock released" no_lock "$T/C"
check "no lock dir in work tree" [ ! -e "$T/C/exo.lock.d" ]

# ---------------------------------------------------------------------------
SCEN="11 concurrent runs"
setup s11
ok_rounds=0
for round in 1 2 3 4 5; do
	echo "round $round" >>"$A/notes/s11.md"
	(cd "$A" && ./sync.sh) >"$T/c1.$round" 2>&1 &
	p1=$!
	(cd "$A" && ./sync.sh) >"$T/c2.$round" 2>&1 &
	p2=$!
	echo "round $round b" >>"$A/notes/s11-b.md"
	wait "$p1"
	r1=$?
	wait "$p2"
	r2=$?
	if [ "$r1" = 0 ] && [ "$r2" = 0 ] && ! grep -q 'index.lock' "$T/c1.$round" "$T/c2.$round"; then
		ok_rounds=$((ok_rounds + 1))
	else
		echo "    round $round: rc $r1/$r2"
		sed 's/^/    | /' "$T/c1.$round" "$T/c2.$round"
	fi
done
check "5 rounds of two simultaneous runs: all exit 0, no index.lock error" [ "$ok_rounds" = 5 ]
check "one run waited for the other at least once" sh -c "cat '$T'/c?.* | grep -q 'lock acquired after waiting'"
(cd "$A" && ./sync.sh) >"$OUT" 2>&1
check "final state pushed" sh -c "'$REAL_GIT' --git-dir='$R' show main:notes/s11.md | grep -qx 'round 5'"
check "lock released" no_lock "$A"

# ---------------------------------------------------------------------------
SCEN="13 old cron layout (log appended to tracked .sync.log)"
setup s13
echo "old log line" >"$A/.sync.log"
G -C "$A" add -A
G -C "$A" commit -q -m "track .sync.log"
G -C "$A" push -q 2>/dev/null
G -C "$B" pull -q --rebase 2>/dev/null
LOG="$A/.sync.log"
echo "first" >"$A/notes/s13.md"
(cd / && "$A/sync.sh" >>"$LOG" 2>&1)
RC=$?
check "run 1: exit 0" [ "$RC" = 0 ]
check "run 1: change pushed" remote_has notes/s13.md
check "run 1: log has the run's start line" grep -q '^sync: start ' "$LOG"
check "run 1: log has 'sync: ok'" grep -q '^sync: ok ' "$LOG"
check "run 1: log has git's own output (push)" grep -q 'main -> main' "$LOG"
check "run 1: ordering kept (old line, start, ..., ok last)" sh -c "head -n 1 '$LOG' | grep -qx 'old log line' && sed -n 2p '$LOG' | grep -q '^sync: start ' && tail -n 1 '$LOG' | grep -q '^sync: ok '"
check "run 1: only the log is dirty afterwards" [ "$(G -C "$A" status --porcelain)" = " M .sync.log" ]
check "run 1: no temp file left" no_tmp
(cd "$B" && ./sync.sh) >"$OUT" 2>&1
check "B receives the change" [ -f "$B/notes/s13.md" ]
ok1=$(grep -c '^sync: ok ' "$LOG")
(cd / && "$A/sync.sh" >>"$LOG" 2>&1)
RC=$?
check "run 2: exit 0" [ "$RC" = 0 ]
check "run 2: committed run 1's log" sh -c "'$REAL_GIT' --git-dir='$R' show main:.sync.log | grep -q '^sync: ok '"
check "run 2: appended its own ok line" [ "$(grep -c '^sync: ok ' "$LOG")" = $((ok1 + 1)) ]
b_commit_push notes/bob13.md "bob moved the remote"
echo "third" >"$A/notes/s13c.md"
(cd / && "$A/sync.sh" >>"$LOG" 2>&1)
RC=$?
check "run 3 (remote moved, real rebase): exit 0" [ "$RC" = 0 ]
check "run 3: bob's commit pulled" [ -f "$A/notes/bob13.md" ]
check "run 3: A's change pushed" remote_has notes/s13c.md
check "run 3: rebased onto bob's commit (linear)" sh -c "[ \"\$('$REAL_GIT' -C '$A' log -1 --format=%s HEAD~1)\" = 'bob: notes/bob13.md' ] && [ \"\$('$REAL_GIT' -C '$A' rev-list --merges --count HEAD)\" = 0 ]"
check "run 3: log ends with 'sync: ok'" last_is "$LOG" "sync: ok "
check "no temp file left" no_tmp
check "lock released" no_lock "$A"
[ "$RC" = 0 ] || tail -n 30 "$LOG" | sed 's/^/    | /'

SCEN="14 terminal: output streams"
setup s14
L=$(lock_of "$A")
echo "x" >"$A/notes/s14.md"
sh -c 'mkdir "$1" && echo "$$ $(date +%s) holder" >"$1/owner"; sleep 3; rm -f "$1/owner"; rmdir "$1"' _ "$L" &
HOLDER=$!
while [ ! -f "$L/owner" ]; do sleep 0.1; done
TS="$T/typescript"
if script -V >/dev/null 2>&1 || script --version >/dev/null 2>&1; then
	(cd "$A" && script -q -e -c "/bin/bash ./sync.sh" /dev/null </dev/null >"$TS" 2>&1) &
else
	(cd "$A" && script -q /dev/null /bin/bash ./sync.sh </dev/null >"$TS" 2>&1) &
fi
SP=$!
sleep 1.5
check "waiting line visible while the run is still in progress" grep -q 'sync: waiting for lock' "$TS"
check "no temp buffer used on a terminal" no_tmp
wait "$SP"
wait "$HOLDER"
check "run finished ok" grep -q 'sync: ok' "$TS"
check "change pushed" remote_has notes/s14.md
check "lock released" no_lock "$A"

# ---------------------------------------------------------------------------
SCEN="15 network options given to git"
setup s15
REC="$T/rec.txt"
SH="$ROOT/s2/shim"
EXP_SSH="ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4"
EXP_C="-c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30"
echo x >"$A/notes/s15.md"
rm -f "$SH/count" "$SH/pushlog"
run_sync "$A" PATH="$SH:$PATH" SHIM_DIR="$SH" SHIM_B="$B" SHIM_COMPETE=0 SHIM_REC="$REC"
check "run ok" [ "$RC" = 0 ]
check "pull saw default GIT_SSH_COMMAND" grep -qxF "pull|GIT_SSH_COMMAND=$EXP_SSH|ARGS=$EXP_C pull --rebase --no-autostash" "$REC"
check "push saw default GIT_SSH_COMMAND and http options" grep -qxF "push|GIT_SSH_COMMAND=$EXP_SSH|ARGS=$EXP_C push" "$REC"
rm -f "$REC" "$SH/count" "$SH/pushlog"
echo y >"$A/notes/s15b.md"
run_sync "$A" PATH="$SH:$PATH" SHIM_DIR="$SH" SHIM_B="$B" SHIM_COMPETE=1 SHIM_REC="$REC"
check "retry path ok" [ "$RC" = 0 ]
check "retry path: 2 pulls and 2 pushes, all with http options and default ssh" sh -c "[ \$(grep -c '^pull|GIT_SSH_COMMAND=$EXP_SSH|ARGS=$EXP_C pull --rebase --no-autostash\$' '$REC') = 2 ] && [ \$(grep -c '^push|GIT_SSH_COMMAND=$EXP_SSH|ARGS=$EXP_C push\$' '$REC') = 2 ]"
rm -f "$REC" "$SH/count" "$SH/pushlog"
echo z >"$A/notes/s15c.md"
run_sync "$A" PATH="$SH:$PATH" SHIM_DIR="$SH" SHIM_B="$B" SHIM_COMPETE=0 SHIM_REC="$REC" GIT_SSH_COMMAND="my-ssh -i 'key file' -p 2222"
check "user GIT_SSH_COMMAND passed through unchanged (pull)" grep -qxF "pull|GIT_SSH_COMMAND=my-ssh -i 'key file' -p 2222|ARGS=$EXP_C pull --rebase --no-autostash" "$REC"
check "user GIT_SSH_COMMAND passed through unchanged (push)" grep -qxF "push|GIT_SSH_COMMAND=my-ssh -i 'key file' -p 2222|ARGS=$EXP_C push" "$REC"
rm -f "$REC" "$SH/count" "$SH/pushlog"
G -C "$A" config core.sshCommand "ssh -F /dev/null"
run_sync "$A" PATH="$SH:$PATH" SHIM_DIR="$SH" SHIM_B="$B" SHIM_COMPETE=0 SHIM_REC="$REC"
check "core.sshCommand set: GIT_SSH_COMMAND not exported" grep -qxF "pull|GIT_SSH_COMMAND=<unset>|ARGS=$EXP_C pull --rebase --no-autostash" "$REC"
G -C "$A" config --unset core.sshCommand
rm -f "$REC" "$SH/count" "$SH/pushlog"
run_sync "$A" PATH="$SH:$PATH" SHIM_DIR="$SH" SHIM_B="$B" SHIM_COMPETE=0 SHIM_REC="$REC" GIT_SSH=/usr/bin/ssh
check "GIT_SSH set: GIT_SSH_COMMAND not exported" grep -qxF "pull|GIT_SSH_COMMAND=<unset>|ARGS=$EXP_C pull --rebase --no-autostash" "$REC"
check "lock released" no_lock "$A"

SCEN="16 stalled remote releases the lock"
# A local TCP listener that accepts connections and never says a word.
PORTF="$ROOT/silent.port"
python3 -c '
import socket, sys, time
s = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen(16)
open(sys.argv[1], "w").write(str(s.getsockname()[1]))
held = []
while True:
    c, _ = s.accept(); held.append(c)
' "$PORTF" &
SILENT=$!
while [ ! -s "$PORTF" ]; do sleep 0.1; done
PORT=$(cat "$PORTF")
timed_run() { # timed_run <clone> <limit-seconds> [VAR=value ...]; sets RC and ELAPSED
	local c=$1 lim=$2
	shift 2
	t0=$(now)
	(cd "$c" && exec env "$@" /bin/bash ./sync.sh) >"$OUT" 2>&1 &
	local sp=$!
	(sleep "$lim"; kill -TERM "$sp" 2>/dev/null) &
	local wd=$!
	wait "$sp"
	RC=$?
	kill "$wd" 2>/dev/null
	wait "$wd" 2>/dev/null
	ELAPSED=$(($(now) - t0))
}
for proto in ssh http; do
	setup "s16-$proto"
	if [ "$proto" = ssh ]; then
		G -C "$A" remote set-url origin "ssh://git@127.0.0.1:$PORT/remote.git"
	else
		G -C "$A" remote set-url origin "http://127.0.0.1:$PORT/remote.git"
	fi
	echo x >"$A/notes/s16.md"
	timed_run "$A" 120 HOME="$T"
	check "$proto: run ends by itself (not killed by the 120s watchdog)" [ "$RC" != 143 ]
	check "$proto: 'sync: FAILED pull' reported" out_has "sync: FAILED pull:"
	check "$proto: exit 1" [ "$RC" = 1 ]
	check "$proto: bounded time (${ELAPSED}s <= 60s)" [ "$ELAPSED" -le 60 ]
	check "$proto: lock released" no_lock "$A"
	check "$proto: local commit kept" G -C "$A" cat-file -e HEAD:notes/s16.md
	[ "$RC" = 1 ] || show_out
done
kill "$SILENT" 2>/dev/null
wait "$SILENT" 2>/dev/null

# ---------------------------------------------------------------------------
SCEN="12 lock gone everywhere"
leftover=$(find "$ROOT" -name 'exo.lock.d*' -prune 2>/dev/null)
check "no exo.lock.d or stale tomb left in any test repo" [ -z "$leftover" ]
check "no sync.sh temp buffer left in TMPDIR" no_tmp
[ -z "$leftover" ] || echo "$leftover"

echo
echo "TOTAL: $PASSES passed, $FAILS failed"
[ "$FAILS" = 0 ]
