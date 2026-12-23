# Architecture

Drop is an ephemeral file-sharing server with three primary constraints:

1. **No persistence** — Drop never writes to disk. Shared files stream from where they already are; uploads live only in RAM.
2. **LAN-only** — Traffic never leaves the local network.
3. **Self-destructing** — Drops expire after a set duration; the server then stops and the process exits.

Drop is written in Blood. Everything that ships in the binary is in `blood/`.

## Directory structure

```
blood/                       # the drop binary
├── main.blood               # wires one run: load, bind, print the card, serve, stop
├── args_parser.blood        # flags, durations, sizes
├── help.blood
├── cli/
│   ├── share_urls.blood     # the links to print
│   ├── stop_signal.blood    # expiry, q, Ctrl-C, SIGINT, SIGTERM
│   └── terminal_output.blood  # share card and live status
├── drop.blood               # Drop, DropAddress, DropContent, DownloadSource
├── drop_ledger.blood
├── slug_generator.blood
├── file_loader.blood
├── tar_stream.blood
├── server.blood             # sockets, workers, bodies in and out
├── request_dispatcher.blood
├── download_handler.blood
├── upload_handler.blood     # UploadIntake and drop creation
├── multipart.blood          # multipart/form-data parser
├── template.blood           # {{VAR}} pages
├── views.blood              # generated from views/
├── mdns.blood               # --alias publishing
├── lan-address.blood
├── qr.blood
└── pkg/ifaddrs/             # network interfaces by name
views/                       # pages and assets people see; also used by the site
site/                        # landing page (TypeScript, built with Bun)
bin/, scripts/               # npm launcher and installer
tests/contract/              # behaviour of the binary, run against DROP_BIN
```

## Model

- **`Drop`** — address, file name, size, MIME type and expiry. It never holds file bytes.
- **`DropAddress`** — `Root` (alias mode) or `Slug`.
- **`DropContent`** — what a drop is made from: its metadata, a `DownloadSource`, and `stored`, the bytes of uploaded files.
- **`DownloadSource`** — where bytes come from: a file on disk, a stored upload, or a folder's entries. Cheap to clone.
- **`DropLedger`** — `create` assigns identity and expiry. `look_up` answers `Live`, `Expired` (410) or `Unknown` (404), and is the only place expiry is decided. `read_stored` lends uploaded bytes one chunk at a time. Releasing the ledger frees everything. See ADR 0001.
- **`load_file`** — turns a path into `DropContent` without reading it. See ADR 0002.
- **`TarStream`** — streams a folder as a tar whose size is known up front.
- **`pick_lan_address`** — the address in the link: `--host`, otherwise Wi-Fi or Ethernet over VPN, container and link-local adapters.

## Server

- **`DropServer`** — `bind_server` takes a port, trying the next ones when it is busy. Fork `serve` into a scope, call `stop`, join, and `close` on every path. Sockets, workers and the stop signal stay inside. See ADR 0003.
- **`dispatch`** — static assets, the root page, and drops by address.
- **`show`** — a drop's page, or a `DownloadPlan` when `?download=1`.
- **`UploadIntake`** — every upload rule: what counts as a file, and the size cap on the declared length, on each chunk and on the total. The server only feeds it body bytes. `create_upload` turns it into a drop.
- **`multipart.Parser`** — knows nothing about Drop.

The upload page and `POST /_/upload` exist only in receive mode.

## Command line

- **`run_drop`** in `main.blood` — one path for sharing and receiving.
- **`run_live_status`** — the only writer to stdout while drops are live: activity messages and the countdown. `main` closes the port first, so its last messages still print and a slow terminal never keeps the link open.
- **`wait_for_stop_watching`** — returns why Drop should stop. On Linux the signal watcher must open before any task is forked.
- **`build_share_urls`** — the LAN link, and the `.local` one when the alias was published.
- **`mdns.Publisher`** — fork `answer`, then `close` to say goodbye.

## Conventions

1. **No disk writes.** Shared files stream from disk, uploads live in RAM.
2. **Dependencies are passed in.** The clock, randomness, network and terminal are Blood services that tests replace.
3. **Test through the interface.** Module tests sit next to the module; `tests/contract/` checks the built binary.
