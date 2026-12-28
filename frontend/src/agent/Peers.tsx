import { useCallback, useEffect, useState } from "react";
import type { AgentCard, CardDraft, NetworkState, PeerPolicy, PeerSettings } from "../../../agentkit/kit/src/network-types";
import * as bridge from "../bridge";
import { FolderPicker } from "../FolderPicker";
import { Problem, Sure } from "./parts";
import { useAgent, when } from "./useAgent";

const LOG: Record<NetworkState["log"][number]["status"], string> = {
  answered: "답함",
  task: "맡은 일",
  denied: "받지 않음",
  limit: "하루에 받을 만큼 받음",
  loop: "너무 많이 거쳐 옴",
  error: "실패",
};

/** Other people's agents: they ask each other, and give each other work. */
export function Peers({ host }: { host: string }) {
  const { call, run, problem, busy } = useAgent(host);
  const [state, setState] = useState<NetworkState>();
  const [address, setAddress] = useState("");
  const [found, setFound] = useState<AgentCard>();
  const [card, setCard] = useState<CardDraft>();
  /** The task a folder is being chosen for */
  const [choosing, setChoosing] = useState("");
  const load = useCallback(async () => {
    await call("checkPairings").catch(() => {}); // one that can't be reached is no reason to show nothing
    setState(await call<NetworkState>("networkState"));
  }, [call]);
  useEffect(() => void run(load), [run, load]);
  const change = (name: string, ...args: unknown[]) => run(async () => (await call(name, ...args), await load()));

  // It takes a while until the agent listens, and others answer when they like.
  const waiting = !!state && ((state.settings.enabled && !state.listening) || state.outbound.some((o) => o.status === "pending"));
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load().catch(() => {}), 10_000);
    return () => clearInterval(timer);
  }, [waiting, load]);

  if (card)
    return (
      <Card
        card={card}
        problem={problem}
        busy={busy}
        onDraft={async (c) => {
          let draft: Partial<CardDraft> | undefined;
          await run(async () => {
            const named = (await bridge.history(host, "agent").catch(() => [])).flatMap((s) => (s.name ? [s.name] : []));
            draft = await call<Partial<CardDraft>>("suggestCard", c, named);
          });
          return draft;
        }}
        onSave={(c) => void change("saveCard", c).then((ok) => ok && setCard(undefined))}
        onClose={() => setCard(undefined)}
      />
    );
  if (!state)
    return (
      <div className="page">
        <Problem text={problem} />
        {!problem && <p className="hint">읽는 중…</p>}
      </div>
    );
  const { settings } = state;
  const set = (s: Partial<PeerSettings>) => void change("setNetworkSettings", { ...settings, ...s });
  return (
    <div className="page">
      <p className="hint">다른 사람의 Agent와 서로 묻고 일을 맡깁니다. 지식은 넘기지 않고 답만 줍니다.</p>
      <Problem text={problem} />
      {state.taskRequests.map((t) => (
        <section key={t.id} className="banner question" aria-label="맡아 달라는 일">
          <div>
            <strong>{t.title}</strong> <span className="hint">{t.peerName}가 맡김</span>
            <pre>{t.instruction}</pre>
            <p className="hint">고른 폴더 안의 파일만 읽고 쓰며, 명령은 실행하지 않습니다. 결과는 맡긴 쪽에 갑니다.</p>
          </div>
          <div className="actions">
            <button disabled={busy} onClick={() => void change("rejectPeerTask", t.id)}>
              거절
            </button>
            <button className="primary" disabled={busy} onClick={() => setChoosing(t.id)}>
              폴더를 골라 승인
            </button>
          </div>
        </section>
      ))}
      {state.inbound.map((r) => (
        <section key={r.requestId} className="banner question" aria-label="연결 요청">
          <div>
            <strong>{r.name}</strong> <span className="hint">{r.address}</span>
            <p>{r.description}</p>
          </div>
          <div className="actions">
            <button disabled={busy} onClick={() => void change("rejectPairing", r.requestId)}>
              거절
            </button>
            <button className="primary" disabled={busy} onClick={() => void change("approvePairing", r.requestId)}>
              연결 승인
            </button>
          </div>
        </section>
      ))}
      <section>
        <h3>받기</h3>
        <label className="check">
          <input type="checkbox" checked={settings.enabled} disabled={busy} onChange={(e) => set({ enabled: e.target.checked })} />
          <span>같은 네트워크의 다른 Agent가 연결을 청할 수 있게 하기</span>
        </label>
        {settings.enabled && (
          <>
            <label>
              상대에게 알려 줄 주소
              <select value={settings.advertise ?? ""} disabled={busy} onChange={(e) => set({ advertise: e.target.value })}>
                {[...new Set([settings.advertise ?? "", ...state.lanAddresses])].filter(Boolean).map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
            <p className="hint">{state.listening ? "받고 있습니다." : "켜는 중입니다. 30초쯤 걸립니다."}</p>
          </>
        )}
        <div className="buttons">
          <button onClick={() => setCard(state.card)}>내 소개 고치기</button>
        </div>
      </section>
      <section>
        <h3>연결하기</h3>
        <form
          className="pair"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => setFound(await call<AgentCard>("previewPeer", address)));
          }}
        >
          <input
            aria-label="상대 주소"
            placeholder="192.168.0.20:7811"
            autoCapitalize="off"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setFound(undefined);
            }}
          />
          <button disabled={busy || !address.trim()}>찾기</button>
        </form>
        {found && (
          <div className="provider">
            <span>
              <b>{found.name}</b>
              <small>{found.description}</small>
              {found.skills.length > 0 && <small>잘하는 것: {found.skills.map((s) => s.name).join(", ")}</small>}
              {!settings.enabled && <small>상대의 답을 받으려면 먼저 위에서 받기를 켜세요.</small>}
            </span>
            <button
              className="primary"
              disabled={busy || !settings.enabled}
              onClick={() =>
                void change("pairWith", address).then((ok) => {
                  if (!ok) return;
                  setAddress("");
                  setFound(undefined);
                })
              }
            >
              연결 청하기
            </button>
          </div>
        )}
        {state.outbound.map((o) => (
          <p key={o.requestId} className="hint">
            {o.name}: {o.status === "rejected" ? "거절했습니다" : "상대의 승인을 기다립니다"}
          </p>
        ))}
      </section>
      <section>
        <h3>연결된 Agent</h3>
        {state.peers.length === 0 && <p className="hint">없습니다. 연결하면 대화에서 “○○에게 물어봐”라고 할 수 있습니다.</p>}
        {state.peers.map((p) => {
          const allow = (policy: Partial<PeerPolicy>) => void change("setPeerPolicy", p.id, { ...p.policy, ...policy });
          return (
            <div key={p.id} className="provider">
              <span>
                <b>{p.name}</b>
                <small>{p.address}</small>
                {p.description && <small>{p.description}</small>}
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={p.policy.question === "auto"}
                    onChange={(e) => allow({ question: e.target.checked ? "auto" : "deny" })}
                  />
                  <span>질문에 답하기 (하루 {p.policy.dailyLimit}개까지)</span>
                </label>
                <label className="check">
                  <input type="checkbox" disabled={busy} checked={p.policy.task !== "deny"} onChange={(e) => allow({ task: e.target.checked ? "ask" : "deny" })} />
                  <span>일을 맡기면 나에게 묻기</span>
                </label>
              </span>
              <span className="buttons">
                <Sure label="끊기" sure="정말 끊기" disabled={busy} onSure={() => void change("forgetPeer", p.id)} />
              </span>
            </div>
          );
        })}
      </section>
      {state.log.length > 0 && (
        <details>
          <summary>받은 질문</summary>
          {state.log.map((l, i) => (
            <div key={i} className="provider">
              <span>
                <b>{l.question}</b>
                <small>
                  {when(l.at)} · {l.peerName} · {LOG[l.status]}
                </small>
              </span>
            </div>
          ))}
        </details>
      )}
      {choosing && (
        <FolderPicker
          host={host}
          onCancel={() => setChoosing("")}
          onPick={(folder) => {
            setChoosing("");
            void change("approvePeerTask", choosing, folder);
          }}
        />
      )}
    </div>
  );
}

