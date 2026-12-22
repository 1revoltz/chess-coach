import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { AppStatus } from "../shared/types.js";

export async function api<T>(method: "GET" | "POST" | "PUT", url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      ...(method === "GET"
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new Error("O servidor do Chess Coach não respondeu. Ele ainda está aberto no terminal?");
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: { message: string } }) | null;
  if (!response.ok || data === null) throw new Error(data?.error?.message ?? `Erro HTTP ${response.status}`);
  return data;
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Loads `url` now and every time `version` changes. Old data stays on screen while reloading. */
export function useData<T>(url: string, version: unknown = 0) {
  const [state, setState] = useState<{ url: string; data: T | null; error: string | null }>({
    url, data: null, error: null,
  });
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    let active = true;
    api<T>("GET", url).then(
      (data) => active && setState({ url, data, error: null }),
      (error: unknown) => active && setState({ url, data: null, error: messageOf(error) }),
    );
    return () => {
      active = false;
    };
  }, [url, version, reloads]);
  const reload = useCallback(() => setReloads((count) => count + 1), []);
  // Never show the previous page's data under a new address.
  return { data: state.url === url ? state.data : null, error: state.url === url ? state.error : null, reload };
}

/** Polls the server: fast while something is running, slowly otherwise. */
export function useStatus() {
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const refresh = useCallback(async () => {
    window.clearTimeout(timer.current);
    let busy = false;
    try {
      const next = await api<AppStatus>("GET", "/api/status");
      busy = next.import.running || next.analysis.current !== null || next.analysis.queued.length > 0;
      setStatus(next);
      setOffline(null);
    } catch (error) {
      setOffline(messageOf(error));
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void refresh(), busy ? 800 : 5000);
  }, []);
  useEffect(() => {
    void refresh();
    return () => window.clearTimeout(timer.current);
  }, [refresh]);
  return { status, offline, refresh };
}
