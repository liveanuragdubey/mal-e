#!/bin/bash
# publish-rules.sh: publishes a Firebase app's Firestore security rules and indexes as they are in the
# commit that is live on Vercel (.vibe/ship.json "commit"), never from the working tree. macOS bash 3.2 safe.
# Run right after tools/deploy-vercel.sh:  tools/publish-rules.sh [app-dir] [--project <id>] [options]
#
# Order: approval -> project -> live commit -> rule files at that commit -> working tree matches them ->
#        CLI sign-in -> rules tests -> temp folder with the files -> firebase deploy --only firestore:... ->
#        "rules" in ship.json.
# The deploy approval covers this step: the rules ship with the app (his standing answer, 8 Dec 2026).
# The Firebase CLI prints the signed-in account's address on some lines: every printed line holding an
# "@" is dropped. No other Firebase command is run against a live project. The kit's tests
# (test-ship.mjs) run this against a fake npx and npm only.
set -u

V_DEFAULT="15.38.1"   # firebase-tools, pinned: the version that published Mal-E's rules on 8 Dec 2026

usage() {
  cat <<'EOF'
publish-rules.sh [app-dir] [options]

  app-dir            the app folder (default: current folder)
  --project <id>     the Firebase project id (default: "projects.default" in the app's .firebaserc)
  --commit <rev>     publish the rule files of this commit (default: "commit" in .vibe/ship.json,
                     the commit live on Vercel)
  --tests <command>  the rules tests that must pass first (default: npm run test:rules)
  --approved         publish without .vibe/deploy-approval.json (only after the owner said yes)
  --dry-run          everything up to the publish, then Firebase's own deploy --dry-run, which checks
                     that the rules compile and changes nothing
  -h, --help         this text

Reads the rule paths from the commit's firebase.json "firestore" entry when there is one, else
firestore.rules and firestore.indexes.json. Publishes the indexes only when that file is in the commit.
Refuses when the working tree's rule files differ from the commit's: the tests would check other rules.
Runs the tests through tools/heavy.sh when present. Writes "rules" into .vibe/ship.json.
Exit codes: 0 done, 1 failed (files, tests or publish), 2 bad arguments, 3 not approved,
            4 waiting for the owner: the Firebase CLI is not signed in on this Mac.
EOF
}

APP="" ; PROJECT="" ; COMMIT="" ; TESTS="" ; APPROVED=0 ; DRY=0
need() { [ -n "${2:-}" ] || { echo "rules: $1 needs a value (see --help)" >&2; exit 2; }; }
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --project) need "$1" "${2:-}"; PROJECT="$2"; shift ;;
    --commit) need "$1" "${2:-}"; COMMIT="$2"; shift ;;
    --tests) need "$1" "${2:-}"; TESTS="$2"; shift ;;
    --approved) APPROVED=1 ;;
    --dry-run) DRY=1 ;;
    -*) echo "rules: unknown option $1 (see --help)" >&2; exit 2 ;;
    *) if [ -z "$APP" ]; then APP="$1"; else echo "rules: one app folder only" >&2; exit 2; fi ;;
  esac
  shift
done
[ -z "$APP" ] && APP="$PWD"
case "$APP" in "~"*) APP="$HOME${APP#\~}" ;; esac
if [ ! -d "$APP" ]; then echo "rules: not a folder: $APP" >&2; exit 2; fi
APP="$(cd "$APP" && pwd)"
export PATH="$HOME/.local/bin:$PATH"
V="${FIREBASE_TOOLS_VERSION:-$V_DEFAULT}"

say() { echo "$*"; }
quiet() { grep -v "@"; }   # drops every line holding an address
for t in node git npx; do command -v "$t" >/dev/null 2>&1 || { say "rules: $t not found on PATH"; exit 1; }; done

