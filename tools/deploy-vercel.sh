#!/bin/bash
# deploy-vercel.sh: puts an app's built site on Vercel as a production deploy. macOS bash 3.2 safe.
# Run from the app folder or pass it: tools/deploy-vercel.sh [app-dir] [options]   (--help for all)
#
# Order: approval -> build -> stage -> preflight -> link (first time) -> deploy --prod -> ship.json -> QR.
# Only the staged copy is uploaded: a temp folder holding the site files and nothing else, so .vibe/,
# docs/, source, CLAUDE.md and .env files never leave the Mac. Preflight checks that exact copy.
# The real upload path (project inspect/add, link, deploy, alias lookup) is untested: the kit's tests
# (test-ship.mjs) run it against a fake vercel CLI only. Never point them at the real one.
set -u

usage() {
  cat <<'EOF'
deploy-vercel.sh [app-dir] [options]

  app-dir           the app folder (default: current folder)
  --dir <folder>    the site folder to upload, relative to the app (default: dist/ when the app has a
                    package.json with a build script, else the app folder with non-site files left out)
  --name <project>  Vercel project name for the first deploy (default: approval file "project", else
                    the app folder's name)
  --approved        deploy without .vibe/deploy-approval.json (only after the owner said yes)
  --public          stricter preflight for a public site (portfolio); noindex not required
  --no-build        skip npm run build
  --dry-run         print every command, upload nothing (preflight still runs on a local copy)
  --json            print a JSON summary at the end
  -h, --help        this text

Refuses to upload (exit 3) unless .vibe/deploy-approval.json says "approved": true (the boolean;
anything else refuses, with the reason) or --approved is given.
First deploy: if a Vercel project with that name already exists, refuses (exit 3) unless the
approval file says "link_existing": true and names it in "project". Otherwise vercel project add
<name> (fails if the name is taken), vercel link --yes --project <name>, vercel deploy --prod --yes.
Later deploys (.vercel/project.json exists): vercel deploy --prod --yes.
Writes .vibe/ship.json (link, time, commit) and calls tools/qr.mjs for the link when present.
Exit codes: 0 done, 1 failed (preflight, build or upload), 2 bad arguments, 3 not approved.
EOF
}

APP="" ; SITE_DIR="" ; NAME="" ; APPROVED=0 ; PUBLIC=0 ; BUILD=1 ; DRY=0 ; JSON=0
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --dir) SITE_DIR="${2:-}"; shift ;;
    --name) NAME="${2:-}"; shift ;;
    --approved) APPROVED=1 ;;
    --public) PUBLIC=1 ;;
    --no-build) BUILD=0 ;;
    --dry-run) DRY=1 ;;
    --json) JSON=1 ;;
    -*) echo "deploy: unknown option $1 (see --help)" >&2; exit 2 ;;
    *) if [ -z "$APP" ]; then APP="$1"; else echo "deploy: one app folder only" >&2; exit 2; fi ;;
  esac
  shift
done
[ -z "$APP" ] && APP="$PWD"
case "$APP" in "~"*) APP="$HOME${APP#\~}" ;; esac
if [ ! -d "$APP" ]; then echo "deploy: not a folder: $APP" >&2; exit 2; fi
APP="$(cd "$APP" && pwd)"
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/bin:$PATH"

say() { [ $JSON -eq 1 ] && echo "$*" >&2 || echo "$*"; }
CMDS=""
show() { # show <cmd...>: print a command the way it would run
  local line="+" a
  for a in "$@"; do case "$a" in *" "*|"") line="$line '$a'" ;; *) line="$line $a" ;; esac; done
  say "$line"; CMDS="$CMDS$line
"
}
run() { show "$@"; [ $DRY -eq 1 ] && return 0; "$@"; }
die() { say "deploy: $*"; exit 1; }
jstr() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

