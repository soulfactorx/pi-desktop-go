import { useCallback, useEffect, useRef, useState } from "react";
import * as bridge from "./bridge";
import type { LoginLine, LoginNews, LoginQuestion, Provider } from "./bridge";
import { openUrl } from "./bridge";
import { matches, message } from "./text";

type Way = "oauth" | "api_key";

/** The providers Pi knows, and signing in to them and out. */
export function SignIn(props: { host: string; onChanged: () => void; onPiScreen: () => void }) {
  const { host, onChanged } = props;
  const [all, setAll] = useState<Provider[]>();
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState("");
  const [going, setGoing] = useState<{ provider: Provider; way: Way }>();

  const load = useCallback(() => bridge.providers(host).then(setAll, (e) => setProblem(message(e))), [host]);
  useEffect(() => void load(), [load]);

  const finish = (failed?: string) => {
    if (failed !== undefined) setProblem(failed);
    else setDone(`${going!.provider.name}에 로그인했습니다. 이제 대화에서 모델을 고를 수 있습니다.`);
    setGoing(undefined);
    void load();
    if (failed === undefined) onChanged();
  };
  const begin = (provider: Provider, way: Way) => {
    setProblem("");
    setDone("");
    setGoing({ provider, way });
  };
  const signOut = async (p: Provider) => {
    setProblem("");
    setDone("");
    setBusy(p.id);
    try {
      await bridge.signOut(host, p.id);
      await load();
      onChanged();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy("");
    }
  };

  if (going) return <Login key={`${going.provider.id} ${going.way}`} host={host} provider={going.provider} way={going.way} onEnd={finish} />;

  const shown = all?.filter((p) => matches(query, [p.name, p.id, p.account])) ?? [];
  const group = (title: string, list: Provider[]) =>
    list.length > 0 && (
      <section aria-label={title}>
        <h3>{title}</h3>
        {list.map((p) => (
          <div key={p.id} className="provider">
            <span>
              <b>{p.name}</b>
              {p.account && p.account !== p.name && <small>{p.account}</small>}
              {p.stored ? <small className="good">{p.stored === "oauth" ? "계정으로 로그인됨" : "API 키 저장됨"}</small> : p.ready && <small className="good">쓸 수 있음{p.source && ` (${p.source})`}</small>}
            </span>
            <span className="buttons">
              {p.stored && (
                <button disabled={!!busy} onClick={() => void signOut(p)}>
                  {p.stored === "oauth" ? "로그아웃" : "키 지우기"}
                </button>
              )}
              {p.account && p.stored !== "oauth" && <button onClick={() => begin(p, "oauth")}>계정으로 로그인</button>}
              {p.key && <button onClick={() => begin(p, "api_key")}>{p.stored === "api_key" ? "키 바꾸기" : "API 키"}</button>}
            </span>
          </div>
        ))}
      </section>
    );
  const others = shown.filter((p) => !p.ready && !p.stored && (p.account || p.key));
  return (
    <div className="page">
      <input type="search" aria-label="서비스 찾기" placeholder="서비스 찾기 (예: Claude, OpenAI, Gemini)" value={query} onChange={(e) => setQuery(e.target.value)} />
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {done && (
        <p className="good" role="status">
          {done}
        </p>
      )}
      {!all && !problem && <p className="hint">Pi가 아는 서비스를 불러오는 중…</p>}
      {group("지금 쓸 수 있음", shown.filter((p) => p.ready || p.stored))}
      {group("구독 계정", others.filter((p) => p.account))}
      {group("API 키", others.filter((p) => !p.account))}
      {all && (
        <p className="hint">
          Pi 확장이 더한 서비스는 여기 없습니다.{" "}
          <button className="link" onClick={props.onPiScreen}>
            Pi 화면에서 로그인
          </button>
        </p>
      )}
    </div>
  );
}

const HINTS: Partial<Record<LoginQuestion["type"], string>> = {
  secret: "키는 이 컴퓨터의 Pi 폴더(auth.json)에만 저장됩니다.",
  manual_code: "브라우저에서 로그인하면 저절로 이어집니다. ‘연결할 수 없음’ 화면이 나오거나 코드가 보이면, 그 주소창의 주소 전체나 코드를 복사해서 여기에 붙여 넣으세요.",
};

