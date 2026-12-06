#!/bin/bash
# sync.sh - scheduled vault sync: commit local changes, pull --rebase, push.
#
# Runs unattended (hourly cron on the agent host). Output goes to stdout only;
# the cron entry should redirect it to a log OUTSIDE the repository. When stdout
# is not a terminal, all output (including git's) is buffered in a temp file
# under ${TMPDIR:-/tmp} and emitted in one go after the last git operation and
# after the lock is released, so even a log redirected into the work tree (the
# old cron layout with a tracked .sync.log) cannot dirty the tree mid-run.
#
# Status lines (grep these):
#   sync: ok ...                      success                        exit 0
#   sync: REFUSED iCloud copy: <path> one per NEW iCloud artefact left out (run continues)
#   sync: CONFLICT ...                rebase conflict, aborted       exit 1
#   sync: FAILED <stage>: <reason>    any other failure              exit 1
#   sync: LOCKED by pid <pid> (<name>) since <time>   lock timeout   exit 75
#
# Lock protocol (shared with the exo CLI - keep identical):
#   lock dir  <git-dir>/exo.lock.d, taken with plain mkdir
#   owner     <lock>/owner = "<pid> <epoch-seconds-at-acquire> <name>"
#   wait      poll ~1 s up to EXO_LOCK_TIMEOUT seconds (default 300)
#   stale     age >= EXO_LOCK_STALE_SECONDS (default 600) AND the owner is not
#             running (kill -0 <pid> fails AND ps -p <pid> finds nothing);
#             no/unreadable owner file => owner not running, age from dir mtime
#   break     mv lock -> lock.stale.<mypid>; re-read owner; if changed, put it back
#
# Network: ssh fails fast (BatchMode, ConnectTimeout, ServerAlive) unless the user
# chose an ssh command; http(s) aborts after 30 s below 1000 B/s. A stalled
# connection therefore cannot hold the shared lock indefinitely.
#
# Never uses --autostash, git stash, reset --hard, git clean or force pushes.

export GIT_TERMINAL_PROMPT=0
export GIT_EDITOR=:
export GIT_MERGE_AUTOEDIT=no

SYNC_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4"
NET_OPTS="-c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30"

LOCK_NAME="sync.sh"
LOCK_DIR=""
LOCK_LINE=""
LOCK_OWNED=0
GIT_DIR_ABS=""
OUT_BUF=""

say() { printf 'sync: %s\n' "$*"; }

fail() {
	local stage=$1
	shift
	say "FAILED $stage: $*"
	exit 1
}

utc_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

epoch_to_utc() {
	if date --version >/dev/null 2>&1; then
		date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null && return 0
	else
		date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null && return 0
	fi
	printf 'epoch %s\n' "$1"
}

is_uint() { case $1 in '' | *[!0-9]*) return 1 ;; esac; return 0; }

# ---------------------------------------------------------------- output ----

# Buffer all output when stdout is not a terminal; fall back to streaming.
start_buffering() {
	[ -t 1 ] && return 0
	OUT_BUF=$(mktemp "${TMPDIR:-/tmp}/sync.sh.XXXXXX" 2>/dev/null) || OUT_BUF=""
	if [ -z "$OUT_BUF" ] || ! exec 3>&1 4>&2; then
		OUT_BUF=""
		return 0
	fi
	if ! exec >"$OUT_BUF" 2>&1; then
		exec 1>&3 2>&4
		rm -f "$OUT_BUF"
		OUT_BUF=""
	fi
}

# shellcheck disable=SC2329  # called from on_exit (EXIT trap)
flush_output() {
	[ -n "$OUT_BUF" ] || return 0
	exec 1>&3 2>&3 3>&- 4>&-
	cat "$OUT_BUF"
	rm -f "$OUT_BUF"
	OUT_BUF=""
}

# shellcheck disable=SC2329  # invoked from the EXIT trap
on_exit() {
	release_lock
	flush_output
}

# ---------------------------------------------------------------- lock ----

# shellcheck disable=SC2329  # called from on_exit (EXIT trap)
release_lock() {
	[ "$LOCK_OWNED" = 1 ] || return 0
	LOCK_OWNED=0
	local cur
	cur=$(cat "$LOCK_DIR/owner" 2>/dev/null)
	if [ -n "$cur" ] && [ "$cur" != "$LOCK_LINE" ]; then
		say "warning: lock $LOCK_DIR now belongs to '$cur'; not removing it"
		return 0
	fi
	rm -f "$LOCK_DIR/owner"
	rmdir "$LOCK_DIR" 2>/dev/null || say "warning: could not remove lock $LOCK_DIR"
}

