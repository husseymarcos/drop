# Blood vs Bun: measurements and recommendation

> Kept as a record. Blood shipped in 1.2.0 and the Bun app was removed later
> (ADR 0004), so `index.ts` and `src/` below mean the tree at `a3cc922`.

Decision issue husseymarcos/drop#34, final sub-issue of the Blood rewrite spec
(#17). This doc compares a locally rebuilt Bun-compiled `drop` (release
workflow flags/target, Bun 1.4.5; the published asset is noted separately)
with the Blood rewrite in
`blood/` (branch `blood-rewrite`), measured on the same machine on
2026-12-23, and records a recommendation.

## Recommendation: wait

**Wait — do not replace the shipped Bun binary with the Blood build yet.**
Keep `blood-rewrite` as a mergeable experiment and re-run this decision when
the conditions in the last section change.

The Blood build is feature-complete against the contract tests and faster or
equal on everything measured below. What blocks shipping is not Drop's code;
it is the compiler and the platform floors. Blood v0.0.19 is the first public
pre-alpha release (published 2026-12-22, the day before these measurements),
with explicitly no backward compatibility before 1.0, and there has never
been a second release to measure an upgrade against. On top of that, the
Blood binary raises support floors versus today's Bun binaries: glibc 2.36
instead of 2.25 (published binaries; see Checks), AVX2 by default instead of
a baseline x86-64 build, and no
Intel Mac build at all. Section "Checks" gives the evidence for each item,
including everything marked NOT MEASURED.

This recommendation is the child thread's. The maintainer decision on #17 is
**pending** at the time of writing; nothing here records or invents it.

## Headline results

Medians of 5 runs each, same machine, loopback. Full method, ranges and
every run value are below and in `docs/blood-rewrite-results.json`.

| Metric | Blood | Bun compiled | Winner |
|---|---|---|---|
| Binary size | 1,102,624 B (1.05 MiB) | 109,381,808 B (104.3 MiB) | Blood, 99× smaller |
| Start → link works, 1 file | 20.0 ms | 88.9 ms | Blood, ~4× |
| Start → link works, 10,000-file folder | 70.1 ms | 170.8 ms | Blood, ~2.4× |
| Memory at rest, 1 file (VmRSS / peak VmHWM) | 9,588 / 9,588 kB | 40,028 / 40,836 kB | Blood, ~4.2× |
| Memory at rest, folder (VmRSS / peak VmHWM) | 13,584 / 13,584 kB | 52,396 / 56,380 kB | Blood, ~4× |
| Post-transfer VmHWM, 1 GiB download | 9,628 kB | 43,384 kB | Blood (both flat) |
| Peak memory (VmHWM), 1 GiB upload | 1,058,324 kB (1.01 GiB) | 2,137,788 kB (2.04 GiB) | Blood, ~half |
| 1 GiB download time, loopback → /dev/null | 0.537 s | 0.511 s | Tie (ranges overlap) |
| 1 GiB upload accept time, loopback | 1.647 s | 5.299 s | Blood, ~3.2× |

Download integrity was verified separately: a 64 MiB position-dependent
pattern file downloaded sha256-identical under both binaries.

The Bun column is a local rebuild with Bun 1.4.5 using the release
workflow's flags (see "What exactly was compared"); the published v1.1.0
`drop-linux-x64` asset is 99,830,080 B, built with Bun 1.3.12 (~91× the
Blood binary instead of ~99×).

## What exactly was compared

| | Blood side | Bun side |
|---|---|---|
| Artifact | `blood build` native ELF, `blood/drop` | Local rebuild: `bun build ./index.ts --compile --minify --target=bun-linux-x64-baseline` with Bun 1.4.5 — same flags/target the release workflow uses for `drop-linux-x64`, but the workflow pins Bun 1.3.12 and the published v1.1.0 asset is 99,830,080 B |
| Contents | Native code + Blood's precompiled stdlib objects; dynamically linked only against `libc.so.6` | The whole Bun runtime embedded with the bundled TS app and its npm dependencies (`bonjour-service`, `memorable-ids`, `uqr`) |
| For fairness | — | `bun run index.ts` (the npm/`bunx` path) also measured in 2 tie-out runs; its runtime `~/.bun/bin/bun` is itself 107,394,952 B before `node_modules`. The tie-out agrees with the compiled binary on upload peak (~2.14M kB); its folder startups were 204.3 ms (inside the compiled range 139.6–217.9 ms, median 170.8 ms) and 243.9 ms (above it), so with only 2 runs on a different launch path no startup agreement is claimed |