# ---- 1. approval (the deploy approval covers the rules) ----
APPROVAL="$APP/.vibe/deploy-approval.json"
if [ $APPROVED -eq 0 ]; then
  if [ ! -f "$APPROVAL" ]; then
    say "rules: REFUSED. No owner approval for $APP."
    say "  The deploy approval (.vibe/deploy-approval.json, written after his yes at the gate) covers this publish."
    exit 3
  fi
  WHY="$(node -e '
    let a; try { a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch (e) { console.log("it is not readable JSON"); process.exit(1); }
    if (!a || typeof a !== "object" || Array.isArray(a)) { console.log("it is not a JSON object"); process.exit(1); }
    if (a.approved !== true) { console.log("\"approved\" is " + JSON.stringify(a.approved) + "; only the boolean true approves"); process.exit(1); }
  ' "$APPROVAL" 2>&1)"
  if [ $? -ne 0 ]; then say "rules: REFUSED. $APPROVAL does not approve: ${WHY:-unreadable}."; exit 3; fi
fi

# ---- 2. project ----
if [ -z "$PROJECT" ] && [ -f "$APP/.firebaserc" ]; then
  PROJECT="$(node -e 'try { const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); if (r.projects && typeof r.projects.default === "string") console.log(r.projects.default); } catch (e) {}' "$APP/.firebaserc")"
fi
if [ -z "$PROJECT" ]; then
  say "rules: no Firebase project named. Pass --project <id> (the projectId in the app's Firebase config),"
  say "  or write it as \"projects.default\" in the app's .firebaserc."
  exit 2
fi
case "$PROJECT" in *[!a-z0-9-]*) say "rules: \"$PROJECT\" is not a Firebase project id"; exit 2 ;; esac
case "$PROJECT" in demo-*) say "rules: $PROJECT is an emulator-only id (demo-...); name the live project"; exit 2 ;; esac

# ---- 3. the live commit ----
git -C "$APP" rev-parse --git-dir >/dev/null 2>&1 || { say "rules: $APP is not a git repository"; exit 1; }
SHIPF="$APP/.vibe/ship.json"
RECORD=""
if [ -z "$COMMIT" ]; then
  [ -f "$SHIPF" ] || { say "rules: no .vibe/ship.json, so no live commit. Deploy first (tools/deploy-vercel.sh) or pass --commit."; exit 1; }
  COMMIT="$(node -e 'try { const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); if (typeof s.commit === "string") console.log(s.commit); } catch (e) {}' "$SHIPF")"
  [ -n "$COMMIT" ] && [ "$COMMIT" != "none" ] || { say "rules: $SHIPF names no commit; pass --commit"; exit 1; }
  RECORD="$COMMIT"
fi
FULL="$(git -C "$APP" rev-parse --verify --quiet "$COMMIT^{commit}")" || { say "rules: $COMMIT is not a commit in $APP"; exit 1; }
SHORT="$(git -C "$APP" rev-parse --short "$FULL")"
[ -n "$RECORD" ] || RECORD="$SHORT"

# ---- 4. the rule files in that commit ----
RULES="firestore.rules"; INDEXES="firestore.indexes.json"
if git -C "$APP" cat-file -e "$FULL:firebase.json" 2>/dev/null; then
  PATHS="$(git -C "$APP" show "$FULL:firebase.json" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      let j; try { j = JSON.parse(s); } catch (e) { console.log("ERR"); console.log("firebase.json is not JSON"); return; }
      let f = j.firestore;
      if (Array.isArray(f)) {
        if (f.length !== 1 || (f[0].database && f[0].database !== "(default)")) { console.log("ERR"); console.log("firebase.json lists another Firestore database than the default one, which this script does not handle"); return; }
        f = f[0];
      }
      if (!f || typeof f !== "object") { console.log("NONE"); return; }
      console.log("OK"); console.log(f.rules || ""); console.log(f.indexes || "");
    });')"
  KIND="$(printf '%s\n' "$PATHS" | sed -n 1p)"
  case "$KIND" in
    ERR) say "rules: $(printf '%s\n' "$PATHS" | sed -n 2p)"; exit 2 ;;
    OK) R="$(printf '%s\n' "$PATHS" | sed -n 2p)"; RULES="${R:-firestore.rules}"; INDEXES="$(printf '%s\n' "$PATHS" | sed -n 3p)" ;;
  esac
fi
git -C "$APP" cat-file -e "$FULL:$RULES" 2>/dev/null || { say "rules: $RULES is not in commit $SHORT; nothing to publish"; exit 1; }
HAS_IDX=0
if [ -n "$INDEXES" ] && git -C "$APP" cat-file -e "$FULL:$INDEXES" 2>/dev/null; then HAS_IDX=1
else say "note: no ${INDEXES:-indexes file} in commit $SHORT; publishing the rules only"; fi

# ---- 5. the tests must check the same files ----
if [ $HAS_IDX -eq 1 ]; then git -C "$APP" diff --quiet "$FULL" -- "$RULES" "$INDEXES"; else git -C "$APP" diff --quiet "$FULL" -- "$RULES"; fi
if [ $? -ne 0 ]; then
  say "rules: REFUSED. The working tree's $RULES$([ $HAS_IDX -eq 1 ] && echo " or $INDEXES") differs from commit $SHORT, the one going out."
  say "  The rules tests run on the working tree, so they would check other rules. Publish after the next"
  say "  deploy, or from a clean checkout of $SHORT."
  exit 1
fi

