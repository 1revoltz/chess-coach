# Chess Coach

Local web app: imports Chess.com games, analyzes them with Stockfish, and explains mistakes through
`claude -p`. Reasons behind the design are in `docs/DECISIONS.md`; add new ones there.

## Commands

- `npm run dev`: server and frontend, reloading on changes.
- `npm run check`: lint, types, tests and build. It must pass before a commit.
- `npx vitest run tests/coach.test.ts`: one test file.
- `CHESS_COACH_SIMULATED=1`: fake coach, spends no plan usage. Never call the real one from tests.
- `CHESS_COACH_DATA_DIR`: use a temporary folder when trying things, never the real `data/`.

## Layout

- `src/server`: `node:http` API, SQLite store, import, Stockfish (UCI), analysis queue; `coach/` runs Claude.
- `src/web`: Preact frontend. `src/shared`: types, scores and labels used by both.
- `coach/rules.md`: the coach's editable rules. `tools/fake-claude.mjs`: the simulated coach.

## Rules

- Everything in the repository is in English. Only the coach's answers can be in another language.
- The repository is public. No real games, usernames, names, emails or home paths in code, tests, samples,
  screenshots, commits or pull requests. Sample games are synthetic.
- Stockfish is the only source of moves and evaluations. The coach explains facts computed by the server.
- The coach never gets the PGN, player names or comments, and runs without tools or an API key, only on a click.
- The server listens on 127.0.0.1 only and checks Host and Origin. Program paths are set in `.env`, never by the API.
- It must work on Windows and Linux: no shell commands, no hard-coded path separators.
- Database changes are new entries in `MIGRATIONS`. Old backups must keep importing.
