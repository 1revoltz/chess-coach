# Decisions

Choices made while building without someone to ask. Newest stage last.

## General

- **The repository is public, so no real games are in it.** Samples are synthetic (Stockfish playing
  badly on purpose, invented names) and the username is typed in the interface, not hard-coded.
- **`node:sqlite`** instead of a native package: nothing to compile on Windows. Needs Node 22.13+.
- **`node:http`** with a small route table instead of a framework; the API has about 15 routes.
- **Preact + `cm-chessboard`** (MIT, Wikimedia pieces). Chessground is GPL and this project is MIT.
- **Paths of programs live in `.env`, not in the interface.** A web page must not be able to choose
  which program the server runs. Username, depth and coach model are in the interface.
- **Local-only server:** binds to 127.0.0.1, checks `Host` (DNS rebinding) and `Origin`, and only
  accepts JSON on writes, which forces a preflight that is never answered.

## Stage 1: import

- A month is cached for good once it was fetched at least a day after it ended. The current month is
  asked again with its ETag.
- All time classes are imported; variants (Chess960 etc.) are skipped and counted.
- The User-Agent is generic. `CHESSCOM_CONTACT` adds a contact if wanted; the app never adds one alone.
- If the API is unreachable **and** there are no games yet, sample games are loaded with a notice. They
  are deleted after the first real import. An unknown username does not load samples.

## Stage 2: analysis

- Judgments use the Lichess rules: drop in winning chances of 0.1 / 0.2 / 0.3, plus its rules for
  mates created and lost. ACPL caps each evaluation at 10 pawns, also like Lichess. Numbers still differ
  a little from lichess.org because engine version and depth differ.
- A move equal to the engine's choice is never marked as an error.
- Default depth 16, at most 8 s per position. A 74-move game took about 18 s with 2 threads.
- The 10 newest games that an import added are analyzed after it; the rest on demand. An import without new games
  analyzes nothing. The queue is in memory: closing
  the app drops what is waiting, not what is done.
- Phases: opening = first 10 moves; endgame = at most 6 pieces besides kings and pawns.
- Time per move is not computed for daily games.
- Without Stockfish the app says so and does not analyze. A fake engine exists only for the tests:
  invented evaluations would be worse than none.

## Stage 3: coach

- The CLI runs as `claude -p` with `--tools ""`, `--strict-mcp-config`, `--safe-mode` and
  `--setting-sources ""`: no tools, no MCP servers, no personal settings or CLAUDE.md. `ANTHROPIC_*` and
  `CLAUDE_CODE_USE_*` variables are removed from its environment, so it can only use the plan login.
- These flags were checked against the real CLI (2.1.354) talking to a fake local API. No real model
  was called.
- **The PGN is never sent.** The coach gets facts computed from the parsed moves: positions as piece
  lists, evaluations from the player's side, engine lines described in words. Player names and PGN
  comments are left out, which removes the prompt-injection path instead of only warning about it.
- The server picks up to 6 candidate moments (my mistakes and blunders, worst first) and the schema only
  accepts those. Moves shown in the interface come from Stockfish, not from the coach's text.
- Text from the coach is scanned for moves that are neither in the game nor in an engine line. They are
  shown as a warning instead of being retried, because a retry would spend plan usage without asking.
- Attackers and defenders of every attacked piece are computed by the app and sent with each moment. In the
  first real lessons the coach was right when it repeated the engine and wrong when it worked out alone
  who controls a square. The fixed rules now forbid that; no check catches it, unlike invented moves.
- Material along a line counts promotions, and is left undefined when the line is cut mid-exchange.
- The coach sees the clock after moves 10, 20, 30 and 40, to link late blunders to early time use.
- History is only sent with 5 or more analyzed games, so the coach cannot see a "pattern" before that.
- `--resume` needs the session stored by Claude Code on the same machine. If it is gone, the question
  is sent again with the full context.
- Asking for a new lesson replaces the old one and its conversation, after a confirmation.
- On Windows an npm install only has a `claude.cmd` shim, which Node cannot start without a shell. The
  app reads the package behind it and starts the real program.

## Stage 4: copy for the coach

- Everything is one valid PGN: the summary is the comment before the first move, so the same text can
  be pasted in a chat or in Lichess.
- Errors of both sides get a mark (`?!`, `?`, `??`), the better move and the engine line as a variation;
  the summary lists only my mistakes and blunders.
- If the browser blocks the clipboard, the text is shown to be copied by hand.

## Stage 5: training, patterns, backup

- Training accepts the engine's move and any other move that Stockfish does not call at least an
  inaccuracy, because positions often have more than one good move. Such moves are checked live.
- Solved positions come back after 1, 3, 7, 21 and 60 days; missed ones after 10 minutes.
- Patterns need 5 analyzed games, the same limit the coach has. Openings are grouped by family and color.
- A backup import only adds. It never replaces an analysis, lesson or training progress, and it is all or
  nothing. Settings (except a missing username) and coach session ids are not in the file.

