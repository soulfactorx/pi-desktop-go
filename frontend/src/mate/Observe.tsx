import { useState } from "react";
import { LIVE_SOURCE_LABELS, SYSTEM_EVENT_LABELS, TOPIC_LABELS, type ActivityRecord, type InsightTopic, type LiveSource } from "../../../agentkit/runner/src/activity-types";
import type { SystemObserveConfig } from "../../../agentkit/runner/src/system/types";
import type { ObserveConfig } from "../../../agentkit/runner/src/types";
import { Sure } from "../agent/parts";
import { folderName } from "../text";
import { at, STATUS } from "./labels";
import type { Mate } from "./useMate";

type Source = keyof Omit<SystemObserveConfig, "ignore">;
const SOURCES: Array<{ key: Source; label: string; hint: string }> = [
  { key: "health", label: "시스템 건강", hint: "한 시간마다 오류 기록, 실패한 서비스와 남은 디스크를 봅니다." },
  { key: "habits", label: "되풀이하는 일 찾기", hint: "비슷한 요청을 며칠씩 되풀이하면 임무로 만들지 묻습니다." },
  { key: "shellHistory", label: "셸 기록도 읽기", hint: "프로그램 이름과 하위 명령만 셉니다. 인자는 버리고, 비밀값처럼 보이는 줄은 읽지 않습니다." },
  { key: "apps", label: "켜져 있는 프로그램", hint: "5분마다 창이 있는 프로그램의 이름만 셉니다. 창 제목과 문서 이름은 보지 않습니다." },
  { key: "analyze", label: "모델로 분석", hint: "하루 한 번, 아래에서 미리 볼 수 있는 요약만 모델에 보내 필요한 일을 제안받습니다. 끄면 이 요약은 기기 밖으로 나가지 않습니다." },
];

/** What Mate watches of the user's work and of the machine. All of it is off at first. */
export function Observe({ mate }: { mate: Mate }) {
  const { now, call, run, busy } = mate;
  const { observe } = now.config;
  const { system } = observe;
  const [digest, setDigest] = useState<string>();
  const save = (part: Partial<ObserveConfig>) => void run(() => call("saveConfig", { observe: part }));
  const any = system.health || system.habits || system.apps;
  const { live, failed, projects, activity } = now.observe;
  return (
    <div className="page">
      <section>
        <h3>내 작업</h3>
        <label className="check">
          <input type="checkbox" checked={observe.enabled} disabled={busy} onChange={(e) => save({ enabled: e.target.checked })} />
          <span>
            <b>활동 관찰</b>
            <br />이 기기에서 한 Pi와 Agent 대화의 기록을 읽어, 고치고 시험하지 않은 것, 되풀이되는 실패, 올리지 않은 커밋을 알립니다. 요청과 명령의 앞부분만 이 기기에 남기고 비밀값은 가립니다. 살펴볼 것이 있으면 모델을 부릅니다.
          </span>
        </label>
        {observe.enabled && (
          <>
            <Lines label="보지 않을 폴더 (한 줄에 하나)" value={observe.excluded} onSave={(excluded) => save({ excluded })} />
            {live.active.map((s) => (
              <p key={`${s.cwd}${s.lastAt}`} className="hint">
                {folderName(s.cwd)}에서 하는 중: {s.firstPrompt}
              </p>
            ))}
            {projects.map((p) => (
              <p key={p.cwd} className="hint">
                {folderName(p.cwd)} · {p.branch}
                {p.dirty ? ` · 커밋 안 한 파일 ${p.dirty}개` : ""}
                {p.ahead ? ` · 올리지 않은 커밋 ${p.ahead}개` : ""}
              </p>
            ))}
          </>
        )}
      </section>
      <section>
        <h3>이 기기</h3>
        {now.system.supported ? (
          <>
            {SOURCES.map((s) => (
              <label key={s.key} className="check">
                <input
                  type="checkbox"
                  checked={system[s.key]}
                  disabled={busy || (s.key === "shellHistory" && !system.habits) || (s.key === "analyze" && !any)}
                  onChange={(e) => save({ system: { ...system, [s.key]: e.target.checked } })}
                />
                <span>
                  <b>{s.label}</b> {s.hint}
                </span>
              </label>
            ))}
            {any && (
              <>
                <Lines label="세지도 알리지도 않을 이름 (한 줄에 하나)" value={system.ignore} onSave={(ignore) => save({ system: { ...system, ignore: ignore.map((n) => n.toLowerCase()) } })} />
                <div className="buttons">
                  <button disabled={busy} onClick={() => void run(async () => setDigest((await call<string>("systemDigest")) || "아직 모은 것이 없습니다."))}>
                    모델에 보낼 요약 보기
                  </button>
                  <Sure label="모은 기록 지우기" sure="정말 지우기" disabled={busy} onSure={() => void run(async () => (setDigest(undefined), await call("systemClear")))} />
                </div>
                {digest && <pre>{digest}</pre>}
                <Machine mate={mate} />
              </>
            )}
          </>
        ) : (
          <p className="hint">이 기기({now.system.platform})에서는 시스템 기록을 볼 수 없습니다.</p>
        )}
      </section>
      {failed.length > 0 && (
        <section>
          <h3>살펴보지 못한 것</h3>
          {failed.map((f) => (
            <p key={`${f.title}${f.at}`} className="problem">
              {f.title} ({f.attempts}번 실패, {at(f.at)})
            </p>
          ))}
          <button disabled={busy} onClick={() => void run(() => call("observeRetry"))}>
            다시 살펴보기
          </button>
        </section>
      )}
      {(observe.enabled || any) && (
        <section>
          <h3>지금까지</h3>
          {(Object.keys(live.steps) as LiveSource[]).map((k) => (
            <p key={k} className="hint">
              {LIVE_SOURCE_LABELS[k]}: {live.steps[k]!.note} ({at(live.steps[k]!.at)})
            </p>
          ))}
          {activity.slice(0, 30).map((a, i) => (
            <p key={i}>
              {told(a)} <small className="hint">{at(a.at)}</small>
            </p>
          ))}
        </section>
      )}
    </div>
  );
}

