import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Works from both `src/server` (tsx) and `dist/server/server` (build). */
function findRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (!existsSync(path.join(dir, "package.json"))) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("package.json not found");
    dir = parent;
  }
  return dir;
}

export const ROOT = findRoot();

export interface Command {
  file: string;
  args: string[];
  /** What to show to the user. */
  display: string;
}

export interface Config {
  port: number;
  dataDir: string;
  rulesFile: string;
  threads: number;
  hashMb: number;
  /** For Chess.com, with the contact when there is one. */
  userAgent: string;
  simulatedCoach: boolean;
  resolveEngine: () => Command | null;
  resolveClaude: () => Command | null;
}

const integer = (value: string | undefined, fallback: number, min: number, max: number) => {
  const parsed = Number(value);
  return value && Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const contact = env.CHESSCOM_CONTACT?.replace(/[^\x20-\x7e]/g, "").trim();
  const simulatedCoach = env.CHESS_COACH_SIMULATED === "1";
  return {
    port: integer(env.PORT, 4321, 1, 65535),
    dataDir: path.resolve(ROOT, env.CHESS_COACH_DATA_DIR || "data"),
    rulesFile: path.join(ROOT, "coach", "rules.md"),
    threads: integer(env.STOCKFISH_THREADS, 2, 1, 256),
    hashMb: integer(env.STOCKFISH_HASH_MB, 128, 1, 65536),
    userAgent: `chess-coach/0.1 (personal local app${contact ? `; contact: ${contact}` : ""})`,
    simulatedCoach,
    resolveEngine: () => resolveStockfish(env),
    resolveClaude: () =>
      simulatedCoach
        ? toCommand(path.join(ROOT, "tools", "fake-claude.mjs"))
        : resolveClaude(env),
  };
}

/** Scripts run with the current Node; everything else is spawned directly, never through a shell. */
export function toCommand(file: string): Command {
  return /\.[cm]?js$/i.test(file)
    ? { file: process.execPath, args: [file], display: file }
    : { file, args: [], display: file };
}

export function findOnPath(names: string[], env: NodeJS.ProcessEnv): string | null {
  const value = env.PATH ?? env.Path ?? "";
  for (const dir of value.split(path.delimiter)) {
    // Relative entries would let the current folder decide which program runs.
    if (!path.isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export function resolveStockfish(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  enginesDir = path.join(ROOT, "engines"),
): Command | null {
  if (env.STOCKFISH_PATH) {
    const file = path.resolve(ROOT, env.STOCKFISH_PATH);
    return existsSync(file) ? toCommand(file) : null;
  }
  const windows = platform === "win32";
  if (existsSync(enginesDir)) {
    const local = readdirSync(enginesDir, { recursive: true, withFileTypes: true }).find(
      (entry) => entry.isFile() && (windows ? /^stockfish.*\.exe$/i : /^stockfish[^.]*$/i).test(entry.name),
    );
    if (local) return toCommand(path.join(local.parentPath, local.name));
  }
  const found = findOnPath([windows ? "stockfish.exe" : "stockfish"], env);
  if (found) return toCommand(found);
  const fallback = "/usr/games/stockfish";
  return !windows && existsSync(fallback) ? toCommand(fallback) : null;
}

/**
 * Finds Claude Code. On Windows an npm install only exposes a `.cmd` shim, which Node cannot run
 * without a shell, so the shim is followed to the real program inside the package.
 */
export function resolveClaude(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): Command | null {
  const windows = platform === "win32";
  if (env.CLAUDE_PATH) {
    const file = path.resolve(ROOT, env.CLAUDE_PATH);
    if (!existsSync(file)) return null;
    return /\.(cmd|ps1|bat)$/i.test(file) ? followNpmShim(file) : toCommand(file);
  }
  const found = findOnPath([windows ? "claude.exe" : "claude"], env);
  if (found) return { file: found, args: [], display: found };
  const native = path.join(home, ".local", "bin", windows ? "claude.exe" : "claude");
  if (existsSync(native)) return toCommand(native);
  const shim = windows ? findOnPath(["claude.cmd"], env) : null;
  return shim ? followNpmShim(shim) : null;
}

function followNpmShim(shim: string): Command | null {
  const packageDir = path.join(path.dirname(shim), "node_modules", "@anthropic-ai", "claude-code");
  try {
    const { bin } = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")) as {
      bin?: string | Record<string, string>;
    };
    const relative = typeof bin === "string" ? bin : bin?.claude;
    if (!relative) return null;
    const file = path.join(packageDir, relative);
    return existsSync(file) ? toCommand(file) : null;
  } catch {
    return null;
  }
}