## Delivery

- `npm start` always builds first: a few seconds more, but never an old build after `git pull`.
- CI runs on Linux and Windows. The test with a real Stockfish only runs on Linux.

## Language and privacy

- The whole project is in English: interface, messages, prompts, coach rules and docs. Only the coach's
  answers have a language setting, from a fixed list, with English as the default.
- The language is sent with every prompt, because a resumed session keeps the system prompt it started with.
- Dates and numbers follow the browser's locale.
- `CLAUDE.md` is in the repository because it only holds project rules that help any contributor. Personal
  notes go in `CLAUDE.local.md`, which git ignores.

## Game log

- The log replaces a hand-kept spreadsheet. It lists analyzed games and is computed on every request, so
  nothing has to be kept in sync.
- The decisive phase and main error are chosen by the coach from a fixed list. Without a lesson, or with one
  written before the log existed, they stay empty instead of being guessed from the numbers.
- CSV cells that start with `=`, `+`, `-` or `@` get a leading apostrophe, because a spreadsheet would run them
  as formulas. Dates are `YYYY-MM-DD` and the file has a byte order mark, so Excel reads the accents.

## Reviews

- A review covers the analyzed games that are in no review yet, and is offered from five on. The app only shows
  a notice; Claude runs on a click.
- The server computes the observations and the coach can only cite them by id. The screen shows the server's
  text, so a wrong number from the coach cannot replace the real one. Patterns with an unknown id are dropped.
- The trend compares games of the same time class only. Rapid against blitz looks like progress and is not.
- Speed and time trouble are blamed only when the blunder rate there is at least 1.5 times higher, inside one
  time class. A first version only counted fast blunders, and a real review took them for the main problem of
  a player whose fast moves were no worse than the slow ones.
- An opening is called weak from three games on and only if its ACPL is above the player's average.
- The previous focus is sent along, so the next review can follow up on it. Sample games are never reviewed.

## Think first

- The analysis is hidden by the interface only; the API still returns it. The goal is a habit, not secrecy.
- Games that already have a lesson open as before, because the lesson gave the answers away.
- A guess is saved once and cannot be redone, so it always means "before seeing the analysis". Skipping is
  saved as an empty guess and the coach is not told about it.
- Errors are mistakes and blunders, as in the rest of the app. A marked inaccuracy gets its own line instead
  of counting as right or wrong.
- There is no limit of marked moves. The first version stopped at 3, but a game can have more errors than that.
  Marking everything is no shortcut, because the report also lists the marked moves that were fine.

## Game screen

- The coach is beside the board and scrolls inside its own panel, with the question field always in view. The
  numbers and charts are below. On narrow screens everything is one column and only the page scrolls.

## Try moves

- Tried moves use the depth of the saved analysis and the same thresholds, so the judgments can be compared.
- They are not saved. Positions of the game reuse the saved analysis.
- A question to the coach carries the line on the board. The browser sends only the moves and the server computes the
  facts again, so the coach never explains something Stockfish did not check. Only the last 12 moves have evaluations.
- The question keeps the line and its known moves, so later answers about it are not flagged as invented.
- Hidden, like the rest of the analysis, until the player marks their errors or skips.

## Rating

- The chart uses every imported game, analyzed or not, one time class at a time, because their ratings are
  separate scales. The scale does not start at zero: a change of 50 points would be invisible.
- Games are evenly spaced, like in the other charts. Dates are on the axis and in the tooltip.

## Coach usage

- Tokens come from Claude Code's own result, per call. Tokens sent include the cached ones.
- Shown in tokens, not money: the plan is not billed per token, and prices would go out of date.
- Answers the app rejects are counted; calls that end in an error are not, nor are simulated ones. Calls made
  before this existed are not recovered.
- Usage is about this computer, so it is not in the backup.

## Skill

- The skill has no record of past games: the app keeps it. It is generic, and takes the level and the language
  from the player.

## Lichess and PGN

- Games of every site belong to the Chess.com username, which stays required. All of them count together in the
  statistics, reviews and training, because the errors are the player's own. Ratings are separate scales, so the chart
  has one series per site, and none for PGN games.
- Lichess games come oldest first and are saved in batches, so an interrupted download continues from where it
  stopped. Each import goes back 30 days, because Lichess filters by when a game started and correspondence games end later.
- The download is never retried by itself: after a 429, Lichess asks to wait.
- `CHESSCOM_CONTACT` is not sent to Lichess: it was given for Chess.com.
- A PGN game needs a result, because statistics depend on it. A missing date becomes the import date, and a missing
  time control becomes "Other".
- The address of a game identifies it across sources, so a PGN downloaded from a site and the same game imported from it
  are not counted twice. Without an address, the id is a hash of players, date and moves.
- Only PGN games can be removed: the others would come back with the next import. It is how a wrong side is corrected.
- The opening of a PGN is free text by someone else. It is shown, but never sent to the coach.
