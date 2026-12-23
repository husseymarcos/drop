## Project goal

**Drop** is a high‑performance ephemeral server to share files **only over the local network (LAN)**.

- **Input:** CLI with `drop -f <file> -t <time>`.
- **Output:** An ephemeral local URL (e.g. `http://<IP>:<port>/<slug>`) that another device on the same network can use to download the file.
- **Constraint:** When `-t` expires, the server shuts down and the data is wiped (RAM/temp), without persisting to disk.

Nothing should be uploaded to the internet; all traffic stays on the LAN.

## CLI interface (contract)

```bash
drop -f <file> -t <time>
```

| Flag | Meaning |
|------|---------|
| `-f`, `--file` | Path to the file to share (required). |
| `-t`, `--time` | Time until the drop expires. Flexible format: `5m`, `1h`, `90s`, or seconds (`300`). |
| `-p`, `--port` | Port to run the server on (default: 8080). |
| `-h`, `--help` | Show help message. |

The process must: read the file, start the HTTP server, generate a unique slug, print the local URL and, when `-t` expires, shut down and clean up.

## Stack and conventions

- **Drop itself** is written in Blood, in `blood/`. Read `blood/AGENTS.md` before editing it.
- **The landing page** (`site/`) and the tests in `tests/` are TypeScript on Bun.
- **The pages people see** are in `views/`, shared by both. Run `python3 blood/generate_views.py` after editing them.

## Coding conventions

1. **No barrel files** in TypeScript: export directly from where things are defined.
2. **Test-driven development**: write tests first, through the module's interface.
3. **Prefer built-in libraries**: Blood's `std` and packages, or Bun's.
4. **Dependencies are passed in**, so tests can replace the clock, network and terminal.

## Architecture

The module map is in `ARCHITECTURE.md`, the domain language in `CONTEXT.md`, and decisions in `docs/adr/`.

## Things to avoid

- Do not persist files to disk permanently.
- Do not depend on external services or cloud storage for the transfer.
- Do not use Node/npm where the repo uses Bun (`site/`, `tests/`).

## How to use this file

- Read this document when starting a session in the repo.
- Use `README.md` for product vision and end‑user usage.
- Follow the rules in `.cursor/rules/` when applicable.
