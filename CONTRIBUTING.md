# Contributing

Thanks for your interest in Drop! This is a personal portfolio project, but issues and suggestions are welcome.

## Getting Started

```bash
git clone https://github.com/husseymarcos/drop.git
cd drop
bun install
```

## Scripts

| Command | Description |
|---------|-------------|
| `cd blood && blood build` | Build the binary at `blood/drop` |
| `cd blood && blood check && blood lint && blood test` | Check and test the binary |
| `DROP_BIN=blood/drop bun test` | Run the contract, npm, installer and site tests |
| `bun run lint` | Run ESLint |
| `bun run lint:fix` | Fix auto-fixable lint issues |
| `bunx tsc --noEmit` | Type check without emitting |
| `python3 blood/generate_views.py` | Embed `views/` after editing it |

## Pull Request Process

1. Fork the repository.
2. Create a branch: `git checkout -b feature/my-feature`.
3. Make your changes.
4. Ensure tests pass: `blood test` in `blood/`, then `DROP_BIN=blood/drop bun test`.
5. Ensure linting passes: `bun run lint`.
6. Push and open a pull request.

## Code Style

- The binary is Blood; read [blood/AGENTS.md](./blood/AGENTS.md) first.
- The site and tests are TypeScript with strict mode and no barrel files.
- Dependencies are passed in, not global.
- TDD when adding new features.