Both sides embed the same assets (views, slug words) and serve the same
routes; the bytes above are the complete distributable binaries.

## Machine and method

Machine (this session's Linux host):

- `Linux ivysaur 7.0.0-48-generic #48-Ubuntu SMP PREEMPT_DYNAMIC x86_64`,
  Ubuntu 26.04.1 LTS, glibc 2.43
- Intel Xeon Processor (Skylake, IBRS), 4 cores, AVX2 + BMI2 + AVX-512
  present, 7,745 MiB RAM, 75 GB disk (20 GB free during measurement)
- Network interfaces: `lo`, `eth0`, `tailscale0` — no Wi-Fi interface and no
  second device in this session, so real-Wi-Fi numbers are NOT MEASURED
- Compilers: Blood v0.0.19 (`blood 0.0.19 (#5e13f0cd)`), Bun 1.4.5,
  clang 21.1.8, `ld.lld` 21.1.8

Reproducible measurement (scripts committed with this doc):

```sh
# Blood binary (pinned v0.0.19)
export PATH="$HOME/.local/blood:$PATH"
(cd blood && blood pkg fetch && blood build)
# Bun benchmark binary (same flags as .github/workflows/release.yml)
bun install --frozen-lockfile
bun build ./index.ts --compile --minify --target=bun-linux-x64-baseline \
  --outfile=dist-measure/drop-bun-baseline
# 5 runs of every measurement, both binaries, same method
python3 blood/measure34.py --blood ./blood/drop \
  --bun ./dist-measure/drop-bun-baseline \
  --scratch "$HOME/drop34-scratch/main" --runs 5 --gib 1 --folder-files 10000 \
  --out "$HOME/drop34-scratch/results-34.json"
```

Method details, identical for both binaries:

- A fresh free port per run, `--host 127.0.0.1`, stdout to a log file.
- "Link works" = first HTTP 200 on the printed slug URL; the time printed to
  the terminal is also recorded (`ms_to_printed` in the results JSON).
- Memory from `/proc/<pid>/status`: `VmRSS` at rest (0.5 s after the link
  works) and `VmHWM` (peak RSS since process start) after each transfer.
  This is the same VmHWM method as the #32 upload numbers.
- Downloads: `curl` of `<slug>?download=1` for a 1 GiB file to `/dev/null`,
  byte count asserted. Uploads: `curl -F file=@<1 GiB>` to `/_/upload`
  against `drop receive --max-upload 2gb`, HTTP 200 asserted.
- The 1 GiB file is one repeated 4 MiB chunk, identical for both sides. The
  folder fixture is 10,000 files of 101 bytes.
- Numbers below are median [min–max] over the 5 runs; every individual value
  is in the appendix and in `docs/blood-rewrite-results.json`.

## Measurements in detail

### Binary size

- Blood: 1,102,624 B. A hand-cross-built Linux arm64 binary (see Checks) was
  1,045,720 B; a `BLOOD_CPU=generic` Linux x64 build was 1,149,792 B.
- Bun compiled locally (baseline, minified, Bun 1.4.5): 109,381,808 B.
  The actually published v1.1.0 `drop-linux-x64` asset (Bun 1.3.12 per
  `release.yml`) is 99,830,080 B. A non-minified AVX2-target local build
  measured 109,459,632 B — the runtime, not the app, dominates either way.

### Start until the link works

First HTTP 200 on the printed URL, from process start:

| Fixture | Blood `ms_to_first200` | Bun `ms_to_first200` | Blood `ms_to_printed` | Bun `ms_to_printed` |
|---|---|---|---|---|
| One small file | 20.0 [12.7–52.3] | 88.9 [67.5–347.2] | 12.1 [11.4–13.1] | 85.2 [64.5–338.8] |
| Folder, 10,000 files | 70.1 [58.0–76.0] | 170.8 [139.6–217.9] | 54.9 [52.8–63.6] | 168.2 [137.3–215.4] |

Both startup costs are dominated by loading/indexing the share (the folder
fixture) and process start; both are far below human perception. The gap is
real but user-invisible.

### Memory at rest (current and peak)

`VmRSS` 0.5 s after the link works, and peak `VmHWM` since start (what
#34 asks for as "peak memory at rest"):

| Fixture | Blood VmRSS | Blood VmHWM | Bun VmRSS | Bun VmHWM |
|---|---|---|---|---|
| One small file | 9,588 [9,572–9,588] | 9,588 [9,572–9,588] | 40,028 [38,484–41,996] | 40,836 [39,632–43,056] |
| Folder, 10,000 files | 13,584 [13,548–13,596] | 13,584 [13,548–13,596] | 52,396 [52,064–52,652] | 56,380 [55,540–57,016] |

(kB throughout.) The Blood process never exceeds its at-rest footprint;
Bun's peak sits ~0.8–4 MB above its settled RSS.

### Memory during a 1 GiB download

`VmHWM` after a complete 1 GiB download to `/dev/null`:

- Blood: 9,628 [9,624–9,628] kB, versus 9,576–9,588 kB before the transfer —
  flat, as designed (sendfile from disk, ADR 0002/0003; the #29 spike
  measured +40 KiB over a 2 GiB download).
- Bun: 43,384 [41,120–43,696] kB after the transfer (pre-transfer readings:
  median 43,592 [41,664–43,796] kB; in these runs the post-transfer
  reading was marginally below the pre-transfer one) — flat within noise.

### Memory during a 1 GiB upload

`VmHWM` after `POST /_/upload` with a 1 GiB file (`--max-upload 2gb`):

- Blood: 1,058,324 [1,058,324–1,058,336] kB (1.01 GiB). This matches the
  #32 measurement (1,058,156 kB) to within 168 kB.
- Bun compiled: 2,137,788 [1,353,332–2,139,744] kB (2.04 GiB median) — the
  whole multipart body plus the parsed file coexist at peak in most runs
  (one run peaked lower at 1,353,332 kB). Post-upload RSS varied widely
  (552,360–1,073,968 kB) with GC timing; `VmHWM` is the peak either way.
  Every recorded run passed the script's validation (curl exit 0, HTTP 200,
  response `fileSize` equal to the 1 GiB payload).
- Discrepancy noted honestly: #32 reported 1,494,560 kB (1.43 GiB) for the
  Bun reference with the same stated VmHWM method. That figure did not
  reproduce here: both the compiled binary (5 runs) and `bun run index.ts`
  (2 tie-out runs via a shim, 2,143,588 and 2,144,368 kB) peaked at
  ~2.04 GiB with `curl -F`. The Blood side reproduces #32 exactly, so the
  method is the same; the Bun difference is likely the upload client or
  GC/buffering path in that earlier single sample. The script-bound numbers
  above are the ones to trust for both sides.

### Download speed, 1 GiB, same machine

Loopback to `/dev/null`:

- Blood: 0.537 s [0.488–1.065] median wall; 1,906.9 [961.5–2,098.4] MiB/s.
  Run 0 (1.065 s) is a cold-cache outlier; runs 1–4 are 0.488–0.539 s.
- Bun: 0.511 s [0.466–0.520]; 2,003.9 [1,969.2–2,197.4] MiB/s.

At ~2 GiB/s both are kernel/filesystem-bound on loopback; call it parity.
Real Wi-Fi speed is **NOT MEASURED**: this session has no Wi-Fi interface,
phone, or second device (interfaces are `lo`, `eth0`, `tailscale0` on a
server VM). The one earlier phone-side item is also still open from #31.

### Upload accept time

Time for `curl -F` to deliver 1 GiB and get HTTP 200: Blood
1.647 [1.528–2.306] s versus Bun compiled 5.299 [4.627–7.090] s. Not asked
explicitly by #34, recorded because the same runs produced it.

## Checks

| Check (#34) | Result | Evidence |
|---|---|---|
| Contract tests, macOS arm64 + Linux x64 | Linux x64: 37/37 pass locally on this head. macOS arm64: covered by `blood.yml` on this PR (sending + receive + alias); **NOT MEASURED in this session** (no Mac available here) — see the PR's green checks on the merged head | Local run below; CI matrix in `.github/workflows/blood.yml` |
| Linux arm64 build + smoke | Built by cross-compiling (below); `--version` and serve+download smoke pass under `qemu-aarch64`. Not real hardware, not in CI | `ELF64 AArch64`, 1,045,720 B; qemu smoke printed `1.1.0` and downloaded `hello world` with HTTP 200 |
| Linux x64 without AVX2 | Default Blood binary dies with SIGILL on a no-AVX2 CPU model; a `BLOOD_CPU=generic` build runs and serves there. Real pre-AVX2 hardware: **NOT MEASURED** | `qemu-x86_64 -cpu qemu64`: default binary exit 132 (`Illegal instruction`), generic binary `--version` exit 0 and a served download HTTP 200 |
| Intel Macs | **Unsupported as-is.** No real-hardware test | Blood v0.0.19 release assets are only `linux-arm64`, `linux-x86_64`, `macos-arm64` — there is no `macos-x86_64` compiler archive, so the pinned compiler cannot be installed on an Intel Mac from the official release; cross-compiling a produced binary needs an Apple SDK, which this Linux host does not have (not attempted). Bun today ships `drop-darwin-x64` |
| Oldest macOS | **NOT MEASURED** (no Mac in this session; CI uses floating `macos-latest`) | Compiler floor only: Blood's own docs require macOS 15+ arm64 for the compiler archives (`blood/AGENTS.md`, v0.0.19 `UPGRADE.md`). The produced binary's macOS floor is unverified. Bun's repo documents no macOS floor either |
| Oldest glibc (Linux x64 binaries) | Blood effectively needs glibc **2.36+** (`GLIBC_ABI_DT_RELR` + symbols to `GLIBC_2.34`); published Bun needs up to `GLIBC_2.25` | ELF inspection (`readelf -V`/`-d`) plus a runtime test: the Blood binary fails under an extracted glibc 2.35 loader (below). Execution on glibc 2.36 itself: **NOT MEASURED** — this host has glibc 2.43 |
| One-hour run | **NOT MEASURED as a literal hour.** Bounded 300 s soak completed cleanly (below) | `blood/measure34-soak.py`, log in `docs/blood-rewrite-soak.log` |
| Current Blood release + upgrade cost | v0.0.19 is still the only and latest release; pinned version = latest, so there is nothing to upgrade to and no measured upgrade breakage exists | GitHub API `releases/latest` and `tags` both return only `v0.0.19` (2026-12-22) |

Local gates on this head (Linux x64, Blood 0.0.19):

```text
$ blood/check-version.sh
ok: drop version 1.1.0 matches package.json, blood/main.blood and blood/package.blood
$ (cd blood && blood check && blood lint && blood test && blood build)
ok: check
lint exit=0 (advice only, in deps and pre-existing test code)
ok listed=0 picked=232 executed=232 passed=232 failed=0 skipped=0 refused=0
ok: built drop.main -> drop
$ DROP_BIN="$PWD/blood/drop" bun test tests/contract/cli.test.ts \
    tests/contract/download.test.ts tests/contract/folder.test.ts \
    tests/contract/lifecycle.test.ts tests/contract/receive.test.ts \
    tests/contract/alias.test.ts
 37 pass / 0 fail / 321 expect() calls
```

### Linux arm64 cross-build, as actually done here

`blood build --target aarch64-linux-gnu` exists, but from this x86_64 host it
failed in stages until an arm64 sysroot was assembled by hand from Ubuntu
cross packages extracted into scratch space (no system install): first
`bits/wordsize.h` missing, then `asm/socket.h`, then link errors for
`Scrt1.o`/`crtbeginS.o`/`libgcc_s.so.1`. With `BLOOD_CC` pointed at a clang
wrapper adding `--sysroot` and the extracted include/lib paths
(`libc6-dev-arm64-cross`, `libc6-arm64-cross`,
`linux-libc-dev-arm64-cross`, `gcc-14-aarch64-linux-gnu-base`,
`libgcc-14-dev-arm64-cross`, `libgcc-s1-arm64-cross`) the build succeeded.
Takeaway: an arm64 artifact is producible today, but only with an unofficial,
undocumented cross setup — there is no arm64 CI job and no supported recipe
in the repo. Smoke was under `qemu-aarch64 -L <loader root>`, not hardware.

### Older CPUs without AVX2

Blood's Linux x64 target is x86-64-v3 (AVX2/BMI2) unless `BLOOD_CPU=generic`
is set (v0.0.19 `UPGRADE.md`; `blood/AGENTS.md`). Verified with
qemu-user (10.2.1, extracted from the Ubuntu package, not installed):

- Default binary under `qemu-x86_64 -cpu qemu64` (no AVX2/BMI2): SIGILL,
  exit 132, before printing anything.
- `BLOOD_CPU=generic` binary under the same model: `--version` exit 0, and a
  served download returned the right bytes with HTTP 200.
- The Bun baseline binary also SIGILLs under `qemu64` — that CPU model is
  below even x86-64-v2, so this does not prove Bun baseline fails on real
  pre-AVX2 hardware; it only proves the generic Blood path exists and runs.

Shipping consequence: replacing today's single baseline Linux x64 artifact
with Blood means either dropping pre-AVX2 CPUs or publishing and testing a
second `generic` artifact.

### glibc floors

ELF inspection (`readelf -V` version needs, `readelf -d`): the Blood
binary references symbols up to `GLIBC_2.34` *and* carries `DT_RELR`
packed relocations requiring `GLIBC_ABI_DT_RELR` — the ABI version glibc
2.36 provides for that mechanism. The published Bun v1.1.0 binary
references up to `GLIBC_2.25` with no `DT_RELR`; the local Bun 1.4.5
rebuild references up to `GLIBC_2.17`. Runtime check (this session):
under an extracted Ubuntu glibc 2.35 loader the Blood binary fails
immediately — `version 'GLIBC_ABI_DT_RELR' not found`, exit 1 — while
the published Bun binary runs (`--version` prints `1.1.0` on this host).
In distro terms Blood needs glibc 2.36+ — the upstream version that
introduced `GLIBC_ABI_DT_RELR` — where published Bun runs on glibc
2.25+ systems. Running the Blood binary *on* a glibc 2.36 system was
NOT MEASURED (only the 2.35 failure and this host's 2.43 are observed).

### Bounded soak (the accelerated stand-in for the one-hour run)

`blood/measure34-soak.py` served the 1 GiB fixture from the Blood binary
for about 300 s (the loop finishes its in-progress cycle after the
deadline), looping: one complete download, one download cancelled after
~1 MiB (SO_LINGER reset), and one round of 4 parallel complete downloads.
Samples every ~5 s of `VmRSS`/`VmHWM` and open FD count (`/proc/<pid>/fd`).

```text
counts={'complete': 231, 'cancelled': 231, 'parallel_rounds': 231, 'errors': 0}
sample 0    9528 kB  fds=7
sample ~95  11232 kB  fds=7
sample 300  11252 kB  fds=7
final_page_http=200 final_curl_rc=0  server_exit=0
```

RSS rises ~1.7 MB during the first ~95 s (warm-up) and then plateaus:
+20 kB from ~95 s to ~300 s. Every FD sample (taken between cycles) was 7.
No crash, no error in 231 + 231 + 924 downloads. This is 5 minutes, not an hour; the
plateau shape is encouraging but a literal one-hour run remains unmeasured.
Full log: `docs/blood-rewrite-soak.log`.

## Workarounds shipped during the rewrite

Everything Blood did not provide had to be built or bridged. In rough order
of arrival (issue refs are the #17 sub-issues):

- **Raw-socket download path with `sendfile`** (#20 spike, ADR 0003; landed
  in #28/#29): Blood's `pkg/http` server sends `Outcome.Pull` responses
  chunked with `Connection: close`, and a buffered `Outcome.Reply` would
  load whole files into memory. The Blood server therefore runs its own
  accept loop on `std.sys.Net`, parses request heads with `http.next_head`,
  writes the exact `Content-Length` head by hand, and streams files with
  `Net.sendfile` in 256 KiB calls. The ownership checker rejected moving a
  connection fd into a forked task, so a bounded worker pool receives fds
  over a channel; stop wakes blocked sends via raw-fd `shutdown_write`.
- **Folder tar streaming** (#30): ported the TS tar sizing/streaming to
  Blood's `tar` package — precomputed exact size, ~512 KiB batches for small
  entries, chunked pass-through for large ones, zero-padding for files that
  shrink mid-download, connection closes short (never padded) for vanished
  files.
- **Multipart parser from scratch** (#27): Blood forms were URL-encoded
  only. The raw-socket upload reader tracks lengths in `u64` end to end
  (#32), so `--max-upload` above ~4 GiB works instead of being rejected.
- **QR code generator ported** (#25): no package existed.
- **Views embedded by generation** (#24): there is no embed facility, so
  `blood/generate_views.py` generates `blood/views.blood` from `src/views/`;
  CI runs it with `--check` so drift fails the build.
- **Named LAN interfaces via FFI** (#23): `std.sys.Net.local_addrs` returns
  addresses without names, so `blood/pkg/ifaddrs/` wraps `getifaddrs`
  (`ifaddrs_shim.c`) behind `allow_ffi`. #31 also added an FFI `getcwd`
  symbol for `std.sys.cwd`.
- **mDNS responder hand-written** (#33): a pure DNS codec
  (`blood/mdns.blood`) plus `blood/mdns_shim.c`, an FFI call that sets
  `SO_REUSEADDR`/`SO_REUSEPORT` and `IP_MULTICAST_IF` before bind — Blood's
  bind sets neither, and port 5353 must be shared with the system responder.
- **Stop-signal plumbing** (#26, hardened in #31): keyboard poller and
  countdown ticker ported; on Linux the `signalfd` watcher must be opened
  before worker threads exist (blocked-mask semantics), and partial request
  heads are read in poll slices so stop is noticed within ~50 ms.
- **Ports of the small pieces**: argument parser and help text (#21), slug
  words and generator (#22), MIME table and `Content-Disposition` encoding
  (including TS astral-character parity, #29), template substitution (#24).

Accepted divergences found along the way (not blockers, recorded in their
PRs): multipart filenames percent-decode `%22`/`%0A`/`%0D` where Bun keeps
them literal (#32); non-UTF-8 file names are dropped by Blood's `Fs.list`
where TS lossy-decodes them (#30).

## Known risks

Beyond Drop's own code:

- **Pre-alpha compiler, first release.** v0.0.19 (2026-12-22) is Blood's
  first public pre-alpha release. Its own release notes warn it "will change
  significantly with no backward compatibility before 1.0" and that APIs,
  syntax and local cache formats may change between 0.x releases. The pinned
  compiler is also the latest there is, so the cost of the next upgrade is
  completely unmeasured — there is no historical example.
- **Ownership-checker gaps.** Documented upstream (`.github/SECURITY.md` in
  the Blood repo, linked from #17) and in the release notes' known issue
  (`f(p, g(mut p))` can hand `f` a value after `g` changed it). Drop's
  raw-fd bookkeeping in the server is exactly the kind of corner where such
  gaps matter (see ADR 0003's consequences).
- **Build provenance.** Release archives are built by Blood's private CI,
  are not byte-for-byte reproducible, and are pinned here by SHA-256
  (`blood/AGENTS.md` install recipe). Shipping binaries built by a
  day-old pre-alpha toolchain from a private pipeline is a supply-chain
  posture change versus building from public Bun releases.
- **Platform regressions versus today's artifacts** (evidence in Checks):
  glibc 2.36 floor vs 2.25 published; AVX2-default vs baseline CPU target (generic
  build untested in any release matrix); Intel Mac dropped; Linux arm64
  buildable only through a hand-assembled cross sysroot with no CI job;
  produced-binary macOS floor unknown.
- **FFI surface.** The `ifaddrs` and mDNS C shims and the `getcwd` symbol
  sit outside Blood's effects/ownership safety story and need a working
  host C toolchain (the arm64 cross-build friction above came from the shim
  compile/link, not from Blood codegen).
- **Unaudited crypto/TLS in Blood**: not used — Drop stays plain HTTP as
  before, per spec #17. Listed here only because it bounds where Blood
  could be trusted next.

## What would change this recommendation

Revisit — and plausibly ship — when most of these hold:

1. Blood reaches 1.0, or at minimum a second 0.x release exists and this
   repo has measured what upgrading pinned v0.0.19 to it costs (the real
   upgrade experiment this doc cannot run yet).
2. The support-floor decisions are made explicitly: glibc 2.36 acceptable
   (or a static/musl build), a `BLOOD_CPU=generic` Linux x64 artifact in the
   release matrix if pre-AVX2 CPUs stay supported, and Intel Mac either
   supported via an SDK cross-build in CI or consciously dropped.
3. Linux arm64 has a supported build recipe and a CI job (today: hand-built
   sysroot + qemu smoke only).
4. The produced binary's oldest macOS is measured on real hardware
   (CI's floating `macos-latest` is not a floor).
5. A literal one-hour soak and a real Wi-Fi/phone download are run
   (today: 300 s loopback soak, plateau clean; phone check open since #31).

Until then the Bun build stays the shipped product and `blood-rewrite`
stays the experiment. That is the whole of the "wait": the rewrite works,
and the reasons to hold are upstream maturity and floors, not Drop defects
found by these measurements.

No follow-up release/install/npm work is started by this issue (out of
scope per #17); if the maintainer later decides to ship, those are separate
issues.

## Appendix: every measured run

From `blood/measure34.py` (5 runs per cell). `docs/blood-rewrite-results.json`
holds the same values machine-readably, including `ms_to_printed` and
pre-transfer peaks.

| Binary | Kind | Run values |
|---|---|---|
| Blood | startup_file ms_to_first200 | 52.3, 20.0, 16.5, 12.7, 24.0 |
| Bun | startup_file ms_to_first200 | 347.2, 77.6, 88.9, 94.8, 67.5 |
| Blood | startup_folder10k ms_to_first200 | 74.9, 70.1, 58.0, 66.4, 76.0 |
| Bun | startup_folder10k ms_to_first200 | 192.7, 139.6, 217.9, 166.0, 170.8 |
| Blood | startup_file rest VmRSS kB | 9572, 9588, 9584, 9588, 9588 |
| Bun | startup_file rest VmRSS kB | 38484, 39828, 41996, 40028, 40116 |
| Blood | startup_folder10k rest VmRSS kB | 13584, 13588, 13548, 13584, 13596 |
| Bun | startup_folder10k rest VmRSS kB | 52424, 52396, 52064, 52652, 52256 |
| Blood | download_1gib wall s | 1.065, 0.539, 0.526, 0.537, 0.488 |
| Bun | download_1gib wall s | 0.482, 0.466, 0.511, 0.515, 0.520 |
| Blood | download_1gib VmHWM-after kB | 9624, 9628, 9628, 9628, 9628 |
| Bun | download_1gib VmHWM-after kB | 43280, 41120, 43384, 43696, 43524 |
| Blood | upload_1gib wall s | 2.306, 1.647, 1.683, 1.612, 1.528 |
| Bun | upload_1gib wall s | 4.627, 4.947, 6.034, 5.299, 7.090 |
| Blood | upload_1gib VmHWM-after kB | 1058328, 1058336, 1058324, 1058324, 1058324 |
| Bun | upload_1gib VmHWM-after kB | 2137980, 1353332, 2139744, 2137788, 2102320 |

All download runs transferred exactly 1,073,741,824 bytes with HTTP 200;
all upload runs answered HTTP 200. The `bun run index.ts` tie-out (2 runs,
same script via an `exec bun run …/index.ts` shim) gave upload VmHWM of
2,143,588 and 2,144,368 kB, essentially identical to the compiled Bun
numbers. Its folder startups were 204.3 ms (inside the compiled range
139.6–217.9 ms, median 170.8 ms) and 243.9 ms (above it); with only 2
runs and a different launch path, no startup agreement is claimed. At-rest peak
(`VmHWM`) values behind the median table: Blood file 9572, 9588, 9584,
9588, 9588; Bun file 39632, 40836, 43056, 40636, 41152; Blood folder
13584, 13588, 13548, 13584, 13596; Bun folder 56380, 57016, 55920,
56524, 55540 (kB).
