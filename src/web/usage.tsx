import type { UsageKind, UsageMonth, UsageTotal } from "../shared/types.js";
import { useData } from "./api.js";
import { formatDate, formatNumber, plural } from "./format.js";

const KIND_LABEL: Record<UsageKind, string> = { lesson: "Lessons", question: "Questions", review: "Reviews" };

export const describeUsage = ({ calls, input, output }: UsageTotal) =>
  `${plural(calls, "call", "calls")}, ${formatNumber(input)} tokens sent, ${formatNumber(output)} received`;

export function UsageCard() {
  const { data } = useData<UsageMonth>("/api/usage");
  if (!data) return null;
  const { since, kinds } = data;
  const sum = (pick: (total: UsageTotal) => number) => kinds.reduce((total, kind) => total + pick(kind), 0);
  const rows = [
    ...kinds.map((kind) => ({ ...kind, label: KIND_LABEL[kind.kind] })),
    { label: "Total", calls: sum((kind) => kind.calls), input: sum((kind) => kind.input), output: sum((kind) => kind.output) },
  ];
  return (
    <div class="card">
      <h2>Coach usage since {formatDate(since / 1000)}</h2>
      {kinds.length === 0 ? <p>No calls recorded this month.</p> : (
        <div class="table-scroll">
          <table class="games plain">
            <thead><tr><th>What</th><th class="num">Calls</th><th class="num">Tokens sent</th><th class="num">Tokens received</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td><td class="num">{formatNumber(row.calls)}</td>
                  <td class="num">{formatNumber(row.input)}</td><td class="num">{formatNumber(row.output)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p class="muted small">
        This counts toward your Claude plan's limits. To see how much of the plan is left, run <code>claude</code> and type{" "}
        <code>/usage</code>.
      </p>
    </div>
  );
}
