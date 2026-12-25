import { useCallback, useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { PiStatus } from "./bridge";
import { inFolder, type Json } from "./json";
import { changeJson, readJson } from "./json-file";
import { emptyModel, isSecret, keyOf, servers, withoutServer, withServer, type ModelRow, type ServerForm } from "./models-file";
import { TextEditor } from "./TextEditor";
import { message } from "./text";

const KINDS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];
const PRESETS = [
  { label: "Ollama", id: "ollama", baseUrl: "http://localhost:11434/v1", key: "ollama" },
  { label: "LM Studio", id: "lm-studio", baseUrl: "http://localhost:1234/v1", key: "lm-studio" },
  { label: "그 밖의 OpenAI 호환 서버", id: "", baseUrl: "", key: "" },
];

interface Draft extends ServerForm {
  /** What it is called in the file; undefined: a new one */
  before?: string;
}

/** The servers and models of the user's own, in models.json. */
export function Models(props: { host: string; status: PiStatus; onChanged: () => void }) {
  const { host, onChanged } = props;
  const path = inFolder(props.status.data.agentDir, "models.json");
  const [data, setData] = useState<Json>();
  const [draft, setDraft] = useState<Draft>();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState("");
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");

  const load = useCallback(() => {
    setProblem("");
    readJson(host, path).then((f) => setData(f.data), (e) => setProblem(message(e)));
  }, [host, path]);
  useEffect(load, [load]);

  const change = async (next: (now: Json) => Json) => {
    setProblem("");
    try {
      setData(await changeJson(host, path, next));
      setDraft(undefined);
      setRemoving("");
      onChanged();
    } catch (e) {
      setProblem(message(e));
    }
  };
  const begin = (d: Draft) => {
    setProblem("");
    setSaid("");
    setDraft(d);
  };

  if (editing)
    return (
      <TextEditor
        host={host}
        path={path}
        first={'{\n  "providers": {}\n}\n'}
        onSaved={() => {
          load();
          onChanged();
        }}
        onClose={() => setEditing(false)}
      />
    );
  const trouble = problem && (
    <p className="problem" role="alert">
      {problem}
    </p>
  );
  if (!draft)
    return (
      <div className="page">
        <p className="hint">Pi가 아는 서비스의 모델은 로그인하면 저절로 나옵니다. 여기서는 직접 돌리는 서버(Ollama 등)나 Pi가 모르는 모델을 더합니다.</p>
        {trouble}
        {data &&
          servers(data).map((s) => (
            <div key={s.id} className="provider">
              <span>
                <b>{s.id}</b>
                <small>{s.baseUrl}</small>
                <small>모델 {s.models.length}개</small>
              </span>
              <span className="buttons">
                {removing === s.id ? (
                  <>
                    <button onClick={() => setRemoving("")}>두기</button>
                    <button className="primary" onClick={() => void change((now) => withoutServer(now, s.id))}>
                      정말 지우기
                    </button>
                  </>
                ) : (
                  <>
                    <button onClick={() => begin({ ...s, before: s.id })}>고치기</button>
                    <button onClick={() => setRemoving(s.id)}>지우기</button>
                  </>
                )}
              </span>
            </div>
          ))}
        {data && (
          <section>
            <h3>서버 더하기</h3>
            <div className="buttons">
              {PRESETS.map((p) => (
                <button key={p.label} onClick={() => begin({ id: p.id, baseUrl: p.baseUrl, api: KINDS[0]!, key: p.key, models: [] })}>
                  {p.label}
                </button>
              ))}
            </div>
          </section>
        )}
        <div className="actions">
          <button onClick={() => setEditing(true)}>파일 고치기</button>
        </div>
      </div>
    );

  const patch = (more: Partial<Draft>) => setDraft({ ...draft, ...more });
  const row = (i: number, more: Partial<ModelRow>) => patch({ models: draft.models.map((m, n) => (n === i ? { ...m, ...more } : m)) });
  const kept = data && draft.before ? keyOf(data, draft.before) : undefined;
  const ask = async () => {
    setProblem("");
    setSaid("서버에 묻는 중…");
    try {
      const ids = await bridge.probeModels(host, draft.baseUrl.trim(), draft.key ?? kept);
      const fresh = ids.filter((id) => !draft.models.some((m) => m.id === id));
      patch({ models: [...draft.models.filter((m) => m.id.trim()), ...fresh.map(emptyModel)] });
      setSaid(`서버에 모델이 ${ids.length}개 있습니다. 쓰지 않을 것은 빼세요.`);
    } catch (e) {
      setSaid("");
      setProblem(message(e));
    }
  };
  return (
    <form
      className="page"
      onSubmit={(e) => {
        e.preventDefault();
        void change((now) => withServer(now, draft, draft.before));
      }}
    >
      <label>
        이름
        <input required autoCapitalize="off" value={draft.id} placeholder="예: my-server" onChange={(e) => patch({ id: e.target.value })} />
      </label>
      <label>
        주소
        <input inputMode="url" autoCapitalize="off" value={draft.baseUrl} placeholder="예: http://192.168.0.10:8000/v1" onChange={(e) => patch({ baseUrl: e.target.value })} />
      </label>
      <label>
        API 키
        <input
          autoCapitalize="off"
          autoComplete="off"
          type={isSecret(draft.key) ? "password" : "text"}
          value={draft.key ?? (isSecret(kept) ? "" : (kept ?? ""))}
          placeholder={isSecret(kept) ? "저장된 키가 있습니다. 바꿀 때만 넣으세요" : "없으면 비워 두세요. $이름은 환경 변수입니다"}
          onChange={(e) => patch({ key: e.target.value })}
        />
      </label>
      <label>
        통신 방식
        <select value={draft.api} onChange={(e) => patch({ api: e.target.value })}>
          {draft.before !== undefined && <option value="">정하지 않음</option>}
          {[...new Set([...KINDS, draft.api])].filter(Boolean).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      <h3>모델</h3>
      {draft.models.map((m, i) => (
        <fieldset key={i} className="model">
          <div className="pair">
            <input aria-label="모델 ID" autoCapitalize="off" placeholder="모델 ID" value={m.id} onChange={(e) => row(i, { id: e.target.value })} />
            <button type="button" onClick={() => patch({ models: draft.models.filter((_, n) => n !== i) })}>
              빼기
            </button>
          </div>
          <details>
            <summary>자세히</summary>
            <input aria-label="보일 이름" placeholder="보일 이름" value={m.name} onChange={(e) => row(i, { name: e.target.value })} />
            <div className="pair">
              <input aria-label="문맥 길이" inputMode="numeric" placeholder="문맥 길이 (토큰)" value={m.contextWindow} onChange={(e) => row(i, { contextWindow: e.target.value })} />
              <input aria-label="답의 길이" inputMode="numeric" placeholder="답의 길이 (토큰)" value={m.maxTokens} onChange={(e) => row(i, { maxTokens: e.target.value })} />
            </div>
            <label className="check">
              <input type="checkbox" checked={m.reasoning} onChange={(e) => row(i, { reasoning: e.target.checked })} /> 생각하는 모델
            </label>
            <label className="check">
              <input type="checkbox" checked={m.image} onChange={(e) => row(i, { image: e.target.checked })} /> 이미지를 봄
            </label>
          </details>
        </fieldset>
      ))}
      <div className="buttons">
        <button type="button" disabled={!draft.baseUrl.trim()} onClick={() => void ask()}>
          서버에서 모델 불러오기
        </button>
        <button type="button" onClick={() => patch({ models: [...draft.models, emptyModel()] })}>
          모델 직접 더하기
        </button>
      </div>
      {said && (
        <p className="hint" role="status">
          {said}
        </p>
      )}
      {trouble}
      <div className="actions">
        <button type="button" onClick={() => setDraft(undefined)}>
          취소
        </button>
        <button className="primary">저장</button>
      </div>
    </form>
  );
}