function told(a: ActivityRecord): string {
  switch (a.kind) {
    case "session-ended":
      return `${folderName(a.session.cwd)}: “${a.session.firstPrompt ?? ""}” 작업이 끝남 (고친 파일 ${a.session.editedFiles.length}개, 명령 ${a.session.commands}개)`;
    case "project":
      return `${folderName(a.project.cwd)}: ${a.project.branch} 상태를 봄`;
    case "suggested":
      return `${TOPIC_LABELS[a.topic as InsightTopic] ?? a.topic}: ${a.title}`;
    case "system":
      return `${SYSTEM_EVENT_LABELS[a.what]}: ${a.title}`;
    case "observer-run":
      return `${a.cause}을(를) 살펴봄: ${STATUS[a.status as keyof typeof STATUS] ?? a.status}, 제안 ${a.proposals}건`;
  }
}

function Machine({ mate }: { mate: Mate }) {
  const { system } = mate.now;
  return (
    <>
      {Object.values(system.problems).map((p) => p && <p key={p} className="problem">{p}</p>)}
      <dl>
        {system.disks.map((d) => (
          <Row key={d.mount} name={`디스크 ${d.mount}`} text={`${Math.round((1 - d.free / d.total) * 100)}% 씀, ${(d.free / 2 ** 30).toFixed(1)}GB 남음`} />
        ))}
        {system.failed.map((f) => (
          <Row key={f.name} name={f.name} text={`${at(f.since)}부터 실패`} />
        ))}
        {system.events.slice(0, 10).map((e) => (
          <Row key={e.key} name={e.source} text={`${Object.values(e.days).reduce((a, b) => a + b, 0)}번, ${e.message}`} />
        ))}
        {system.habits.map((h) => (
          <Row key={h.key} name="되풀이" text={`${h.label} (${h.span}일 중 ${h.days}일)`} />
        ))}
        {system.apps.slice(0, 10).map((a) => (
          <Row key={a.name} name={a.name} text={a.minutes >= 60 ? `${Math.floor(a.minutes / 60)}시간 ${a.minutes % 60}분` : `${a.minutes}분`} />
        ))}
      </dl>
    </>
  );
}

const Row = ({ name, text }: { name: string; text: string }) => (
  <>
    <dt>{name}</dt>
    <dd>{text}</dd>
  </>
);

function Lines(props: { label: string; value: string[]; onSave: (value: string[]) => void }) {
  const saved = props.value.join("\n");
  const [text, setText] = useState(saved);
  const list = text.split("\n").map((l) => l.trim()).filter(Boolean);
  return (
    <label>
      {props.label}
      <textarea rows={Math.max(2, list.length + 1)} autoCapitalize="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      {list.join("\n") !== saved && (
        <button type="button" onClick={() => props.onSave(list)}>
          저장
        </button>
      )}
    </label>
  );
}
