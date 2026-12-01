#!/bin/bash
# Set up (or repair) your copy of Sales Workbench on Tanzu Platform. Safe to run again: it asks for each value
# with your last answer as the default, creates only what's missing, and keeps your data and password.
#
#   ./setup.sh             first time, or to change a setting
#
# Needs the cf CLI, logged in to your org and space: cf login --sso
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

command -v cf >/dev/null || die "the cf CLI isn't installed. Install it with: brew install cloudfoundry/tap/cf-cli@8"
cf target >/dev/null 2>&1 || die "cf isn't logged in. Run: cf login --sso   (then pick your org and space) and run ./setup.sh again"
cf target | grep -qi '^space:' || die "no space targeted. Run: cf target -o <org> -s <space>"

# ---------- settings (vars.yml) ----------
var() {  # the value of $1 in vars.yml, or nothing
  [ -f vars.yml ] && sed -n "s/^$1:[[:space:]]*//p" vars.yml | head -1 | sed 's/^"\(.*\)"$/\1/; s/\\"/"/g; s/\\\\/\\/g' || true
}
ask() {  # ask NAME "question" default -> sets the shell variable NAME
  local cur; cur="$(var "$1")"; [ -n "$cur" ] || cur="$3"
  local ans; read -r -p "$2 [$cur]: " ans || true
  printf -v "$1" '%s' "${ans:-$cur}"
}
plans() {  # the plan names an offering has in the marketplace
  cf marketplace -e "$1" 2>/dev/null | awk 'f && NF {print $1} /^ *plan /{f=1}'
}

say "Your settings (press Return to keep the value in brackets)"
ask owner_full_name "Your full name" ""
first="${owner_full_name%% *}"
ask owner_name "First name, as the app should call you" "$first"
ask owner_email "Your work email, the one you sign in with (only this email can sign in)" ""
lower="$(printf '%s' "$owner_name" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9')"
ask app_name "App name (also the start of its web address)" "workbench-$lower"
domain="$(cf domains 2>/dev/null | awk '$2=="shared" && $3!="true" && $1 ~ /^apps\./ && $1 !~ /internal/ {print $1; exit}')"
ask apps_domain "Apps domain" "${domain:-}"
ask territory "Who you sell to" "US federal agencies"
ask products "Products you sell: tanzu (Tanzu and TrueSource) or vcf (VMware Cloud Foundation and add-ons)" "tanzu"

db_service="$(cf marketplace 2>/dev/null | awk 'tolower($1) ~ /postgres/ {print $1; exit}')"
[ -n "$db_service" ] || die "this foundation's marketplace has no Postgres service. Ask your platform team."
db_plans="$(plans "$db_service")"
db_default="$(printf '%s\n' "$db_plans" | grep -x 'on-demand-postgres-db' || printf '%s\n' "$db_plans" | head -1)"
echo "Postgres plans: $(echo $db_plans)"
ask db_plan "Postgres plan" "$db_default"
sso_plans="$(plans p-identity)"
[ -n "$sso_plans" ] || die "this foundation's marketplace has no Single Sign-On (p-identity) service. Ask your platform team."
sso_default="$(printf '%s\n' "$sso_plans" | grep -vx 'uaa' | grep -vx 'tanzu-service-publisher' | head -1)"
echo "Single sign-on plans: $(echo $sso_plans)"
ask sso_plan "Single sign-on plan (the one your company sign-in uses)" "${sso_default:-$(printf '%s\n' "$sso_plans" | head -1)}"

[ -n "$owner_full_name" ] && [ -n "$owner_email" ] && [ -n "$apps_domain" ] || die "your name, email and the apps domain are required"
case "$products" in tanzu|vcf) ;; *) die "products must be tanzu or vcf" ;; esac
case "$owner_email" in *@*.*) ;; *) die "that email doesn't look right: $owner_email" ;; esac
printf '%s' "$app_name" | grep -Eq '^[a-z0-9][a-z0-9-]{1,40}$' || die "the app name can only have lower-case letters, digits and dashes"

q() { printf '"%s"' "$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g')"; }
{
  echo "# Written by setup.sh. Stays on your laptop (it's in .gitignore). Run ./setup.sh again to change a value."
  for k in app_name apps_domain owner_name owner_full_name owner_email territory products db_plan sso_plan; do
    echo "$k: $(q "${!k}")"
  done
} > vars.yml
APP="$app_name"; URL="https://$app_name.$apps_domain"
USER_NAME="$lower"  # the app's Basic-auth user: your first name in lower case

# ---------- services ----------
svc_exists() { cf service "$1" >/dev/null 2>&1; }

if ! svc_exists "$APP-db"; then
  say "Creating your database ($APP-db). This takes a few minutes."
  cf create-service "$db_service" "$db_plan" "$APP-db"
fi
printf 'Waiting for the database'
for _ in $(seq 1 90); do
  st="$(cf service "$APP-db" 2>/dev/null | awk -F': *' 'tolower($1) ~ /^ *status$/ {print $2; exit}')"
  case "$st" in *succeeded*) break ;; *failed*) echo; die "the database couldn't be created ($st). Run: cf service $APP-db" ;; esac
  printf '.'; sleep 10
done
echo " ready."

if ! svc_exists "$APP-sso"; then
  say "Creating your sign-in ($APP-sso)"
  cf create-service p-identity "$sso_plan" "$APP-sso"
fi

# ---------- app ----------
existed=no
cf app "$APP" >/dev/null 2>&1 && existed=yes
say "Uploading the app ($APP)"
cf push --vars-file vars.yml --no-start

if ! cf service "$APP-sso" | sed -n '/bound apps/,/^$/p' | awk -v a="$APP" '$1==a {f=1} END {exit !f}'; then
  say "Connecting your sign-in to the app"
  cf bind-service "$APP" "$APP-sso" -c "{\"grant_types\":[\"authorization_code\"],\"redirect_uris\":[\"$URL/auth/callback\"],\"scopes\":[\"openid\",\"email\",\"profile\"]}"
fi

# ---------- secrets (cf set-env, never in a file) ----------
envval() { cf env "$APP" 2>/dev/null | awk -v k="$1" -F': ' '$1==k {print substr($0, length(k)+3); exit}'; }
KEYCHAIN="sales-workbench-$APP"

pw="$(security find-generic-password -s "$KEYCHAIN" -a "$USER_NAME" -w 2>/dev/null || true)"
cur_pw="$(envval TS_PASSWORD)"
if [ -z "$cur_pw" ]; then
  [ -n "$pw" ] || pw="$(openssl rand -base64 30 | tr -d '/+=\n' | cut -c1-32)"
  cf set-env "$APP" TS_PASSWORD "$pw" >/dev/null
elif [ "$cur_pw" != "$pw" ]; then
  pw="$cur_pw"
fi
security add-generic-password -U -s "$KEYCHAIN" -a "$USER_NAME" -w "$pw" >/dev/null

say "Starting the app (a minute or two)"
if [ "$existed" = yes ]; then cf restage "$APP"; else cf start "$APP"; fi
cf app "$APP" | grep -Eq 'running' || die "the app didn't start. See why with: cf logs $APP --recent"

cat <<EOF

Done. Your Sales Workbench:
  $URL
  Sign in with $owner_email. Nobody else can.

Connect Claude to it (Settings > Connectors > Add custom connector in Claude):
  $URL/mcp

Scripts (like import-accounts.py) sign in as user "$USER_NAME" with the password in your Keychain:
  security find-generic-password -s $KEYCHAIN -w
EOF
exit 0
