# Downloads stream from a raw accept loop with sendfile; exact Content-Length stays

Blood's `pkg/http` server cannot send this response. `Outcome.Pull` is always chunked with `Connection: close` on HTTP/1.1, and a buffered `Outcome.Reply` would load the whole file into memory, breaking ADR 0002. Drop's contract needs the opposite shape: an exact `Content-Length` (browsers show progress from it), bytes streamed from disk, and no write deadline cutting off slow readers. Sub-issue #20 prototyped the alternatives in order on Blood v0.0.19. Option 1 works and is the choice: a small accept loop on `std.sys.Net`, request heads parsed with `http.next_head`, the response head written by hand, and the file sent with `std.sys.Net.sendfile` in 256 KiB calls. The wire response is byte-for-byte the Bun server's download response (`Content-Type`, `Content-Disposition` with UTF-8 name, `Content-Length`, `Cache-Control: no-store`), verified with curl against the prototype.

The prototype lives in `blood/spike20/` (its own package, clearly marked SPIKE; the root `blood/` package is untouched). It serves one file at `/file?download=1` and a placeholder page at `/`. Slug/ledger/expiry routing, MIME mapping, real views, uploads and keep-alive belong to the server issues (#28-#30); the interface sketch at the end is written for them.

## Measurements

Environment: Linux x86_64, 4 cores, Blood v0.0.19 (`#5e13f0cd`), loopback. Repeat with `blood/spike20/measure.sh` (builds the binary if needed; needs `python3`, `curl`, `strace`; writes ~7 GiB under `blood/spike20/scratch/` — delete that directory afterwards). Numbers below are from the harness run included in PR for #20.

- **2 GiB intact, flat memory.** A 2 GiB pattern file downloaded over loopback matched sha256 exactly. Server RSS went from 8600 KiB (idle) to a sampled maximum of 8664 KiB during the transfer (+64 KiB). Throughput was 407 MB/s end-to-end including curl writing the file to the same disk (5.28 s). Under `strace -f -e trace=sendfile` (launched under strace; `PTRACE_SEIZE` attach was not permitted in this environment), a 256 MiB download made exactly 1024 `sendfile` calls — one per 256 KiB chunk — confirming the kernel path engages with `Net.Live` and a real file descriptor. The generic fallback (32 KiB `read_at` + `send_from` for virtual layers) would also be flat; it just was not the path taken here.
- **Concurrency.** Three simultaneous 512 MiB downloads all arrived sha256-intact while five `GET /` page fetches took 0.000889 s, 0.000883 s, 0.000645 s, 0.000709 s and 0.001658 s (median 0.000883 s), each answering HTTP 200 with all three downloads verified still transferring and incomplete (output files growing) across the probe window.
- **Slow client.** A client reading 64 KiB every 0.14 s completed a 16 MiB download intact in 37.49 s. There is no write deadline to configure: the raw path never applies one. By contrast `http.Config.write_ms` defaults to 30000 (verified with `blood show http.Config`), so a slow reader under `Outcome.Pull` would have its answer cut at 30 s per write turn unless that default is raised — and every phase of that server has a hard end by design.
- **Mid-download disconnect.** A client that RST the connection after ~1 MiB (`ended` via `SO_LINGER` reset) did not disturb the server: `GET /` answered 200 afterwards and the next download was sha256-intact. Per-connection tasks catch their own `IoError`; a dead peer ends only its task.
- **External stop cuts downloads.** (a) SIGTERM to the server process during a fast 2 GiB download: the client saw EOF 0.03 s after the kill, truncated at 289800192 bytes, and the port refused new connections. (b) In-process lifetime stop (`--stop-after-ms` 3000 with a rate-limited reader): the client was cut at 3.11 s (truncated at 62898515 of 2147483648 bytes) and the server process exited. (c) Lifetime stop also exits with code 0 when other connections hold partial request heads open (scenarios Q5c/Q5d in the harness, the latter under `RLIMIT_NOFILE=64` with 48 partial heads): head reads poll for readability in 50 ms slices and re-check the stop flag between polls, because `shutdown_write` cannot wake a blocked receive — and a poll failure closes that connection instead of falling back to a blocking receive. The stop path sets an atomic flag, `shutdown_write`s every registered connection fd to wake blocked `sendfile` calls, and the poll-driven accept loop (50 ms timeout) notices within one tick. One measurement nuance: with a deliberately slow reader, the client process still takes seconds to observe EOF because it first drains bytes its kernel had already buffered — an early harness run showed a 6.33 s drain gap at a 320 KiB/s read rate. The server-side cut is immediate; client-observed latency for slow readers is dominated by their own socket buffers.

## Rejected options

- **Option 2, `Outcome.Upgrade` socket handover — rejected on wire semantics.** Verified with `blood show http.Outcome`: `Upgrade` delivers the connection to `Exchange.on_upgrade` only after a `101 Switching Protocols` response flushes. `DetachedConn.into_fd` does expose the raw fd (so `sendfile` would be possible afterwards), but the response on the wire is 101, not the 200 with `Content-Length` that browsers and curl need to save a download. No prototype was needed; the signatures settle it.
- **Option 3, chunked encoding — not needed.** It would change visible behaviour (no `Content-Length`, no browser progress) and #17 requires asking on the parent issue first. Unnecessary because option 1 works, so it was not pursued.
- **Buffered `Outcome.Reply`, and `Outcome.Pull` with a raised `write_ms`** — rejected for the reasons in the first paragraph: memory (Reply) and framing/deadline semantics (Pull).
- **`std.sys.Host` as the `needs` of task code — rejected while prototyping.** `blood build` refused it: the worker reachability check rejects the non-shareable extern legs of the Host bundle from forked tasks. Task code must name the exact services it uses (`std.sys.Net`, `std.sys.Fs`, `std.sys.Poll`, `std.sys.Stdio`, `std.tasks.Tasks`). The root `main` may still hold `Host`.
- **Moving a linear `Fd` into `fork` — rejected by the ownership checker.** The prototype pre-spawns a bounded worker pool (64 tasks) that `recv`s connection fds from a `Channel`; the accept loop `send`s each accepted fd. Alternatives tried and refused by `blood check`: moving the fd into the fork job, and borrowing a per-iteration slot across the loop back-edge.

> Update: a forked task may *borrow* a struct that owns the `Fd`. `DropServer.serve` does that, so the listener no longer travels over a channel. Accepted connections still do.

## Consequences and interface sketch for the server/download issues

The server issues (#28-#30) should build on this shape instead of `pkg/http`'s server loop:

```text
// One line per concern; signatures are sketches, not compiled code.

struct DownloadSource {                 // replaces TS DropContent for sending
    file_name: str
    mime_type: str
    size: u64
    kind: FileNear { path: str }        // sendfile(2) per download, fresh fd each time
        | BytesNear { open: ... }       // generated stream (tar): sized pull, plain writes
}

struct StopSignal {                     // shared, cloneable; one per server
    stopped: Shared<Atomic<bool>>
    live_conns: Shared<Mutex<Vec<i32>>> // raw fds; stop_now shutdown_writes each
}
fn stop_now(s: StopSignal) needs { std.sys.Net }

fn serve(listener: Fd, ledger: DropLedger, stop: StopSignal)
    needs { std.sys.Net, std.sys.Fs, std.sys.Poll, std.tasks.Tasks }
    // poll listener with a short timeout so stop is noticed within ~50 ms;
    // accept -> register raw fd -> hand fd to a worker task via Channel.
    // A bounded worker pool (spike used 64) or scope(max_concurrency = N)
    // bounds concurrent downloads; pick the queueing policy deliberately.

fn handle_conn(conn: Fd, ledger: DropLedger, stop: StopSignal)
    needs { std.sys.Net, std.sys.Fs }
    // poll readable in short slices, checking stop between polls (a poll
    // failure closes the connection; never fall back to a blocking recv), then
    // recv until http.next_head says Whole (bounded by ConnLimits);
    // Refused -> the same 404 page the TS dispatcher returns for
    // non-GET/unknown routes (next_head alone would answer 501);
    // route exactly like RequestDispatcher: static asset, upload, GET.
    // Download: write download_head(...) by hand, then stream:
    //   FileNear  -> Net.sendfile in bounded chunks, checking stop between
    //   BytesNear -> pull fixed-size blocks, Net.send each (still exact CL,
    //                because tar size is precomputed like the TS buildTarStream)
    // On any IoError the task closes its fds quietly and ends; the server
    // keeps serving. HEAD and other methods answer 404, as in TS.
```

Details the sketch leaves to those issues, learned from the prototype:

- `http.next_head` needs a resumable scan offset (`mut last_scan`) across `recv_upto` calls; the head is whole at `HeadStep.Whole { head, end }`, and `head.target`/`head.path_len` are byte spans into the recv buffer (copy them out before the next recv).
- The hand-written head must keep the TS header set and ordering. `Content-Disposition` ported exactly for BMP characters, including per-codepoint fallback (`café.txt` -> `filename="caf_.txt"`, `filename*=UTF-8''caf%C3%A9.txt`); for astral characters the fallback differs (TS replaces both UTF-16 surrogates with underscores, Blood iterates codepoints and emits one) — unit tests in `blood/spike20/download.blood` pin the spike behaviour, and exact astral parity is left to the download issue.
- `Connection: close` per response is a spike simplification (one request per connection). Content-Length framing permits keep-alive later; nothing in the contract tests requires either. Decide deliberately in #28.
- Folders have no fd to `sendfile`. The `BytesNear` arm is the open design point: precompute the tar size (the TS server already does), then write generated blocks under the same exact `Content-Length`. Do not fall back to chunked encoding silently (see #18's finding that Bun tar downloads currently arrive chunked — the Blood server should not copy that accident).
- Stop wake-up uses `std.os.from_raw` + `shutdown_write` + `into_raw` on registered raw fds. It worked (blocked sendfile calls woke promptly in measurement Q5b), but raw-fd bookkeeping is the sketch's least safe corner — fd numbers must be unregistered before the owning task closes them, and the server issue should consider whether a `Poll`-based design avoids raw registries entirely.
- Test services cannot use `std.sys.Host` inside forked tasks (see rejected options). Tests provide the exact layers instead.