# Sets O_PID O_EPOCH O_NAME O_VALID from an owner line.
parse_owner() {
	O_PID="" O_EPOCH="" O_NAME="" O_VALID=0
	read -r O_PID O_EPOCH O_NAME <<EOF
$1
EOF
	case $O_PID in [1-9]*) ;; *) O_PID="" ;; esac
	if is_uint "$O_PID" && is_uint "$O_EPOCH"; then O_VALID=1; fi
}

owner_running() {
	[ "$O_VALID" = 1 ] || return 1
	[ "$O_PID" = "$$" ] && return 1 # a recycled pid that happens to be ours
	# kill -0 fails with EPERM for another user's live process; ps -p sees it.
	kill -0 "$O_PID" 2>/dev/null || ps -p "$O_PID" >/dev/null 2>&1
}

lock_old() {
	local stale=$1 now
	if [ "$O_VALID" = 1 ]; then
		now=$(date +%s)
		[ $((now - O_EPOCH)) -ge "$stale" ]
	else
		local mins=$((stale / 60))
		[ "$mins" -ge 1 ] || mins=1
		[ -n "$(find "$LOCK_DIR" -maxdepth 0 -mmin +"$mins" 2>/dev/null)" ]
	fi
}

describe_owner() {
	if [ "$O_VALID" = 1 ]; then
		printf 'pid %s (%s) since %s' "$O_PID" "${O_NAME:-unknown}" "$(epoch_to_utc "$O_EPOCH")"
	else
		printf 'pid unknown (no readable owner file) since unknown'
	fi
}

# Returns 0 to retry acquiring at once, 1 to wait before retrying.
break_stale() {
	local seen=$1 tomb="$LOCK_DIR.stale.$$" now_line
	rm -rf "$tomb" 2>/dev/null
	if ! mv "$LOCK_DIR" "$tomb" 2>/dev/null; then
		[ -e "$LOCK_DIR" ] && return 1
		return 0 # someone else broke or released it first
	fi
	now_line=$(cat "$tomb/owner" 2>/dev/null)
	if [ "$now_line" != "$seen" ]; then
		# We moved a lock that someone took after we looked: put it back.
		if [ ! -e "$LOCK_DIR" ] && mv "$tomb" "$LOCK_DIR" 2>/dev/null; then
			return 0
		fi
		say "warning: moved a live lock ($now_line) to $tomb and could not restore it"
		return 1
	fi
	rm -rf "$tomb"
	say "broke stale lock: $(describe_owner)"
	return 0
}

acquire_lock() {
	local timeout=${EXO_LOCK_TIMEOUT:-300} stale=${EXO_LOCK_STALE_SECONDS:-600}
	local deadline line polls=0 announced=0
	is_uint "$timeout" || timeout=300
	is_uint "$stale" || stale=600
	LOCK_DIR="$GIT_DIR_ABS/exo.lock.d"
	deadline=$(($(date +%s) + timeout))
	while :; do
		if mkdir "$LOCK_DIR" 2>/dev/null; then
			LOCK_OWNED=1
			LOCK_LINE="$$ $(date +%s) $LOCK_NAME"
			if printf '%s\n' "$LOCK_LINE" >"$LOCK_DIR/owner" 2>/dev/null; then
				[ "$polls" -gt 0 ] && say "lock acquired after waiting ${polls}s"
				return 0
			fi
			LOCK_OWNED=0
			if [ -e "$LOCK_DIR" ]; then
				rmdir "$LOCK_DIR" 2>/dev/null
				fail lock "cannot write $LOCK_DIR/owner"
			fi
			continue # our fresh dir was moved away by a racing breaker; retry
		fi
		line=$(cat "$LOCK_DIR/owner" 2>/dev/null)
		parse_owner "$line"
		if ! owner_running && lock_old "$stale"; then
			break_stale "$line" && continue
		fi
		if [ "$(date +%s)" -ge "$deadline" ]; then
			parse_owner "$(cat "$LOCK_DIR/owner" 2>/dev/null)"
			say "LOCKED by $(describe_owner); gave up after ${timeout}s"
			exit 75
		fi
		# Announce once; skip a first look that fell between mkdir and the owner write.
		if [ "$announced" = 0 ] && { [ "$O_VALID" = 1 ] || [ "$polls" -ge 1 ]; }; then
			say "waiting for lock held by $(describe_owner)"
			announced=1
		fi
		polls=$((polls + 1))
		sleep 1
	done
}

