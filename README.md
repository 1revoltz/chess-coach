# Chess Coach

A local web app that imports your games from Chess.com, Lichess or a PGN, analyzes them with Stockfish and explains your key
mistakes with an AI coach powered by Claude Code. The coach can write in English or Brazilian Portuguese.

**Stockfish calculates, Claude explains.**

## Features

- **Import** of all your Chess.com games, with finished months cached, and of your Lichess games.
- **PGN:** paste or open games from anywhere, one or many at a time. They count in your statistics, and can be removed.
- **Review:** board, evaluation graph, inaccuracies, mistakes and blunders by the Lichess thresholds,
  ACPL for both sides and time spent per move. Analysis runs in the background.
- **Think first:** a new analysis stays hidden until you mark the moves you think were mistakes, or skip. Then
  you see what you found and what you missed. It can be turned off.
- **Try moves:** drag a piece in any position of an analyzed game. Stockfish judges the move and an arrow shows the
  best reply, in red when it refutes the move. You can keep playing for both sides, and ask the coach about the line.
- **Coach:** one lesson per game, with up to three key moments, a question to ask yourself for each,
  clock usage, one takeaway and a Lichess puzzle theme. You can ask follow-up questions.
- **Copy for the coach:** the annotated PGN with evaluations, clocks, best moves and a summary.
- **Log:** one row per analyzed game, like a spreadsheet, with the decisive phase, main error and lesson from the
  coach. Exports to CSV.
- **Training** with the positions of your own mistakes, repeated over the following days.
- **Patterns:** ACPL, blunders, game phases and openings, from five analyzed games on.
- **Review** every five new analyzed games: the app says when one is due, and with a click the coach explains two
  or three patterns, a focus for the next weeks and a goal.
- **Rating:** your rating after every imported game, one site and time control at a time.
- **Coach usage:** the tokens the coach used on each game and in the month.
- **Backup** to JSON and back.

## What you need

| Program | Why | Required |
| --- | --- | --- |
| [Node.js](https://nodejs.org) 22.13 or newer | runs the app | yes |
| [Stockfish](https://stockfishchess.org/download/) | analysis | to analyze games |
| [Claude Code](https://code.claude.com/docs) with a Claude plan | coach | only for the coach |

## Install on Windows

1. Install Node.js 22 (LTS) and [Git](https://git-scm.com/download/win).
2. In PowerShell:

   ```powershell
   git clone https://github.com/1revoltz/chess-coach.git
   cd chess-coach
   npm.cmd install
   ```

3. Download Stockfish for Windows, unzip it and put the `.exe` anywhere inside the `engines` folder. If
   it closes right away, your processor needs another build: try the more compatible one.
4. For the coach, install Claude Code, run `claude` once and sign in with your plan.
5. Start it. The browser opens by itself:

   ```powershell
   npm.cmd start
   ```

`npm.cmd` avoids the PowerShell error about scripts being disabled; in the Command Prompt plain `npm`
works too.

## Install on Linux

```bash
sudo apt install stockfish          # or put a downloaded binary in ./engines
git clone https://github.com/1revoltz/chess-coach.git
cd chess-coach
npm install
npm start
```

On Arch-based systems, install Node.js with `sudo pacman -S nodejs npm`. Stockfish is in the AUR:
`paru -S stockfish`. You can also put the
[official binary](https://stockfishchess.org/download/linux/) in `engines`.

For the coach, install Claude Code, run `claude` once and sign in with your plan.

## First use

1. Type your Chess.com username. The ten newest games are analyzed after the import.
2. Open a game. Use the arrow keys, or **My next error** to jump between your mistakes.
3. Click **Explain my mistakes**. The coach only runs when you click, and it uses your Claude plan.

For Lichess, add your username there in **Settings** and use **Get new games**. The Chess.com username is still needed: it
identifies the owner of the games. For other games, use **Import PGN** on the games page.

Without internet on the first import, the app loads synthetic sample games and says so.

## Settings

Usernames, Stockfish depth, coach model, coach language and "think first" are on the **Settings** page. Paths, port and other
options go in a `.env` file: copy [.env.example](.env.example) and edit it.

**Coach rules** are in [coach/rules.md](coach/rules.md). Edit the file freely; the next lesson uses it.

To try the coach without spending plan usage, set `CHESS_COACH_SIMULATED=1` in `.env`.

## Privacy and safety

- The server only listens on `127.0.0.1` and refuses requests that come from other sites.
- Games, analyses and lessons stay in `data/`, which git ignores.
- Importing sends your username to Chess.com and, if you filled it in, to Lichess. No account or token is used.
- The coach runs with no tools and without an API key. It gets positions, evaluations and moves, never the
  raw PGN, player names or comments.
- Moves the coach mentions that are not in the game or in the engine lines are flagged on screen.

## Problems

| Message | What to do |
| --- | --- |
| Stockfish was not found | Put the program in `engines` or set `STOCKFISH_PATH` in `.env`. |
| Claude Code was not found | Open a new terminal after installing it, or set `CLAUDE_PATH` in `.env`. |
| Claude Code is not signed in | Run `claude` in a terminal and use `/login`. |
| Your Claude Code is too old | Run `claude update`. |
| Port 4321 is already in use | Close the other window or set `PORT` in `.env`. |

## Development

```bash
npm run dev     # reloads on changes
npm run check   # lint, types, tests and build
```

TypeScript, Node.js (`node:http`, `node:sqlite`), Preact, Vite and Vitest. The code is split in
`src/server`, `src/web` and `src/shared`. Choices are recorded in [docs/DECISIONS.md](docs/DECISIONS.md).

## Disclaimer

Personal project, not affiliated with Chess.com, Lichess or Anthropic. Board by
[cm-chessboard](https://github.com/shaack/cm-chessboard) (MIT).

## Skill for claude.ai

[`skill/chess-coach`](skill/chess-coach/SKILL.md) is a coach for conversations on claude.ai, without the app's
follow-up features. Zip the `chess-coach` folder and upload it as a skill, then paste the text from **Copy for the
coach** in a conversation. That text includes the names of both players.
