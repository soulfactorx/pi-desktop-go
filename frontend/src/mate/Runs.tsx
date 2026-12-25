import { useState } from "react";
import type { RunRecord } from "../../../agentkit/runner/src/types";
import type { TranscriptItem } from "../../../agentkit/runner/src/view-types";
import { Sure } from "../agent/parts";
import { Markdown } from "../chat/Markdown";
import { at, dollars, lasted, REASON, STATUS } from "./labels";
import type { Mate } from "./useMate";

/** What was done, and what it cost. */
export function Runs({ mate }: { mate: Mate }) {
  const [shown, setShown] = useState(20);
  const { now } = mate;
  return (
    <div className="page">
      {!!now.runner.today.count && (
        <p className="hint">
          오늘 스스로 돈 것 {now.runner.today.count}번 (상한 {now.config.dailyRunLimit}번){now.runner.today.costUsd ? `, ${dollars(now.runner.today.costUsd)}` : ""}
        </p>
      )}
      {now.runs.length === 0 && <p className="hint">아직 한 일이 없습니다.</p>}
      {now.runs.slice(0, shown).map((r) => (
        <Run key={r.id} run={r} mate={mate} />
      ))}
      {now.runs.length > shown && <button onClick={() => setShown(shown + 40)}>더 보기</button>}
    </div>
  );
}

function Run({ run: r, mate }: { run: RunRecord; mate: Mate }) {
  const { call, run, busy } = mate;
  const [steps, setSteps] = useState<TranscriptItem[]>();
  const tools = Object.entries(r.tools ?? {}).map(([name, t]) => `${name} ${t.calls}번${t.errors ? ` (오류 ${t.errors})` : ""}`);
  return (
    <details className="run">
      <summary>
        <b>{r.dutyName}</b>{" "}
        <small>
          <span className={r.status === "done" || r.status === "running" ? "" : "problem"}>{r.interrupted ? "중단됨" : STATUS[r.status]}</span> · {REASON[r.reason]} · {at(r.startedAt)}
          {r.proposals ? ` · 제안 ${r.proposals}건` : ""}
        </small>
      </summary>
      {r.error && <p className="problem">{r.error}</p>}
      {r.summary && <Markdown text={r.summary} />}
      <p className="hint">{[r.cause, r.model || "Pi의 기본 모델", lasted(r), dollars(r.costUsd), ...tools].filter(Boolean).join(" · ")}</p>
      {steps?.map((s, i) => <Step key={i} step={s} />)}
      {r.status !== "running" && (
        <div className="actions">
          {r.sessionId && !steps && (
            <button disabled={busy} onClick={() => void run(async () => setSteps(await call<TranscriptItem[]>("readSession", r.id)))}>
              한 일 모두 보기
            </button>
          )}
          <Sure label="지우기" sure="휴지통으로" disabled={busy} onSure={() => void run(() => call("deleteRun", r.id))} />
        </div>
      )}
    </details>
  );
}

function Step({ step: s }: { step: TranscriptItem }) {
  if (s.kind === "note") return <p className="notice">{s.text}</p>;
  if (s.kind === "user") return <div className="user">{s.text}</div>;
  if (s.kind === "assistant") return <Markdown text={s.text} />;
  return (
    <details className={`tool${s.isError ? " error" : ""}`}>
      <summary>
        <b>{s.name}</b>
        <code>{s.args}</code>
      </summary>
      {s.result && <pre>{s.result}</pre>}
    </details>
  );
}
