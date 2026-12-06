#!/bin/bash
# heavy.sh: run one heavy job (browser, build, ffmpeg) at a time on this Mac.
#
#   tools/heavy.sh <command> [args...]
#   tools/heavy.sh npm run build
#   tools/heavy.sh node tools/shot.mjs --dir dist --check
#
# Takes the machine-wide lock ~/.claude/vibe-app/heavy.lock (a folder with a "pid" file),
# waiting up to 3 minutes, then gives up with exit 75. A lock whose pid is dead is stale and
# is cleared. Runs the command under `caffeinate -i` so the Mac does not sleep, warns when
# memory pressure is high, and always releases the lock, also on Ctrl-C or kill.
# Exits with the command's own exit code.
#
# Env: VIBE_HEAVY_LOCK (lock path), VIBE_HEAVY_WAIT (seconds to wait, default 180),
#      VIBE_HEAVY_STALE (seconds after which a lock with no pid file counts as stale, default 1800).
# The command sees VIBE_HEAVY_HELD=1, so shot.mjs and e2e.mjs inside it do not wait for themselves,
# and a nested heavy.sh just runs its command.

if [ $# -eq 0 ] || [ "$1" = "--help" ] || [ "$1" = "-h" ]; then
  sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
  [ $# -eq 0 ] && exit 2 || exit 0
fi

if [ "${VIBE_HEAVY_HELD:-}" = "1" ]; then
  exec "$@"
fi

LOCK="${VIBE_HEAVY_LOCK:-$HOME/.claude/vibe-app/heavy.lock}"
WAIT="${VIBE_HEAVY_WAIT:-180}"
STALE="${VIBE_HEAVY_STALE:-1800}"
mkdir -p "$(dirname "$LOCK")" || { echo "heavy.sh: cannot create $(dirname "$LOCK")" >&2; exit 1; }

holder() {
  if [ -f "$LOCK/pid" ]; then
    local p; p=$(cat "$LOCK/pid" 2>/dev/null)
    local c; c=$(cat "$LOCK/cmd" 2>/dev/null | cut -c1-80)
    echo "pid $p${c:+ \"$c\"}"
  else
    echo "another session (no pid file)"
  fi
}

# Clearing a stale lock must be atomic: two waiters can read the same dead pid, and the slower one
# must not then remove the lock the faster one has just taken. So a waiter first takes a second,
# short-lived lock ($LOCK.takeover), looks again under it, and clears the lock only if it is still the
# same stale one. Only a takeover holder ever removes someone else's lock, and a dead lock cannot
# change under it. A takeover lock older than 60 s (its holder died in those few milliseconds) is
# removed; in that double fault alone the old race can come back.
clear_stale() { # clear_stale <pid seen, or "nopid">
  if ! mkdir "$LOCK.takeover" 2>/dev/null; then
    local tage=$(( $(date +%s) - $(stat -f %m "$LOCK.takeover" 2>/dev/null || date +%s) ))
    [ "$tage" -gt 60 ] && rmdir "$LOCK.takeover" 2>/dev/null
    return 1
  fi
  local cleared=1 now
  if [ "$1" = "nopid" ]; then
    if [ -d "$LOCK" ] && [ ! -f "$LOCK/pid" ]; then
      local age=$(( $(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || date +%s) ))
      if [ "$age" -gt "$STALE" ]; then rm -rf "$LOCK"; cleared=0; fi
    fi
  else
    now=$(cat "$LOCK/pid" 2>/dev/null)
    if [ -n "$now" ] && [ "$now" = "$1" ] && ! kill -0 "$now" 2>/dev/null; then rm -rf "$LOCK"; cleared=0; fi
  fi
  rmdir "$LOCK.takeover" 2>/dev/null
  return $cleared
}

waited=0
told=0
while true; do
  if mkdir "$LOCK" 2>/dev/null; then
    break
  fi
  # stale: the owner is gone
  if [ -f "$LOCK/pid" ]; then
    owner=$(cat "$LOCK/pid" 2>/dev/null)
    if [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; then
      if clear_stale "$owner"; then echo "heavy.sh: cleared a stale lock left by pid $owner" >&2; fi
      continue
    fi
  else
    # a bare mkdir lock: stale only when old
    age=$(( $(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || date +%s) ))
    if [ "$age" -gt "$STALE" ]; then
      if clear_stale nopid; then echo "heavy.sh: cleared a lock with no pid file, ${age}s old" >&2; fi
      continue
    fi
  fi
  if [ "$waited" -ge "$WAIT" ]; then
    echo "heavy.sh: gave up after ${WAIT}s; the heavy-job lock is held by $(holder) ($LOCK)" >&2
    exit 75
  fi
  if [ "$told" -eq 0 ]; then
    echo "heavy.sh: waiting for the heavy-job lock, held by $(holder)" >&2
    told=1
  fi
  sleep 5
  waited=$((waited + 5))
  if [ $((waited % 60)) -eq 0 ]; then echo "heavy.sh: still waiting (${waited}s)" >&2; fi
done

echo $$ > "$LOCK/pid"
printf '%s ' "$@" | cut -c1-300 > "$LOCK/cmd"

child=""
release() {
  if [ "$(cat "$LOCK/pid" 2>/dev/null)" = "$$" ]; then rm -rf "$LOCK"; fi
}
on_signal() {
  [ -n "$child" ] && kill -TERM "$child" 2>/dev/null
  wait "$child" 2>/dev/null
  release
  exit "$1"
}
trap release EXIT
trap 'on_signal 130' INT
trap 'on_signal 143' TERM
trap 'on_signal 129' HUP

# memory pressure: 1 normal, 2 warning, 4 critical
level=$(sysctl -n kern.memorystatus_vm_pressure_level 2>/dev/null || echo 1)
if [ "${level:-1}" -ge 2 ] 2>/dev/null; then
  free=$(memory_pressure -Q 2>/dev/null | awk -F': ' '/percentage/{print $2}')
  echo "heavy.sh: warning, memory pressure is high (level $level${free:+, $free free}). Close other heavy apps; this job may be slow." >&2
fi

export VIBE_HEAVY_HELD=1
# The command runs in the background so signals reach the trap at once; stdin is passed through.
"$@" <&0 &
child=$!
if command -v caffeinate >/dev/null 2>&1; then caffeinate -i -w "$child" >/dev/null 2>&1 & fi
wait "$child"
status=$?
exit $status
