#!/bin/bash
# Get the latest Sales Workbench and deploy it to your copy. Your data, sign-in, password and settings stay as they are.
#
#   ./update.sh
set -euo pipefail
cd "$(dirname "$0")"
die() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

[ -f vars.yml ] || die "no vars.yml yet. Run ./setup.sh first."
command -v cf >/dev/null || die "the cf CLI isn't installed"
cf target >/dev/null 2>&1 || die "cf isn't logged in. Run: cf login --sso   and then ./update.sh again"
APP="$(sed -n 's/^app_name:[[:space:]]*//p' vars.yml | tr -d '"')"
cf app "$APP" >/dev/null 2>&1 || die "there's no app $APP in the space cf is targeting ($(cf target | awk '/^space:/ {print $2}')). Check cf target, or run ./setup.sh"

if [ -d .git ]; then
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "files in this folder were edited. Updates would overwrite them. Undo with: git checkout -- .   (your vars.yml is kept)"
  echo "== Getting the latest version"
  git pull --ff-only
fi

echo "== Deploying to $APP (about two minutes; the app restarts once)"
cf push --vars-file vars.yml
echo
echo "Updated: https://$APP.$(sed -n 's/^apps_domain:[[:space:]]*//p' vars.yml | tr -d '"')"