# ---- 6. the CLI sign-in (an owner step, once per Mac) ----
CFG="${XDG_CONFIG_HOME:-$HOME/.config}/configstore/firebase-tools.json"
if [ -z "${FIREBASE_TOKEN:-}" ] && [ -z "${GOOGLE_APPLICATION_CREDENTIALS:-}" ] && ! grep -q '"refresh_token"' "$CFG" 2>/dev/null; then
  say "rules: WAITING FOR THE OWNER. The Firebase CLI is not signed in on this Mac."
  say "  His step, once per Mac (written out for him in references/first-run.md): in Terminal,"
  say "  NODE_OPTIONS=\"--no-network-family-autoselection --dns-result-order=ipv4first\" npx --yes firebase-tools@$V login"
  exit 4
fi

# ---- 7. the rules tests ----
if [ -z "$TESTS" ]; then
  if ! node -e 'const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(p.scripts && p.scripts["test:rules"] ? 0 : 1)' "$APP/package.json" 2>/dev/null; then
    say "rules: REFUSED. No rules tests: package.json has no \"test:rules\" script. A Firebase app in the kit"
    say "  tests its rules on the emulator before they go out; name the command with --tests."
    exit 2
  fi
  TESTS="npm run test:rules"
fi
say "tests: $TESTS"
if [ -x "$APP/tools/heavy.sh" ]; then
  (cd "$APP" && tools/heavy.sh /bin/sh -c "$TESTS") 2>&1 | quiet | tail -8
else
  (cd "$APP" && /bin/sh -c "$TESTS") 2>&1 | quiet | tail -8
fi
TRC=${PIPESTATUS[0]}
[ "$TRC" -eq 0 ] || { say "rules: the rules tests failed (exit $TRC); nothing was published"; exit 1; }

# ---- 8. stage the commit's files and publish ----
W="$(mktemp -d "${TMPDIR:-/tmp}/publish-rules.XXXXXX")" || { say "rules: cannot make a temp folder"; exit 1; }
trap 'rm -rf "$W"' EXIT
git -C "$APP" show "$FULL:$RULES" > "$W/firestore.rules" || { say "rules: cannot read $RULES at $SHORT"; exit 1; }
ONLY="firestore:rules"; FILES="$RULES"
if [ $HAS_IDX -eq 1 ]; then
  git -C "$APP" show "$FULL:$INDEXES" > "$W/firestore.indexes.json" || { say "rules: cannot read $INDEXES at $SHORT"; exit 1; }
  printf '{\n  "firestore": { "rules": "firestore.rules", "indexes": "firestore.indexes.json" }\n}\n' > "$W/firebase.json"
  ONLY="firestore:rules,firestore:indexes"; FILES="$RULES,$INDEXES"
else
  printf '{\n  "firestore": { "rules": "firestore.rules" }\n}\n' > "$W/firebase.json"
fi
DRYFLAG=""; [ $DRY -eq 1 ] && DRYFLAG="--dry-run"
say "+ npx --yes firebase-tools@$V deploy --only $ONLY --project $PROJECT --non-interactive $DRYFLAG  (commit $SHORT's files)"
(cd "$W" && NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--no-network-family-autoselection --dns-result-order=ipv4first" \
  npx --yes "firebase-tools@$V" deploy --only "$ONLY" --project "$PROJECT" --non-interactive $DRYFLAG) 2>&1 | quiet | tail -15
RC=${PIPESTATUS[0]}
if [ "$RC" -ne 0 ]; then
  say "rules: the publish failed (exit $RC). Rules and indexes are released one after the other: read the lines above."
  exit 1
fi
if [ $DRY -eq 1 ]; then say "dry run: Firebase checked the rules; nothing was published and ship.json is unchanged"; exit 0; fi

# ---- 9. record ----
mkdir -p "$APP/.vibe"
node -e '
  const fs = require("fs"); const [f, commit, project, files, tool] = process.argv.slice(1);
  let s = {}; try { s = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) {}
  const d = new Date(), o = -d.getTimezoneOffset(), p = (n) => String(Math.trunc(Math.abs(n))).padStart(2, "0");
  const time = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${o >= 0 ? "+" : "-"}${p(o / 60)}:${p(o % 60)}`;
  s.rules = { commit, project, time, files: files.split(","), tool };
  fs.writeFileSync(f, JSON.stringify(s, null, 1) + "\n");
' "$SHIPF" "$RECORD" "$PROJECT" "$FILES" "firebase-tools@$V" || say "rules: published, but .vibe/ship.json could not be updated"
say "published: $FILES of commit $RECORD to Firebase project $PROJECT"
say "next: vibe.py ledger add -C $APP --event rules commit=$RECORD project=$PROJECT"
