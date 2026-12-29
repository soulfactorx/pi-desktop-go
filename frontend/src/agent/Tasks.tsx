import { useCallback, useEffect, useState } from "react";
import { describeSchedule, type Schedule } from "../../../agentkit/kit/extensions/schedule/plan";
import type { TaskRecord } from "../../../agentkit/kit/extensions/tasks/types";
import { NeedsAutoStart } from "../AutoStart";
import { Problem, Sure } from "./parts";
import { useAgent, when } from "./useAgent";

const STATUS: Record<TaskRecord["status"], string> = { waiting: "승인을 기다림", running: "하는 중", done: "끝남", failed: "실패", cancelled: "취소됨" };
const from = (t: TaskRecord) =>
  ({ schedule: "예약", delegate: "맡긴 일", "peer-in": `${t.peer?.name ?? "피어"}가 맡김`, "peer-out": `${t.peer?.name ?? "피어"}에게 맡김` })[t.origin];

/** What the agent does by itself: at set times, and what a conversation left to it. */
export function Tasks({ host }: { host: string }) {
  const { call, run, problem, busy } = useAgent(host);
  const [schedules, setSchedules] = useState<Schedule[]>();
  const [tasks, setTasks] = useState<TaskRecord[]>();
  const load = useCallback(async () => {
    setSchedules(await call<Schedule[]>("listSchedules"));
    setTasks(await call<TaskRecord[]>("listTasks"));
  }, [call]);
  useEffect(() => void run(load), [run, load]);
  const working = tasks?.some((t) => t.status === "running");
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void load().catch(() => {}), 10_000);
    return () => clearInterval(timer);
  }, [working, load]);
  return (
    <div className="page">
      <Problem text={problem} />
      <section>
        <h3>예약</h3>
        <p className="hint">대화에서 “매일 9시에 …해 줘”처럼 부탁하면 생깁니다. 앱을 닫아도 돌고, 물어볼 사람이 없으니 파일을 바꾸거나 명령을 실행하지는 않습니다.</p>
        <NeedsAutoStart host={host} />
        {schedules?.length === 0 && <p className="hint">예약이 없습니다.</p>}
        {schedules?.map((s) => (
          <div key={s.id} className="provider">
            <label className="check">
              <input
                type="checkbox"
                checked={s.enabled}
                disabled={busy}
                onChange={(e) => {
                  const on = e.target.checked;
                  setSchedules(schedules.map((o) => (o === s ? { ...s, enabled: on } : o)));
                  void run(() => call("setScheduleEnabled", s.id, on)).then(() => load().catch(() => {}));
                }}
              />
              <span>
                <b>{s.title}</b>
                <small>
                  {s.kind === "once" ? `한 번, ${when(s.at)}` : describeSchedule(s)}
                  {s.enabled && s.nextRun ? ` · 다음 ${when(s.nextRun)}` : ""}
                </small>
              </span>
            </label>
            <span className="buttons">
              <Sure label="지우기" sure="정말 지우기" disabled={busy} onSure={() => void run(async () => (await call("removeSchedule", s.id), await load()))} />
            </span>
          </div>
        ))}
      </section>
      <section>
        <h3>한 일</h3>
        {tasks?.length === 0 && <p className="hint">없습니다.</p>}
        {tasks?.map((t) => (
          <details key={t.id}>
            <summary>
              <b>{t.title}</b>{" "}
              <small>
                {STATUS[t.status]} · {from(t)} · {when(t.finishedAt ?? t.startedAt)}
              </small>
            </summary>
            <pre>{t.error || t.result || t.instruction}</pre>
          </details>
        ))}
      </section>
      <div className="actions">
        <button disabled={busy} onClick={() => void run(load)}>
          다시 읽기
        </button>
      </div>
    </div>
  );
}
