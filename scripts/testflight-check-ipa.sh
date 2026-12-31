#!/usr/bin/env bash
# Usage: testflight-check-ipa.sh <file.ipa> <build number>
#
# Stops .github/workflows/testflight.yml before an upload if the signed app is
# not the one we meant to send. A missing entitlement is the likely mistake: the
# app would install, but push, Sign in with Apple or invite links would fail.
set -euo pipefail

ipa="$1"
build_number="$2"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

unzip -q "$ipa" -d "$work"
app="$work/Payload/Moviecal.app"
entitlements="$work/entitlements.plist"
codesign --verify --strict "$app"
codesign -d --entitlements - --xml "$app" > "$entitlements" 2>/dev/null

failed=0
expect() { # <what> <wanted> <found>
  if [ "$2" = "$3" ]; then
    echo "ok: $1 is $2"
  else
    echo "::error title=Signed app is wrong::$1 is \"$3\", expected \"$2\"."
    failed=1
  fi
}
info() { plutil -extract "$1" raw "$app/Info.plist" 2>/dev/null || true; }
# PlistBuddy, because plutil reads the dots in these names as a path.
entitlement() { /usr/libexec/PlistBuddy -c "Print :$1" "$entitlements" 2>/dev/null || true; }

expect "Bundle ID" com.pelvicsorcerer.moviecal "$(info CFBundleIdentifier)"
expect "Build number" "$build_number" "$(info CFBundleVersion)"
expect "App ID" 6KP4VA8F3S.com.pelvicsorcerer.moviecal "$(entitlement application-identifier)"
expect "Push" production "$(entitlement aps-environment)"
expect "Sign in with Apple" Default "$(entitlement com.apple.developer.applesignin:0)"
expect "Links" applinks:moviecal.pelvicsorcerer.com "$(entitlement com.apple.developer.associated-domains:0)"
expect "Debugging" false "$(entitlement get-task-allow | sed 's/^$/false/')"
exit "$failed"