# ---- 1. approval ----
APPROVAL="$APP/.vibe/deploy-approval.json"
if [ $APPROVED -eq 0 ]; then
  if [ ! -f "$APPROVAL" ]; then
    say "deploy: REFUSED. No owner approval for $APP."
    say "  The skill writes .vibe/deploy-approval.json after the owner says yes at the decision gate."
    say "  Pass --approved only when he has said yes in this session."
    exit 3
  fi
  # Only the boolean true approves. A placeholder ({}, "pending", null, "yes") refuses.
  WHY="$(node -e '
    let a; try { a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch (e) { console.log("it is not readable JSON (" + e.message + ")"); process.exit(1); }
    if (!a || typeof a !== "object" || Array.isArray(a)) { console.log("it is not a JSON object"); process.exit(1); }
    if (!("approved" in a)) { console.log("it has no \"approved\" field"); process.exit(1); }
    if (a.approved !== true) { console.log("\"approved\" is " + JSON.stringify(a.approved) + "; only the boolean true approves"); process.exit(1); }
  ' "$APPROVAL" 2>&1)"
  if [ $? -ne 0 ]; then
    say "deploy: REFUSED. $APPROVAL does not approve this deploy: ${WHY:-unreadable}."
    say "  The skill writes \"approved\": true only after the owner says yes at the decision gate."
    exit 3
  fi
  say "approval: $APPROVAL"
else
  say "approval: --approved given"
fi
if [ -f "$APPROVAL" ]; then
  [ -z "$NAME" ] && NAME="$(node -e 'try{const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(a.project||"")}catch(e){}' "$APPROVAL" 2>/dev/null)"
  if node -e 'try{process.exit(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).public===true?0:1)}catch(e){process.exit(1)}' "$APPROVAL" 2>/dev/null; then PUBLIC=1; fi
fi
LINK_EXISTING=0 ; APPROVED_PROJECT=""
if [ -f "$APPROVAL" ]; then
  APPROVED_PROJECT="$(node -e 'try{const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(typeof a.project==="string"?a.project:"")}catch(e){}' "$APPROVAL" 2>/dev/null)"
  if node -e 'try{process.exit(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).link_existing===true?0:1)}catch(e){process.exit(1)}' "$APPROVAL" 2>/dev/null; then LINK_EXISTING=1; fi
fi
[ -z "$NAME" ] && NAME="$(basename "$APP")"
slug() { printf '%s' "$1" | tr 'A-Z' 'a-z' | sed -e 's/[^a-z0-9._-]/-/g' -e 's/--*/-/g' -e 's/^-//' -e 's/-$//' | cut -c1-90; }
NAME="$(slug "$NAME")"
if [ $LINK_EXISTING -eq 1 ]; then
  # Linking to a live project replaces its production site: the name must be the one the owner approved.
  if [ -z "$APPROVED_PROJECT" ]; then say "deploy: REFUSED. link_existing is true but the approval file names no project."; exit 3; fi
  if [ "$(slug "$APPROVED_PROJECT")" != "$NAME" ]; then say "deploy: REFUSED. link_existing approves project $(slug "$APPROVED_PROJECT"), not $NAME."; exit 3; fi
fi

# ---- 2. Vercel CLI ----
VERCEL=""
for c in "$(command -v vercel 2>/dev/null)" "$HOME/.local/share/vibe-app/node_modules/.bin/vercel" "$HOME/.local/share/delhi-ncr-3d/node/node_modules/.bin/vercel"; do
  if [ -n "$c" ] && [ -x "$c" ]; then VERCEL="$c"; break; fi
done
if [ -z "$VERCEL" ]; then
  [ $DRY -eq 1 ] || die "Vercel CLI not found (PATH, ~/.local/share/vibe-app/node_modules/.bin). Install it with: npm install --prefix ~/.local/share/vibe-app vercel"
  VERCEL="vercel"; say "vercel: not found (dry run carries on with 'vercel')"
else
  say "vercel: $VERCEL"
fi

# ---- 3. build ----
HAS_BUILD=0
if [ -f "$APP/package.json" ] && node -e 'process.exit(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).scripts?.build?0:1)' "$APP/package.json" 2>/dev/null; then HAS_BUILD=1; fi
if [ -z "$SITE_DIR" ]; then
  if [ $HAS_BUILD -eq 1 ]; then SITE_DIR="dist"; else SITE_DIR="."; fi
fi
SITE="$APP/$SITE_DIR"; [ "$SITE_DIR" = "." ] && SITE="$APP"
if [ $HAS_BUILD -eq 1 ] && [ $BUILD -eq 1 ]; then
  if [ -x "$APP/tools/heavy.sh" ]; then run "$APP/tools/heavy.sh" npm --prefix "$APP" run build || die "build failed"
  else run npm --prefix "$APP" run build || die "build failed"; fi
fi
if [ ! -f "$SITE/index.html" ]; then
  if [ $DRY -eq 1 ] && [ $HAS_BUILD -eq 1 ]; then say "site: $SITE has no index.html yet (the build would make it)"; else die "no index.html in $SITE"; fi
fi

# ---- 4. stage: copy only the site into a temp folder ----
# The staged folder carries the project's name: "vercel link --yes" names a new project after it.
TMPBASE="${TMPDIR:-/tmp}"; TMPBASE="${TMPBASE%/}"
STAGE_PARENT="$(mktemp -d "$TMPBASE/vibe-deploy.XXXXXX")"
STAGE="$STAGE_PARENT/$NAME"; mkdir -p "$STAGE"
trap 'rm -rf "$STAGE_PARENT"' EXIT
if [ -d "$SITE" ]; then
  if [ "$SITE" = "$APP" ]; then
    # Uploading the app folder itself: leave out everything that is not part of the site.
    # /.well-known/ (Android assetlinks.json, Apple app-site-association) is part of the site.
    rsync -a --include='/.well-known/' --exclude='.*' --exclude='node_modules/' --exclude='docs/' --exclude='tools/' --exclude='showcase/' \
      --exclude='src/' --exclude='scripts/' --exclude='design/' --exclude='test/' --exclude='tests/' --exclude='*.md' \
      --exclude='package.json' --exclude='package-lock.json' --exclude='tsconfig*.json' --exclude='*.config.*' \
      --exclude='*.zip' --exclude='*.log' "$SITE/" "$STAGE/"
  else
    rsync -a --exclude='.DS_Store' --exclude='.vercel/' --exclude='.vibe/' --exclude='.git/' "$SITE/" "$STAGE/"
  fi
  # Stamp the service worker so every deploy is a new version on the phones.
  COMMIT="$(git -C "$APP" rev-parse --short HEAD 2>/dev/null || echo none)"
  STAMP="v-$COMMIT-$(date +%Y%m%d%H%M%S)"
  if [ -f "$STAGE/sw.js" ] && grep -q "^const VERSION = '" "$STAGE/sw.js"; then
    sed -i '' "s/^const VERSION = '[^']*';/const VERSION = '$STAMP';/" "$STAGE/sw.js"
    say "sw.js: version $STAMP"
  fi
  if [ ! -f "$STAGE/vercel.json" ]; then
    for v in "$HERE/../pwa/vercel.json" "$HOME/.claude/skills/vibe-app/templates/pwa/vercel.json"; do
      if [ -f "$v" ]; then cp "$v" "$STAGE/vercel.json"; say "vercel.json: none in the site, using the kit's ($v)"; break; fi
    done
  fi
  # An unlisted app stays out of search through its noindex tag and header (preflight insists on one).
  # robots.txt must let crawlers fetch the page, or they never see that instruction; a "Disallow: /"
  # here would let a link found elsewhere be listed anyway. So a Disallow-all file is a failure.
  if [ $PUBLIC -eq 0 ] && [ -f "$STAGE/robots.txt" ] && grep -Eiq '^[[:space:]]*Disallow:[[:space:]]*/[[:space:]]*$' "$STAGE/robots.txt"; then
    say "REFUSED. robots.txt says 'Disallow: /'. That hides the noindex from crawlers, and the link can still be listed."
    say "  Use 'Allow: /' (the kit's templates/pwa/robots.txt) and keep the noindex tag or header."
    exit 1
  fi
  say "staged: $(find "$STAGE" -type f | wc -l | tr -d ' ') files from $SITE"
else
  COMMIT="$(git -C "$APP" rev-parse --short HEAD 2>/dev/null || echo none)"
fi
if [ -n "$(git -C "$APP" status --porcelain 2>/dev/null | head -1)" ]; then say "note: the app has uncommitted changes; ship.json records commit $COMMIT"; fi

# ---- 5. preflight on the staged copy ----
PREFLIGHT=""
for p in "$APP/tools/preflight.mjs" "$HERE/preflight.mjs"; do [ -f "$p" ] && { PREFLIGHT="$p"; break; }; done
[ -z "$PREFLIGHT" ] && die "preflight.mjs not found (tools/ or beside this script)"
if [ -f "$STAGE/index.html" ]; then
  # The arguments go as separate quoted words, so an app path with spaces stays one argument.
  set -- node "$PREFLIGHT" "$STAGE" --app "$APP"
  [ $PUBLIC -eq 1 ] && set -- "$@" --public
  show node "$PREFLIGHT" "<staged copy>" --app "$APP" $([ $PUBLIC -eq 1 ] && echo --public)
  if [ $JSON -eq 1 ]; then "$@" >&2; else "$@"; fi
  [ $? -eq 0 ] || die "preflight failed; nothing was uploaded"
else
  say "preflight: skipped in the dry run (no built site yet)"
fi

# ---- 6. link (first deploy) and deploy ----
LINKED="$APP/.vercel/project.json"
if [ -f "$LINKED" ]; then
  FIRST=0
  say "deploy: later deploy (project linked in .vercel/project.json)"
  mkdir -p "$STAGE/.vercel" && cp "$LINKED" "$STAGE/.vercel/project.json"
else
  FIRST=1
  # "vercel link --yes --project <name>" links an existing project without asking, and deploy --prod
  # would then replace that project's live site. So look first, and create new projects explicitly.
  EXISTS=0
  if [ "$VERCEL" != "vercel" ] || command -v vercel >/dev/null 2>&1; then
    show "$VERCEL" project inspect "$NAME"
    if "$VERCEL" project inspect "$NAME" >/dev/null 2>&1; then EXISTS=1
    else
      show "$VERCEL" project ls
      if "$VERCEL" project ls 2>/dev/null | awk '{print $1}' | grep -qx -- "$NAME"; then EXISTS=1; fi
    fi
  fi
  if [ $EXISTS -eq 1 ]; then
    if [ $LINK_EXISTING -ne 1 ]; then
      say "deploy: REFUSED. A Vercel project named $NAME already exists, and a first deploy would replace its live site."
      say "  Pick another name (--name, or \"project\" in the approval file), or, if the owner means to replace it,"
      say "  record that at the gate: \"link_existing\": true with \"project\": \"$NAME\" in .vibe/deploy-approval.json."
      exit 3
    fi
    say "deploy: first deploy; linking the existing project $NAME (approved: link_existing)"
  else
    if [ $LINK_EXISTING -eq 1 ]; then say "deploy: REFUSED. link_existing names $NAME, but no project of that name was found."; exit 3; fi
    say "deploy: first deploy; creating a new project named $NAME (Vercel's first deploy is production)"
    run "$VERCEL" project add "$NAME" || die "vercel project add $NAME failed (name taken, or not logged in: vercel login); nothing was uploaded"
  fi
  run "$VERCEL" link --yes --project "$NAME" --cwd "$STAGE" || die "vercel link failed (logged in? run: vercel login)"
  if [ $DRY -eq 0 ]; then
    mkdir -p "$APP/.vercel" && cp "$STAGE/.vercel/project.json" "$APP/.vercel/project.json"
    if [ -d "$APP/.git" ] && ! grep -qx '.vercel' "$APP/.gitignore" 2>/dev/null; then echo '.vercel' >> "$APP/.gitignore"; fi
  fi
fi
OUT="$STAGE_PARENT/deploy.out"
show "$VERCEL" deploy --prod --yes --cwd "<staged copy>"
LINK="" ; DEPLOY_URL=""
if [ $DRY -eq 0 ]; then
  "$VERCEL" deploy --prod --yes --cwd "$STAGE" >"$OUT" 2>"$OUT.err" || { cat "$OUT.err" >&2; rm -f "$OUT" "$OUT.err"; die "vercel deploy failed"; }
  DEPLOY_URL="$(grep -Eo 'https://[A-Za-z0-9.-]+\.vercel\.app' "$OUT" | tail -1)"
  # Testers get the project's production alias: Standard Protection restricts per-deployment URLs.
  LINK="$(grep -Eo 'Aliased: *https://[^ ]+' "$OUT.err" "$OUT" 2>/dev/null | grep -Eo 'https://[^ []+' | head -1)"
  if [ -z "$LINK" ] && [ -n "$DEPLOY_URL" ]; then
    LINK="$("$VERCEL" inspect "$DEPLOY_URL" --cwd "$STAGE" 2>&1 | grep -Eo 'https://[A-Za-z0-9.-]+\.vercel\.app' | grep -v "^$DEPLOY_URL\$" | awk '{ print length, $0 }' | sort -n | head -1 | cut -d' ' -f2)"
  fi
  if [ -z "$LINK" ]; then LINK="$DEPLOY_URL"; say "warning: no production alias found; the per-deployment URL may ask testers to sign in"; fi
  rm -f "$OUT" "$OUT.err"
  [ -z "$LINK" ] && die "deploy finished but no link was printed"
else
  LINK="https://$NAME.vercel.app"
  say "  (dry run: the link would look like $LINK)"
fi
INSTALL_LINK="$LINK"; [ -f "$STAGE/install.html" ] && INSTALL_LINK="$LINK/install.html"

# ---- 7. ship.json and QR ----
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
SHIP="{\"link\":\"$(jstr "$LINK")\",\"install_link\":\"$(jstr "$INSTALL_LINK")\",\"deployment_url\":\"$(jstr "$DEPLOY_URL")\",\"project\":\"$(jstr "$NAME")\",\"time\":\"$NOW\",\"commit\":\"$(jstr "$COMMIT")\",\"first_deploy\":$([ $FIRST -eq 1 ] && echo true || echo false),\"public\":$([ $PUBLIC -eq 1 ] && echo true || echo false)}"
if [ $DRY -eq 0 ]; then
  mkdir -p "$APP/.vibe" && printf '%s\n' "$SHIP" > "$APP/.vibe/ship.json"
  say "wrote $APP/.vibe/ship.json"
else
  show write "$APP/.vibe/ship.json"
fi
if [ -f "$APP/tools/qr.mjs" ]; then
  run node "$APP/tools/qr.mjs" "$INSTALL_LINK" --out "$APP/.vibe/qr" || say "note: tools/qr.mjs did not run; send the link as text"
fi
say ""
say "link: $INSTALL_LINK"
if [ $JSON -eq 1 ]; then
  printf '{"ok":true,"dry_run":%s,"first_deploy":%s,"app":"%s","site":"%s","ship":%s,"commands":[' \
    "$([ $DRY -eq 1 ] && echo true || echo false)" "$([ $FIRST -eq 1 ] && echo true || echo false)" "$(jstr "$APP")" "$(jstr "$SITE")" "$SHIP"
  printf '%s' "$CMDS" | awk 'NF{ gsub(/\\/,"\\\\"); gsub(/"/,"\\\""); printf "%s\"%s\"", (n++?",":""), $0 }'
  printf ']}\n'
fi
exit 0
