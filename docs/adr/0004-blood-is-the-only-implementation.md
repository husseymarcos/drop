# Blood is the only implementation

Drop 1.2.0 shipped the native Blood binary while the original Bun app stayed in `src/` with its own tests, so every rule existed twice and the architecture docs described the copy nobody installs. We removed the Bun app instead of keeping it as a fallback. Blood is pre-alpha, and `docs/blood-rewrite.md` had advised waiting, but a fallback that is not released goes stale; the contract tests in `tests/contract/` hold the behaviour any implementation must keep, and the Bun app is in git at `a3cc922`.

## Consequences

- Bun and TypeScript remain for the landing page, the npm launcher's tests and the contract tests, not for the server.
- The pages people see live in `views/`. The binary embeds them through `blood/generate_views.py`, and the site imports the same files.
- Going back means reviving the Bun app from git and passing the contract tests.
