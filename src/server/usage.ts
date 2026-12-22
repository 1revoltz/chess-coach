import type { UsageKind, UsageMonth } from "../shared/types.js";
import type { Store } from "./db.js";

const KINDS: UsageKind[] = ["lesson", "question", "review"];

/** Tokens the coach used since the start of the current month, in the computer's time zone. */
export function usageThisMonth(store: Store, now = new Date()): UsageMonth {
  const since = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const totals = store.usageSince(since);
  return {
    since,
    kinds: KINDS.flatMap((kind) => {
      const total = totals.find((entry) => entry.kind === kind);
      return total ? [total] : [];
    }),
  };
}
