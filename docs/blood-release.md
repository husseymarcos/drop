# Releasing the Blood binary

The Blood `drop` binary is built and published by
[`.github/workflows/blood-release.yml`](../.github/workflows/blood-release.yml)
(issue husseymarcos/drop#53). The maintainer decision to ship Blood anyway,
superseding the "wait" recommendation in `docs/blood-rewrite.md` (#34), is
recorded on #17.

The cutover below merged `blood-rewrite` into `main`, retired the Bun
release workflow (`.github/workflows/release.yml` deleted), and retargeted
`.github/workflows/blood.yml` to `main`; this workflow is the release path
for `main`. Nothing here changes `src/` behavior.

## Triggers

| Trigger | Effect |
|---|---|
| Push tag `v<version>` | Stable release. The tag must be exactly `v<package.json version>` or the run fails before building. Publishes a GitHub Release with all assets and `checksums.txt`. |
| Push tag `v<version>-<suffix>` | Prerelease (for example `v1.1.0-blood.1`). Same build, smoke, and publish jobs, marked prerelease. Any other `v*` tag fails before building. |
| `workflow_dispatch` with `publish=false` (default) | Dry run: build, smoke-test, checksum, and upload the artifacts to the run. Creates no GitHub Release and no tag. Use this to prove a release candidate. |
| `workflow_dispatch` with `publish=true` and `prerelease_tag=v<version>-<suffix>` | Prerelease without pushing a tag first; the release job creates the tag at the dispatched ref. |

All publishing paths share the same build, smoke, and publish jobs; only
the tag and prerelease flag differ. Two facts shape how releases are
proven before cutover:

- GitHub only registers a workflow for `workflow_dispatch` once its file
  has run from the default branch, so dispatch is unavailable from
  `blood-rewrite` until cutover. Pre-cutover proof therefore uses a
  suffixed prerelease tag (for example `v1.1.0-blood.1`), which runs the
  identical jobs.
- Any `v*` tag also fires the Bun release workflow on `main`'s history.
  For a suffixed prerelease tag its tag-matches-`package.json` check
  fails and it publishes nothing — one expected red run, no Bun release.
  The only tag that must never be pushed before cutover is an exact
  `v<version>` stable tag, which would publish a Bun release. (Pre-cutover
  window: the cutover retired `release.yml`, so post-cutover only this
  workflow fires on tags.)

## Versioning

There is exactly one version source of truth, unchanged from the Bun
release process: `version` in `../package.json`. The Blood copies in
`blood/main.blood` (`pub const VERSION`) and `blood/package.blood` must
match it; `blood/check-version.sh` enforces that in CI, and the smoke
step asserts `drop --version` prints the same value.

- Stable Blood release: bump all three copies together, commit, then tag
  `v<version>` (for example `v1.2.0`).
- Prerelease: keep the three copies at the base version and publish with
  a suffixed tag such as `v1.2.0-blood.1`. `--version` still prints the
  base version.

The repo has no `CHANGELOG.md` and this workflow does not invent one.
Release notes are the platform-requirements text the workflow prepends,
followed by GitHub's generated notes for the tag range.

## Build matrix and smoke gates

Every artifact is built natively on its own runner, runs
`blood pkg fetch`, `blood check`, `blood lint`, `blood test`, and
`blood build`, and must pass smoke tests before publishing — a green
build that does not run fails the release:

| Asset | Runner | Notes |
|---|---|---|
| `drop-darwin-arm64` | `macos-latest` | Ad-hoc signed (macOS kills unsigned binaries), as in the Bun workflow. |
| `drop-linux-x64` | `ubuntu-latest` | Built with `BLOOD_CPU=generic` (see limits below), and run through the full contract suite. The no-AVX2 qemu check is verified locally, not gated in CI — see limits below. |
| `drop-linux-arm64` | `ubuntu-24.04-arm` | Native arm64 build and smoke. #34 could only cross-build this with a hand-assembled sysroot and smoke-test under qemu; the CI job replaces that. |

Smoke per artifact: `--version` and `-v` equal the `package.json`
version, `--help` prints usage, and a loopback share downloads
byte-identical content. Checksums (`sha256sum drop-* > checksums.txt`)
are generated in the packaging job, uploaded as a run artifact even for
dry runs, and attached to the GitHub Release together with `install.sh`
(parity with the Bun release assets).

The compiler is the pinned Blood v0.0.19, installed checksum-verified
from the Blood GitHub release exactly as in `.github/workflows/blood.yml`.
Upgrading the pin is its own PR (#17 decision) and must update the pin in
both workflows and `blood/AGENTS.md` together.

## Platform limits (from #34, encoded in the release notes)

- **Linux needs glibc 2.36+.** The Blood binaries need
  `GLIBC_ABI_DT_RELR` (introduced in glibc 2.36; measured on Linux x64 in
  #34, including a runtime failure under a 2.35 loader). The previous Bun
  binaries needed only glibc 2.25+. Running on glibc 2.36 itself was not
  measured in #34 (the test host had 2.43).
- **Linux x64 ships the `generic` build, not the AVX2 default.** Blood's
  default Linux x64 target is x86-64-v3 (AVX2/BMI2). The published asset
  sets `BLOOD_CPU=generic` so it targets baseline x86_64, preserving the
  Bun baseline build's reach. Evidence it needs no AVX2: a full
  instruction inventory of the generic binary contains only SSE/SSE2
  mnemonics (no VEX-encoded instructions at all), and the exact bytes CI
  builds were run under qemu `-cpu qemu64` with an extracted qemu-user
  (the #34 method; both the `amd64` and `amd64v3` qemu builds) —
  `--version` exit 0. CI runs the contract suite against the generic
  binary natively. The generic build's performance delta versus the
  AVX2 build is not measured.

  Why this is not a CI gate: blocking the release on qemu in GitHub CI
  was tried (#53 runs `v1.1.0-blood.1`–`.5`) and the runner's qemu
  SIGILLs the generic binary under `-cpu qemu64` while the identical
  bytes run cleanly under the same qemu builds elsewhere. The captured
  fault is a VEX instruction (`vpxor xmm0,xmm0,xmm0`, bytes
  `c5 f9 ef c0`) executing from a shared-library address — the runner's
  guest glibc selecting an AVX IFUNC variant under qemu64 on its AMD
  EPYC host (run `51365034349`, `in_asm` tail). Drop's binary contains
  no VEX instructions, so the gate measured the runner, not the
  artifact. Revisit if a future runner/qemu/glibc combination makes the
  check meaningful again; until then, verify a generic candidate
  locally with an extracted qemu-user as #34 did.
- **Linux arm64 needs Armv8.2-A with dot-product.** The published
  `drop-linux-arm64` is built with Blood's default arm64 target: its
  instructions include dot-product (`udot`) and LSE atomics (`cas`,
  `ldadd`, `swp`), so older Armv8.0/8.1 cores without dot-product
  support will not run it. (`BLOOD_CPU=generic` would drop the
  dot-product requirement; the published asset does not set it.) Like
  Linux x64 it needs glibc 2.36+ (see above).
- **Intel Macs are unsupported.** Blood v0.0.19 has no `macos-x86_64`
  compiler archive, and no Intel build is produced or hardware-tested.
  The Bun workflow's `drop-darwin-x64` asset has no Blood equivalent.
- **Oldest macOS: not measured.** The Blood compiler archives require
  macOS 15+ on arm64; the produced binary's floor is unverified (CI uses
  floating `macos-latest`). The Bun repo documents no macOS floor either.
- **Pre-alpha compiler.** v0.0.19 is Blood's first public release, with
  no backward compatibility before 1.0. See "Known risks" in
  `docs/blood-rewrite.md`.

## npm package (#55)

`package.json` publishes `@husseymarcos/drop`. Its `bin` is a small Node
launcher (`bin/drop.mjs`) that execs the native Blood binary, so the
installed `drop` command (`npx @husseymarcos/drop` without a local
install), `drop receive`, and every flag behave exactly as the binary
does. The binary is not packed in the tarball (the `package.json`
`files` list is just `bin/` and `scripts/`):
`scripts/postinstall.mjs` downloads it at install time into the
package's `vendor/drop` (gitignored, never committed), verifies its
SHA-256 against the release's `checksums.txt`, smoke-runs `--version`,
and only then installs it — the same discipline as `install.sh`. In a
source checkout (`blood/` or `.git` present at the package root, neither
of which the packed tarball contains) the postinstall skips the
download instead, so `bun install` in a checkout does not need the
checkout's version tagged yet (dependency fetches aside); the packed
package always downloads.
Platform mapping and failure wording mirror `install.sh`:
`drop-darwin-arm64`, `drop-linux-x64`, and `drop-linux-arm64` are
supported (a Rosetta-translated `darwin-x64` host gets the arm64
asset); Intel Macs and Windows fail the install with a nonzero exit
before any download.

Version resolution — how the package version relates to the Blood tag
it downloads:

- `DROP_DOWNLOAD_BASE` set: used verbatim as the download base
  (same override as `install.sh`).
- `DROP_VERSION=<tag>` set (not `latest`): that exact release tag
  (same override as `install.sh`).
- Default, and `DROP_VERSION=latest`: the newest published GitHub
  release whose tag is `v<package.json version>` or
  `v<package.json version>-blood.<N>`. For package `1.1.0` today that
  is the prerelease `v1.1.0-blood.10`; after cutover it is the stable
  `v<version>` Blood release. The postinstall resolves this via the
  releases API rather than copying `install.sh`'s
  `releases/latest/download` URL, because GitHub's `latest` is
  stable-only and still points at the Bun `v1.1.0` build until the
  first stable Blood release becomes Latest at cutover.

Publishing is a maintainer step, not done by #55: this environment has
no npm publish credentials, so the package is prepared and proven
locally (`npm pack` + clean install smoke) but not published. When
publishing, bump the version in `package.json`, `blood/main.blood`,
and `blood/package.blood` together first — `1.1.0` is already on the
npm registry and npm versions are immutable — publish the matching
Blood tag (`v<version>` stable post-cutover, or a
`v<version>-blood.N` prerelease before it), then `npm publish`.
Installers of that published version then resolve the matching Blood
release by the rule above with no overrides.

## Cutover (maintainer step — not done by this workflow)

This PR deliberately does not merge `blood-rewrite` into `main` and does
not retire the Bun release path. The maintainer cutover is:

1. Merge `blood-rewrite` into `main`. The branch is additive (`blood/`,
   docs, workflows); `src/` is untouched, so conflicts should be limited
   to the workflow files. (Done by the cutover PR.)
2. In the same cutover change, retire or replace
   `.github/workflows/release.yml` on `main`. Blocker to handle here:
   both workflows trigger on `v*` tag pushes, so until the Bun workflow
   is removed, one tag would publish two different binaries under the
   same asset names. Retarget `blood.yml` to `main` in the same change.
   (Done in the same cutover change: `release.yml` deleted,
   `blood.yml` triggers retargeted to `main`.)
3. Land the `install.sh` update (#54) — or explicitly accept the
   failure window below — *before* the first stable Blood tag. The
   moment a Blood release becomes GitHub's Latest stable release, the
   existing `install.sh` on `main` switches every new install to the
   Blood assets: on macOS arm64 and Linux that works by asset name, but
   on Intel Macs it requests `drop-darwin-x64`, which a Blood release
   does not contain, so `install.sh` fails there until #54 lands (and
   Intel stays unsupported afterwards). Prereleases do not affect
   `install.sh`; only the stable/latest switch does.
4. Bump the version in `package.json`, `blood/main.blood`, and
   `blood/package.blood`, and push the first post-cutover `v<version>`
   tag (the second trigger above). Verify the GitHub Release assets are
   Blood-built (small native binaries, `checksums.txt` matches).
5. npm follow-up (#55): the package is prepared (postinstall downloads
   the Blood binary; see "npm package" above). Publish it after the
   first stable Blood tag — bump the version first, since `1.1.0` is
   already on the registry — with configured publish credentials.

## Dry run

Before cutover, prove a release candidate with a suffixed prerelease tag
(identical jobs; see Triggers above):

```sh
git push origin v1.1.0-blood.1   # adjust the suffix; never push an exact v<version> tag pre-cutover
run_id=$(gh run list --workflow blood-release.yml --branch v1.1.0-blood.1 --json databaseId --jq '.[0].databaseId')
gh run watch "$run_id" --exit-status
gh release view v1.1.0-blood.1   # assets + checksums.txt
```

After cutover (workflow file on the default branch), a no-publish dry run
is also available:

```sh
# publish defaults to false (dry run)
run_id=$(gh api -X POST "repos/husseymarcos/drop/actions/workflows/blood-release.yml/dispatches" \
  -f ref=main -F return_run_details=true --jq '.workflow_run_id // empty')
test -n "$run_id" && gh run watch "$run_id" --exit-status   # then check the uploaded blood-release-assets artifact
```
