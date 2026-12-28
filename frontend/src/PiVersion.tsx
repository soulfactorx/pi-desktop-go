import { useEffect, useState } from "react";
import { Sure } from "./agent/parts";
import * as bridge from "./bridge";
import { fileSize, message } from "./text";

const PI = "@earendil-works/pi-coding-agent";

/** Keeps a copy of what Pi has, puts another version of Pi in place, or takes it away. */
export function PiVersion(props: { host: string; version: string; dir: string; onChange: (args: string[]) => void }) {
  const [versions, setVersions] = useState<string[]>([]);
  const [chosen, setChosen] = useState("");
  const [kept, setKept] = useState<{ path: string; bytes: number }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    bridge.packageDetail(PI).then(
      (d) => setVersions((d.versions ?? []).filter((v) => v !== props.version)),
      () => {},
    );
  }, [props.version]);
  const keep = async () => {
    setBusy(true);
    setProblem("");
    try {
      setKept(await bridge.backUp(props.host));
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <section aria-label="데이터">
        <h3>데이터</h3>
        <p className="hint">
          대화, 설정, 스킬과 로그인이 <code>{props.dir}</code>에 있습니다. 백업한 파일에는 로그인 정보도 들어 있으니 남에게 주지 마세요.
        </p>
        <div className="buttons">
          <button disabled={busy} onClick={() => void keep()}>
            {busy ? "백업하는 중…" : "백업"}
          </button>
        </div>
        {kept && (
          <p className="good" role="status">
            백업했습니다 ({fileSize(kept.bytes)}): <code>{kept.path}</code>
          </p>
        )}
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </section>
      <section aria-label="다른 버전과 제거">
        <h3>다른 버전과 제거</h3>
        <p className="hint">Pi를 제거해도 데이터는 남습니다. 열린 대화는 닫히고, 하던 작업은 멈춥니다.</p>
        <div className="buttons">
          {versions.length > 0 && (
            <select aria-label="다른 버전" value={chosen} onChange={(e) => setChosen(e.target.value)}>
              <option value="">다른 버전…</option>
              {versions.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          )}
          {chosen && (
            <button className="primary" onClick={() => props.onChange([chosen])}>
              {chosen} 설치
            </button>
          )}
          <Sure label="Pi 제거" sure="정말 제거" onSure={() => props.onChange(["remove"])} />
        </div>
      </section>
    </>
  );
}