# ------------------------------------------------------------ git helpers ----

op_in_progress() {
	local f
	for f in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD; do
		if [ -e "$GIT_DIR_ABS/$f" ]; then
			printf '%s' "$f"
			return 0
		fi
	done
	return 1
}

rebase_in_progress() {
	[ -e "$GIT_DIR_ABS/rebase-merge" ] || [ -e "$GIT_DIR_ABS/rebase-apply" ]
}

# Unstage one path (index only). Fails the run if it stays staged.
unstage() {
	GIT_LITERAL_PATHSPECS=1 git reset -q -- "$1" >/dev/null 2>&1 ||
		GIT_LITERAL_PATHSPECS=1 git rm -q --cached -- "$1" >/dev/null 2>&1
	GIT_LITERAL_PATHSPECS=1 git diff --cached --quiet -- "$1" ||
		fail stage "could not unstage iCloud artefact: $1"
}

file_known() { # on disk as a file, or in the index
	[ -f "$1" ] || git cat-file -e ":0:$1" 2>/dev/null
}

ICLOUD_COPY_RE='^(.+) ([1-9][0-9]*)(\.[^.]+)?$'

is_icloud_artefact() {
	local p=$1 base dir stem num ext
	base=${p##*/}
	dir=""
	case $p in */*) dir="${p%/*}/" ;; esac
	case $base in .?*.icloud) return 0 ;; esac
	case $p in Metrics/* | Plan/tracker/*) case $base in *' '*) return 0 ;; esac ;; esac
	if [[ $base =~ $ICLOUD_COPY_RE ]]; then
		stem=${BASH_REMATCH[1]}
		num=${BASH_REMATCH[2]}
		ext=${BASH_REMATCH[3]}
		if [ "${#num}" -gt 1 ] || [ "$num" -ge 2 ]; then
			file_known "$dir$stem$ext" && return 0
		fi
	fi
	return 1
}

REFUSED=0

refuse_icloud_artefacts() {
	local p dir base i n
	local -a paths
	# 1. Deletions of files iCloud evicted (placeholder .<name>.icloud beside them).
	n=0
	while IFS= read -r -d '' p; do
		paths[n]=$p
		n=$((n + 1))
	done < <(git diff --cached --name-only --no-renames -z --diff-filter=D)
	i=0
	while [ "$i" -lt "$n" ]; do
		p=${paths[i]}
		base=${p##*/}
		dir=""
		case $p in */*) dir="${p%/*}/" ;; esac
		if [ -e "$dir.$base.icloud" ]; then
			unstage "$p"
			say "REFUSED iCloud copy: $p (deletion of an evicted file, placeholder $dir.$base.icloud)"
			REFUSED=$((REFUSED + 1))
		fi
		i=$((i + 1))
	done
	# 2. Placeholders and conflict copies among NEW paths only. A conflict copy
	#    always appears as a new file; already-tracked paths (legitimate notes
	#    such as "Main 2.md" beside "Main.md") are never refused.
	paths=()
	n=0
	while IFS= read -r -d '' p; do
		paths[n]=$p
		n=$((n + 1))
	done < <(git diff --cached --name-only --no-renames -z --diff-filter=A)
	i=0
	while [ "$i" -lt "$n" ]; do
		p=${paths[i]}
		if is_icloud_artefact "$p"; then
			unstage "$p"
			say "REFUSED iCloud copy: $p"
			REFUSED=$((REFUSED + 1))
		fi
		i=$((i + 1))
	done
}

# git pull --rebase --no-autostash; on conflict abort and stop the run.
pull_rebase() {
	local rc conflicts="" p n=0
	# shellcheck disable=SC2086  # NET_OPTS is a fixed list of -c options
	git $NET_OPTS pull --rebase --no-autostash
	rc=$?
	if ! rebase_in_progress; then
		[ "$rc" = 0 ] || fail pull "git pull --rebase exited $rc; no rebase left in progress"
		return 0
	fi
	while IFS= read -r -d '' p; do
		conflicts="$conflicts${conflicts:+, }\"$p\""
		n=$((n + 1))
	done < <(git diff --name-only --diff-filter=U -z)
	if ! git rebase --abort; then
		fail pull "rebase stopped (exit $rc) and git rebase --abort failed; repository needs a human"
	fi
	if rebase_in_progress; then
		fail pull "rebase still in progress after --abort; repository needs a human"
	fi
	if [ "$n" -gt 0 ]; then
		say "CONFLICT in $n file(s): $conflicts; rebase aborted, local commits kept, nothing pushed"
		exit 1
	fi
	fail pull "rebase stopped (exit $rc) without conflicted files; aborted, local commits kept, nothing pushed"
}

# ------------------------------------------------------------------ main ----

main() {
	local src target script_dir top rc committed=0 retried=0 op notes=""
	exec 2>&1
	start_buffering
	trap on_exit EXIT
	trap 'exit 129' HUP
	trap 'exit 130' INT
	trap 'exit 143' TERM
	say "start $(utc_now) pid $$"

	# Locate the repository from this script's own location (follow file symlinks).
	src=${BASH_SOURCE[0]}
	while [ -L "$src" ]; do
		target=$(readlink "$src") || break
		case $target in
		/*) src=$target ;;
		*) src="$(dirname "$src")/$target" ;;
		esac
	done
	script_dir=$(cd -P "$(dirname "$src")" && pwd) || fail locate "cannot resolve directory of $src"
	top=$(git -C "$script_dir" rev-parse --show-toplevel 2>&1) || fail locate "$script_dir is not in a git work tree: $top"
	cd "$top" || fail locate "cannot cd to $top"
	GIT_DIR_ABS=$(git rev-parse --absolute-git-dir 2>&1) || fail locate "no git dir: $GIT_DIR_ABS"
	say "repo $top"

	# Fail fast on a stalled ssh connection, unless the user chose an ssh command
	# (GIT_SSH_COMMAND, GIT_SSH or core.sshCommand), which is left untouched.
	if [ -z "${GIT_SSH_COMMAND:-}" ] && [ -z "${GIT_SSH:-}" ] &&
		[ -z "$(git config --get core.sshCommand 2>/dev/null)" ]; then
		export GIT_SSH_COMMAND="$SYNC_SSH_COMMAND"
	fi

	acquire_lock

	# Refuse to touch an operation someone else left half-done.
	if op=$(op_in_progress); then
		fail preflight "$op present in $GIT_DIR_ABS (rebase/merge/cherry-pick in progress); finish or abort it by hand"
	fi
	if [ -n "$(git ls-files -u | head -n 1)" ]; then
		fail preflight "index has unmerged entries; resolve them by hand"
	fi
	git symbolic-ref -q HEAD >/dev/null || fail preflight "HEAD is detached"

	# Stage everything, then take iCloud artefacts back out.
	git add -A || fail stage "git add -A exited $?"
	refuse_icloud_artefacts

	git diff --cached --quiet
	rc=$?
	if [ "$rc" = 1 ]; then
		git -c core.quotePath=false commit -m "update" || fail commit "git commit exited $? (hook rejected it?); nothing pulled or pushed"
		committed=1
	elif [ "$rc" != 0 ]; then
		fail stage "git diff --cached exited $rc"
	fi

	# Anything still unstaged in tracked files (a refused iCloud change) would
	# make pull --rebase refuse; stop here with the local commit kept.
	if ! git diff --quiet; then
		local dirty="" p
		while IFS= read -r -d '' p; do
			dirty="$dirty${dirty:+, }\"$p\""
		done < <(git diff --name-only -z)
		fail pull "tracked files changed but left out of the commit: $dirty; local commit kept, not pulled or pushed"
	fi

	pull_rebase

	# shellcheck disable=SC2086  # NET_OPTS is a fixed list of -c options
	if ! git $NET_OPTS push; then
		say "push rejected; pulling again and retrying once"
		retried=1
		pull_rebase
		# shellcheck disable=SC2086
		git $NET_OPTS push || fail push "rejected again after a second pull; local commits kept"
	fi

	notes="nothing to commit"
	[ "$committed" = 1 ] && notes="committed"
	[ "$REFUSED" -gt 0 ] && notes="$notes; $REFUSED iCloud path(s) refused"
	[ "$retried" = 1 ] && notes="$notes; push retried"
	say "ok $(utc_now) ($notes)"
	exit 0
}

main "$@"
# shellcheck disable=SC2317  # reached only if main returns instead of exiting
exit $?
