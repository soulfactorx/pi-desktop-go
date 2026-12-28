import { useEffect, useState } from "react";
import type { UsageRange, UsageSource, UsageSummary, UsageTotals } from "../../../agentkit/kit/src/usage-types";
import { formatTokens } from "../chat/chat-state";
import { Problem } from "./parts";
import { useAgent } from "./useAgent";

const RANGES: Record<UsageRange, string> = { today: "오늘", "7d": "7일", "30d": "30일", "12m": "12개월" };
const SOURCES: Record<UsageSource, string> = { chat: "대화", schedule: "예약", worker: "맡긴 일", memory: "지식 찾기", document: "문서 읽기", peer: "피어에게 답하기" };

const tokens = (t: UsageTotals) => t.input + t.output + t.cacheRead + t.cacheWrite;
const dollars = (n: number) => (n > 0 && n < 0.01 ? "$0.01 미만" : `$${n.toFixed(2)}`);

/** What the agent's conversations and its own work used, or Mate's, or Pi's conversations. */
export function Usage({ host, of }: { host: string; of?: "agent" | "mate" | "pi" }) {
  const { call, run, problem, busy } = useAgent(host, of === "pi" ? "agent" : of);
  const [range, setRange] = useState<UsageRange>("7d");
  const [summary, setSummary] = useState<UsageSummary>();
  useEffect(() => {
    let here = true;
    void run(async () => {
      const s = await call<UsageSummary>(of === "pi" ? "piUsage" : "usageSummary", range);
      if (here) setSummary(s);
    });
    return () => void (here = false);
  }, [run, call, range, of]);
  return (
    <div className="page">
      <select aria-label="기간" value={range} onChange={(e) => setRange(e.target.value as UsageRange)}>
        {Object.entries(RANGES).map(([r, label]) => (
          <option key={r} value={r}>
            {label}
          </option>
        ))}
      </select>
      <Problem text={problem} />
      {busy && <p className="hint">읽는 중…</p>}
      {summary && !busy && (
        <>
          <dl>
            <dt>토큰</dt>
            <dd>
              {formatTokens(tokens(summary.total))} (입력 {formatTokens(tokens(summary.total) - summary.total.output)}, 출력 {formatTokens(summary.total.output)})
            </dd>
            <dt>모델을 부른 횟수</dt>
            <dd>{summary.total.calls.toLocaleString()}</dd>
            <dt>비용</dt>
            <dd>{dollars(summary.total.cost)} (Pi가 아는 가격으로 계산. 구독은 따로 내지 않습니다)</dd>
          </dl>
          <Table title="모델" rows={summary.models.map((m) => [m.name, m])} />
          {of !== "pi" && <Table title="쓰인 곳" rows={summary.sources.map((s) => [SOURCES[s.source] ?? s.source, s])} />}
          <Table title="때" rows={summary.buckets.filter((b) => b.calls > 0).map((b) => [b.label, b])} />
        </>
      )}
    </div>
  );
}

function Table({ title, rows }: { title: string; rows: Array<[string, UsageTotals]> }) {
  if (rows.length === 0) return null;
  return (
    <table>
      <thead>
        <tr>
          <th>{title}</th>
          <th>토큰</th>
          <th>횟수</th>
          <th>비용</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, t]) => (
          <tr key={name}>
            <td>{name}</td>
            <td>{formatTokens(tokens(t))}</td>
            <td>{t.calls.toLocaleString()}</td>
            <td>{dollars(t.cost)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
