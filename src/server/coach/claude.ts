import { spawn } from "node:child_process";
import { z } from "zod";
import type { Command } from "../config.js";
import { AppError } from "../errors.js";

const TIMEOUT_MS = 5 * 60_000;
const MAX_OUTPUT = 5_000_000;

export interface ClaudeRequest {
  prompt: string;
  systemPrompt: string;
  model: string;
  schema?: object;
  /** Session to continue. */
  resume?: string;
}

export interface ClaudeReply {
  text: string;
  structured: unknown;
  sessionId: string | null;
}

const resultSchema = z.object({
  type: z.literal("result"),
  is_error: z.boolean().optional(),
  subtype: z.string().optional(),
  result: z.string().nullish(),
  errors: z.array(z.string()).optional(),
  session_id: z.string().optional(),
  structured_output: z.unknown().optional(),
});

/** Claude Code with no tools, no MCP servers, no personal settings and no project files. */
export function buildArgs({ systemPrompt, model, schema, resume }: ClaudeRequest): string[] {
  return [
    "-p",
    "--output-format", "json",
    "--model", model,
    "--tools", "",
    "--strict-mcp-config",
    "--safe-mode",
    "--setting-sources", "",
    "--system-prompt", systemPrompt,
    ...(schema ? ["--json-schema", JSON.stringify(schema)] : []),
    ...(resume ? ["--resume", resume] : []),
  ];
}

/** Removes everything that would make the CLI use an API key or another provider instead of the plan login. */
export function planLoginEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([key]) => !/^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$|CLAUDE_CODE_SIMPLE$)/i.test(key),
    ),
  );
}

/** Turns what the CLI printed into a message the player can act on. */
export function explainFailure(output: string): AppError {
  const text = output.trim();
  if (/no conversation found|session.{0,60}not found/i.test(text)) {
    return new AppError("session_lost", "A conversa anterior não está mais neste computador.", 409);
  }
  if (/unknown option|unknown argument/i.test(text)) {
    return new AppError("cli_outdated", "Seu Claude Code é antigo demais. Atualize com: claude update", 503);
  }
  if (/(hit|reached|exceeded).{0,40}limit|limit reached|rate.?limit|\b429\b/i.test(text)) {
    const reset = text.match(/resets?\s+(?:at\s+)?([\w: ,/()+-]{2,60})/i)?.[1]?.trim();
    return new AppError(
      "limit_reached",
      `Você atingiu o limite de uso do seu plano Claude.${reset ? ` Ele volta: ${reset}.` : " Tente de novo mais tarde."}`,
      429,
    );
  }
  if (/not logged in|\/login|invalid api key|authenticat|oauth|\b401\b/i.test(text)) {
    return new AppError(
      "not_logged_in",
      "O Claude Code não está conectado à sua conta. Abra um terminal, rode claude e use /login.",
      503,
    );
  }
  if (/overloaded|\b5\d\d\b|connection|network|ENOTFOUND|ECONN/i.test(text)) {
    return new AppError("coach_unavailable", "O Claude está fora do ar ou sem conexão. Tente de novo.", 503);
  }
  if (/model/i.test(text) && /not (exist|found|available)|access|invalid/i.test(text)) {
    return new AppError("bad_model", "O modelo do coach não está disponível. Confira em Configurações.", 400);
  }
  const detail = text.split("\n")[0]?.slice(0, 200);
  return new AppError("coach_failed", `O coach falhou${detail ? `: ${detail}` : " sem explicar o motivo."}`, 502);
}

export function parseReply(stdout: string): ClaudeReply {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw explainFailure(stdout);
  }
  // With verbose output the CLI prints every message; the result is the last one.
  const parsed = resultSchema.safeParse(Array.isArray(raw) ? raw.at(-1) : raw);
  if (!parsed.success) throw new AppError("coach_failed", "O Claude Code respondeu em um formato inesperado.", 502);
  const { is_error: isError, subtype, result, errors, session_id: sessionId, structured_output: structured } = parsed.data;
  if (isError || (subtype && subtype !== "success")) {
    throw explainFailure([result, ...(errors ?? []), result || errors?.length ? "" : subtype].filter(Boolean).join("\n"));
  }
  return { text: result ?? "", structured, sessionId: sessionId ?? null };
}

export function runClaude(
  command: Command | null,
  request: ClaudeRequest,
  options: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs?: number },
): Promise<ClaudeReply> {
  if (!command) {
    throw new AppError(
      "cli_missing",
      "Não encontrei o Claude Code. Instale, entre com sua conta e tente de novo. Se já instalou, defina CLAUDE_PATH no arquivo .env.",
      503,
    );
  }
  return new Promise((resolve, reject) => {
    // An argument list without a shell: nothing in it is ever interpreted. The data goes through stdin.
    const child = spawn(command.file, [...command.args, ...buildArgs(request)], {
      cwd: options.cwd,
      env: planLoginEnv(options.env ?? process.env),
      stdio: "pipe",
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const settle = (work: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      work();
    };
    const timer = setTimeout(() => {
      settle(() => reject(new AppError("coach_timeout", "O coach demorou demais para responder. Tente de novo.", 504)));
      child.kill();
    }, options.timeoutMs ?? TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      if (stderr.length < 20_000) stderr += chunk;
    });
    child.on("error", (error) =>
      settle(() => reject(new AppError("cli_missing", `Não consegui abrir o Claude Code (${error.message}).`, 503))),
    );
    child.on("close", () =>
      settle(() => {
        try {
          resolve(parseReply(stdout.trim() ? stdout : ""));
        } catch (error) {
          reject(stdout.trim() ? error : explainFailure(stderr));
        }
      }),
    );
    child.stdin.on("error", () => undefined);
    child.stdin.end(request.prompt);
  });
}
