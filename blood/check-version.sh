#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

package_version=$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$root/package.json" | head -n 1)
blood_version=$(sed -n 's/.*pub const VERSION: str = "\([^"]*\)".*/\1/p' "$root/blood/main.blood" | head -n 1)
manifest_version=$(sed -n 's/.*version:[[:space:]]*"\([^"]*\)".*/\1/p' "$root/blood/package.blood" | head -n 1)

fail() {
    echo "check-version: $1" >&2
    echo "  package.json:               $package_version" >&2
    echo "  blood/main.blood VERSION:   $blood_version" >&2
    echo "  blood/package.blood:        $manifest_version" >&2
    exit 1
}

[ -n "$package_version" ] || fail "no version found in package.json"
[ -n "$blood_version" ] || fail "no pub const VERSION found in blood/main.blood"
[ -n "$manifest_version" ] || fail "no version found in blood/package.blood"
[ "$blood_version" = "$package_version" ] || fail "blood/main.blood VERSION differs from package.json"
[ "$manifest_version" = "$package_version" ] || fail "blood/package.blood version differs from package.json"

echo "ok: drop version $package_version matches package.json, blood/main.blood and blood/package.blood"