const inLines = (skills: CardDraft["skills"]) => skills.map((s) => (s.description ? `${s.name}: ${s.description}` : s.name)).join("\n");

/** How this agent introduces itself: "name: what it is" in each line. */
function Card(props: {
  card: CardDraft;
  problem: string;
  busy: boolean;
  onDraft: (card: CardDraft) => Promise<Partial<CardDraft> | undefined>;
  onSave: (card: CardDraft) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(props.card.name);
  const [description, setDescription] = useState(props.card.description);
  const [skills, setSkills] = useState(inLines(props.card.skills));
  const [drafting, setDrafting] = useState(false);
  const written = (): CardDraft => ({
    name,
    description,
    skills: skills
      .split("\n")
      .filter((l) => l.trim())
      .map((line) => {
        const [skill = "", ...rest] = line.split(":");
        return { id: props.card.skills.find((s) => s.name === skill.trim())?.id ?? "", name: skill.trim(), description: rest.join(":").trim() };
      }),
  });
  const draft = async () => {
    setDrafting(true);
    const made = await props.onDraft(written());
    setDrafting(false);
    if (made?.description) setDescription(made.description);
    if (made?.skills?.length) setSkills(inLines(made.skills));
  };
  return (
    <div className="page editor">
      <p className="hint">연결하기 전의 상대에게도 보입니다.</p>
      <label>
        이름
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        소개
        <input value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <textarea
        aria-label="잘하는 것"
        placeholder={"잘하는 것을 한 줄에 하나씩\n빌드 오류 찾기: Maven과 Gradle"}
        value={skills}
        onChange={(e) => setSkills(e.target.value)}
      />
      <p className="hint">초안은 지식의 제목·태그와 대화 이름만 모델에 보내 만듭니다. 저장하기 전에는 아무에게도 보이지 않습니다.</p>
      <Problem text={props.problem} />
      <div className="actions">
        <button disabled={props.busy} onClick={() => void draft()}>
          {drafting ? "만드는 중…" : "지식으로 초안 만들기"}
        </button>
        <button onClick={props.onClose}>닫기</button>
        <button className="primary" disabled={props.busy || !name.trim()} onClick={() => props.onSave(written())}>
          저장
        </button>
      </div>
    </div>
  );
}
