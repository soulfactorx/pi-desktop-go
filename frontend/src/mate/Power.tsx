import { useEffect, useState } from "react";
import type { PcCommandRecord } from "../../../agentkit/runner/src/power-types";
import { Modal } from "../dialogs";
import { at } from "./labels";
import type { Mate } from "./useMate";

const STATUS: Record<PcCommandRecord["status"], string> = { asked: "물음", ran: "실행함", denied: "거절", blocked: "막힘", expired: "시간 지남" };
const CONSENTS = [
  "텔레그램 계정을 빼앗기면 다른 사람이 이 기기에 명령을 보낼 수 있습니다. 텔레그램에 2단계 인증을 켜 두었습니다.",
  "실행을 누르기 전에 명령을 모두 읽고, 모르는 명령은 거절하겠습니다.",
  "회사 기기라면 회사 규정이 원격 조작을 허용하는지 확인했습니다.",
];

/** What Mate may do on this machine beyond reading. Only here, never by the conversation, is it changed. */
export function Power({ mate }: { mate: Mate }) {
  const { call, run, busy, now } = mate;
  const { power } = now.config;
  const [asking, setAsking] = useState(false);
  const [agreed, setAgreed] = useState<string[]>([]);
  const [log, setLog] = useState<PcCommandRecord[]>([]);
  const lines = now.chat.lines.length;
  useEffect(() => void call<PcCommandRecord[]>("pcLog").then(setLog, () => {}), [call, lines]);
  const save = (part: Partial<typeof power>) => run(() => call("saveConfig", { power: part }));
  return (
    <section>
      <h3>이 기기에서 할 수 있는 일</h3>
      <p className="hint">프로그램, 메모리, 네트워크 상태를 보는 것은 늘 됩니다. 아래 둘은 여기서만 켤 수 있고, 대화나 텔레그램으로는 바꿀 수 없습니다.</p>
      <label className="check">
        <input type="checkbox" checked={power.devCommands} disabled={busy} onChange={() => void save({ devCommands: !power.devCommands })} />
        <span>
          <b>고칠 때 빌드와 시험 명령 쓰기</b> 따로 둔 작업 공간에서만 돕니다. 믿을 수 있는 프로젝트에서만 켜세요.
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={power.pcControl} disabled={busy} onChange={() => (power.pcControl ? void save({ pcControl: false }) : setAsking(true))} />
        <span>
          <b>대화에서 명령 실행하기</b> Mate가 명령을 모두 보여 주고, 실행을 눌러야 실행합니다. 어떤 명령이든 할 수 있어 위험합니다.
        </span>
      </label>
      {log.length > 0 && (
        <details>
          <summary>실행한 명령 기록</summary>
          {log.map((r, i) => (
            <div key={i}>
              <small>
                {at(r.at)} · {STATUS[r.status]}
                {r.status === "ran" ? ` (종료 코드 ${r.exitCode ?? "없음"})` : ""} · {r.source === "telegram" ? "휴대폰" : "앱"}
              </small>
              <pre>{r.command}</pre>
              {r.output && <pre>{r.output}</pre>}
            </div>
          ))}
        </details>
      )}
      {asking && (
        <Modal label="대화에서 명령을 실행하게 할까요?" onClose={() => setAsking(false)}>
          <h2>대화에서 명령을 실행하게 할까요?</h2>
          <p>켜면 Mate가 파일을 지우거나 프로그램을 설치하는 명령도 하자고 할 수 있습니다. 모델이 틀릴 수 있고, 결과는 텔레그램 서버를 거칠 수 있습니다. 이상하면 텔레그램에서 /stop을 보내거나 여기서 비상 정지를 누르세요.</p>
          {CONSENTS.map((c) => (
            <label key={c} className="check">
              <input type="checkbox" checked={agreed.includes(c)} onChange={() => setAgreed(agreed.includes(c) ? agreed.filter((o) => o !== c) : [...agreed, c])} />
              <span>{c}</span>
            </label>
          ))}
          <div className="actions">
            <button onClick={() => setAsking(false)}>켜지 않기</button>
            <button
              className="primary"
              disabled={busy || agreed.length < CONSENTS.length}
              onClick={() => {
                setAsking(false);
                setAgreed([]);
                void save({ pcControl: true, pcControlAckAt: Date.now() });
              }}
            >
              켜기
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
