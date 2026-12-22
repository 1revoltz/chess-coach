import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { AppError } from "./errors.js";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".map": "application/json",
};

/** No inline scripts and nothing from other sites. Inline styles are needed by the board and the charts. */
export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/**
 * Keeps other websites away from the local server: `Host` stops DNS rebinding, `Origin` stops
 * cross-site requests, and the JSON content type forces a preflight that is never answered.
 */
export function assertLocalRequest(request: IncomingMessage, port: number) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const { host, origin } = request.headers;
  if (!host || !hosts.includes(host.toLowerCase())) {
    throw new AppError("forbidden_host", "Host not allowed.", 403);
  }
  if (origin !== undefined && !hosts.some((allowed) => origin === `http://${allowed}`)) {
    throw new AppError("forbidden_origin", "Origin not allowed.", 403);
  }
  const site = request.headers["sec-fetch-site"];
  const changesState = request.method !== "GET" && request.method !== "HEAD";
  if (changesState && site !== undefined && site !== "same-origin" && site !== "none") {
    throw new AppError("forbidden_origin", "Origin not allowed.", 403);
  }
  if (changesState && !/^application\/json\b/i.test(request.headers["content-type"] ?? "")) {
    throw new AppError("bad_content_type", "The body must be JSON.", 415);
  }
}

export async function readJsonBody(request: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new AppError("too_large", "File too large.", 413);
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new AppError("bad_json", "Invalid JSON.", 400);
  }
}

export function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

/** A handler result that is downloaded as a file instead of sent as JSON. */
export class Download {
  constructor(
    readonly fileName: string,
    readonly contentType: string,
    readonly text: string,
  ) {}
}

export function sendDownload(response: ServerResponse, { fileName, contentType, text }: Download) {
  response.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${fileName}"`,
    "Cache-Control": "no-store",
  });
  response.end(text);
}

/** Serves one file from `root`. Returns false when it does not exist or is outside of it. */
export async function sendFile(response: ServerResponse, root: string, urlPath: string): Promise<boolean> {
  let relative: string;
  try {
    relative = decodeURIComponent(urlPath);
  } catch {
    return false;
  }
  const file = path.resolve(root, `.${path.posix.normalize(`/${relative}`)}`);
  if (relative.includes("\0") || !file.startsWith(root + path.sep)) return false;
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return false;
  response.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Type": CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
    "Content-Length": info.size,
    "Cache-Control": "no-cache",
  });
  createReadStream(file).pipe(response);
  return true;
}
