import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findOnPath, loadConfig, resolveClaude, resolveStockfish } from "../src/server/config.js";
import { tempDir } from "./helpers.js";

let temp: ReturnType<typeof tempDir>;
beforeEach(() => {
  temp = tempDir();
});
afterEach(() => temp.remove());

const touch = (relative: string, content = "") => {
  const file = path.join(temp.dir, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
};

describe("resolveStockfish", () => {
  it("prefers STOCKFISH_PATH and does not guess when it is wrong", () => {
    const file = touch("sf.exe");
    expect(resolveStockfish({ STOCKFISH_PATH: file }, "win32", temp.dir)?.file).toBe(file);
    expect(resolveStockfish({ STOCKFISH_PATH: `${file}.missing` }, "win32", temp.dir)).toBeNull();
  });

  it("finds an executable inside the engines folder", () => {
    touch("stockfish/README.md");
    touch("stockfish/stockfish-notes.txt");
    const exe = touch("stockfish/stockfish-windows-x86-64-avx2.exe");
    expect(resolveStockfish({}, "win32", temp.dir)?.file).toBe(exe);
    const linux = touch("bin/stockfish-ubuntu-x86-64-avx2");
    expect(resolveStockfish({}, "linux", temp.dir)?.file).toBe(linux);
  });
});

describe("resolveClaude", () => {
  const packageDir = "npm/node_modules/@anthropic-ai/claude-code";

  it("follows the Windows npm shim to the program behind it", () => {
    touch("npm/claude.cmd");
    touch(`${packageDir}/package.json`, JSON.stringify({ bin: { claude: "bin/claude.exe" } }));
    const exe = touch(`${packageDir}/bin/claude.exe`);
    const env = { PATH: path.join(temp.dir, "npm") };
    expect(resolveClaude(env, "win32", temp.dir)).toEqual({ file: exe, args: [], display: exe });
  });

  it("runs a script entry point with Node", () => {
    const shim = touch("npm/claude.cmd");
    touch(`${packageDir}/package.json`, JSON.stringify({ bin: { claude: "cli.js" } }));
    const script = touch(`${packageDir}/cli.js`);
    expect(resolveClaude({ CLAUDE_PATH: shim }, "win32", temp.dir)).toMatchObject({
      file: process.execPath, args: [script],
    });
  });

  it("finds the native install and reports a missing one", () => {
    expect(resolveClaude({}, "linux", temp.dir)).toBeNull();
    const native = touch(".local/bin/claude");
    expect(resolveClaude({}, "linux", temp.dir)?.file).toBe(native);
  });
});

it("ignores relative PATH entries", () => {
  expect(findOnPath(["package.json"], { PATH: "." })).toBeNull();
});

it("keeps line breaks out of the User-Agent", () => {
  expect(loadConfig({ CHESSCOM_CONTACT: "a@b.c\r\nX-Evil: 1" }).userAgent).not.toMatch(/[\r\n]/);
});
