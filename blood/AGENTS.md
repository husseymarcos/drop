# Blood rewrite: working in `blood/`

This package is the Blood rewrite of the `drop` CLI (spec: husseymarcos/drop#17, scaffold: #19).
It builds a native `drop` binary with no Bun runtime. The Bun app in `../src/` is untouched and
keeps shipping; do not edit it from here (the landing page in `../site/` imports from it).

Plain HTTP only, as today. Use Blood's own `std` and `pkg/*` packages only; do not use Blood's
TLS packages. The compiler is pinned to **v0.0.19** — upgrading it is its own PR.

## Read first

- Blood's agent instructions for v0.0.19: https://github.com/anomalyco/blood/blob/v0.0.19/skills/blood/SKILL.md
  Blood is newer than model training data. Verify every signature with `blood show` / `blood map`
  before writing code; never guess APIs. Offline references: `blood guide`, `blood guide std`,
  `blood guide packages`, `blood guide language`, `blood guide testing`.

## Prerequisites

- macOS 15+ on arm64, or Linux x86-64-v3 (AVX2/BMI2) / Linux arm64 (Armv8.2 with dot product for
  programs you build; `BLOOD_CPU=generic` drops that), glibc 2.27+ either way, for the prebuilt
  compiler archives.
- Clang 16 or newer (`clang --version`). Point `$BLOOD_CC` at it if `clang` on `PATH` is older.
- Linux also needs `ld.lld` on `PATH` (the `lld` package matching your Clang, e.g.
  `sudo apt-get install -y clang lld`). The GNU linker (`ld.bfd`) fails to link Blood's
  precompiled stdlib on Linux (`TLS definition ... mismatches non-TLS reference`); `ld.lld` links fine.

## Install the pinned compiler (v0.0.19, checksum-verified)

Never install "latest". This downloads the v0.0.19 archive for your host from the Blood GitHub
release and verifies it against that release's `SHA256SUMS.txt` before installing into
`~/.local/blood` (the `blood` binary and its precompiled `std-store` must stay together):

```sh
(
  set -eu
  ver=0.0.19
  platform=$(uname -sm) || exit 1
  case "$platform" in
    "Darwin arm64") host=macos-arm64 ;;
    "Linux x86_64") host=linux-x86_64 ;;
    "Linux aarch64") host=linux-arm64 ;;
    *) echo "no prebuilt blood $ver for $platform" >&2; exit 1 ;;
  esac
  [ -n "$HOME" ] || exit 1
  dir="$HOME/.local/blood"
  if [ -e "$dir" ] || [ -L "$dir" ]; then echo "$dir already exists" >&2; exit 1; fi
  mkdir -p "$HOME/.local" || exit 1
  tmp=$(mktemp -d "$HOME/.local/blood.XXXXXX") || exit 1
  cleanup() {
    rc=$?
    if [ ! -L "$tmp" ] && [ ! -L "$tmp/install" ] &&
       [ ! -L "$tmp/install/std-store" ] && [ -d "$tmp/install/std-store" ]; then
      find -P "$tmp/install/std-store" -type d -exec chmod u+w {} + || :
    fi
    rm -rf "$tmp" || :
    return "$rc"
  }
  trap cleanup EXIT
  archive="blood-$ver-$host.tar.gz"
  base="https://github.com/anomalyco/blood/releases/download/v$ver"
  curl -fsSL "$base/$archive" -o "$tmp/$archive" || exit 1
  curl -fsSL "$base/SHA256SUMS.txt" -o "$tmp/SHA256SUMS.txt" || exit 1
  (
    cd -- "$tmp" || exit 1
    grep "  $archive\$" SHA256SUMS.txt > archive.sha256 || exit 1
    if command -v sha256sum >/dev/null; then sha256sum -c archive.sha256 || exit 1
    else shasum -a 256 -c archive.sha256 || exit 1; fi
  ) || exit 1
  mkdir "$tmp/install" || exit 1
  tar -xzf "$tmp/$archive" -C "$tmp/install" || exit 1
  if [ ! -x "$tmp/install/blood" ] ||
     [ ! -s "$tmp/install/std-store/sysroot.k2" ]; then
    echo "expected blood and its standard library at the archive root" >&2
    exit 1
  fi
  mv "$tmp/install" "$dir" || exit 1
); [ $? -eq 0 ] && export PATH="$HOME/.local/blood:$PATH" && "$HOME/.local/blood/blood" --version
```

`blood --version` must print `blood 0.0.19 ...`. If `~/.local/blood` already exists from an
older install, remove it yourself (it is just the downloaded archive contents) and re-run.

## Commands

Run from this `blood/` directory (add `~/.local/blood` to `PATH` first if needed):

```sh
blood check                  # typecheck & ownership
blood lint                   # soundness, style & dead-code lints
blood test                   # tests (inner loop while developing)
blood build                  # native binary at ./drop (git-ignored)
./drop --version             # prints the drop version, e.g. 1.1.0
./drop -v                    # same
../blood/check-version.sh    # version drift check; see below
```

Inner loop: edit, then `blood test`. Finish gate: `blood check` + `blood lint` + `blood test`
+ `blood build`. CI (`.github/workflows/blood.yml`) runs all of them on macOS arm64 and
Linux x64 for pushes and PRs targeting `blood-rewrite`.

## Version

`drop --version` / `-v` prints the version copied into `blood/main.blood` (`pub const VERSION`)
and `blood/package.blood`. The source of truth is `../package.json`. `./check-version.sh`
(from the repo root: `blood/check-version.sh`) compares all three and exits 1 when they differ;
CI runs it. When bumping the version, change `package.json` and both Blood copies together.

## Releasing

`.github/workflows/blood-release.yml` builds and publishes the native binary (tag push
`v<version>`, or a dispatch dry run / prerelease). See `../docs/blood-release.md` for triggers,
platform limits, and the maintainer cutover steps. Do not edit `src/` for a release.

## Layout and rules

- `package.blood` — manifest (`name: "drop"`, `entry: "drop.main"`).
- `main.blood` — entry point (namespace `drop`). Scaffold scope (#19): `--version`/`-v` only;
  other arguments currently exit 0 silently. The full CLI lands in later sub-issues of #17.
- `.blood/` is the local Blood store; it is git-ignored (root `.gitignore` and `blood/.gitignore`).
  Never commit it.
- Tests live inline in `main.blood` for now; larger modules get sibling `*_tests.blood` files.