/** One sign-in, as Pi leads through it: what it tells, and what it asks. */
function Login(props: { host: string; provider: Provider; way: Way; onEnd: (failed?: string) => void }) {
  const { host, provider, way } = props;
  const [id, setId] = useState("");
  const [lines, setLines] = useState<LoginLine[]>([]);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const end = useRef(props.onEnd);
  end.current = props.onEnd;

  useEffect(() => {
    let left = false;
    let mine = "";
    const follow = async () => {
      mine = (await bridge.startLogin(host, provider.id, way)).id;
      if (left) return void bridge.cancelLogin(host, mine).catch(() => {});
      setId(mine);
      for (let after = 0, misses = 0; !left; ) {
        let now;
        try {
          now = await bridge.readLogin(host, mine, after);
          misses = 0;
        } catch (e) {
          // A phone drops connections while the browser shows another page.
          if (++misses > 5) throw e;
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        if (left) return;
        after = now.next;
        setLines((all) => [...all, ...now.said]);
        const last = now.said.find((l) => l.done || l.failed !== undefined);
        if (last || now.ended) return end.current(last?.done ? undefined : (last?.failed ?? "로그인이 끝나지 않았습니다"));
      }
    };
    follow().catch((e) => left || end.current(message(e)));
    return () => {
      left = true;
      if (mine) void bridge.cancelLogin(host, mine).catch(() => {});
    };
  }, [host, provider.id, way]);

  const settled = new Set(lines.map((l) => l.settled));
  const question = lines.flatMap((l) => l.ask ?? []).filter((q) => !settled.has(q.id)).at(-1);
  const news = lines.flatMap((l) => l.tell ?? []);
  const progress = news.at(-1);
  const answer = async (value: string) => {
    setProblem("");
    try {
      await bridge.answerLogin(host, id, question!.id, value);
      setText("");
    } catch (e) {
      setProblem(message(e));
    }
  };
  const cancel = (
    <button type="button" onClick={() => props.onEnd("로그인을 그만두었습니다")}>
      취소
    </button>
  );
  return (
    <div className="page">
      <h2>{provider.name} 로그인</h2>
      {news.map((n, i) => n.type !== "progress" && <News key={i} news={n} />)}
      {question?.options ? (
        <div className="choices" role="group" aria-label={question.message}>
          <p>{question.message}</p>
          {question.options.map((o) => (
            <button key={o.id} onClick={() => void answer(o.id)}>
              {o.label}
              {o.description && <small>{o.description}</small>}
            </button>
          ))}
        </div>
      ) : question ? (
        <form
          key={question.id}
          onSubmit={(e) => {
            e.preventDefault();
            void answer(text.trim());
          }}
        >
          <label>
            {question.message}
            <input
              autoFocus={question.type !== "manual_code"}
              type={question.type === "secret" ? "password" : "text"}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={question.placeholder}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {HINTS[question.type] && <p className="hint">{HINTS[question.type]}</p>}
          <div className="actions">
            {cancel}
            <button className="primary">확인</button>
          </div>
        </form>
      ) : (
        <p className="hint" role="status">
          {progress?.type === "progress" ? progress.message : news.length > 0 ? "브라우저에서 로그인하기를 기다리는 중…" : "준비하는 중…"}
        </p>
      )}
      {problem && <p className="problem">{problem}</p>}
      {(!question || question.options) && <div className="actions">{cancel}</div>}
    </div>
  );
}

function News({ news }: { news: Exclude<LoginNews, { type: "progress" }> }) {
  const [copied, setCopied] = useState(false);
  if (news.type === "info") {
    return (
      <p>
        {news.message}
        {news.links?.map((l) => (
          <button key={l.url} className="link" onClick={() => openUrl(l.url)}>
            {l.label ?? l.url}
          </button>
        ))}
      </p>
    );
  }
  const url = news.type === "auth_url" ? news.url : news.verificationUri;
  return (
    <div className="access made">
      {news.type === "device_code" && (
        <>
          <span>아래 코드를 로그인 페이지에 입력하세요.</span>
          <code>{news.userCode}</code>
          <button onClick={() => void navigator.clipboard?.writeText(news.userCode).then(() => setCopied(true))}>{copied ? "복사했습니다" : "코드 복사"}</button>
        </>
      )}
      {news.type === "auth_url" && news.instructions && <span className="hint">{news.instructions}</span>}
      <button className="primary" onClick={() => openUrl(url)}>
        로그인 페이지 열기
      </button>
      <details>
        <summary>다른 기기에서 열려면</summary>
        <code className="url">{url}</code>
      </details>
    </div>
  );
}
