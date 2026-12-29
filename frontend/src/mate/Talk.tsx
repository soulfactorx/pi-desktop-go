import { ArrowUp, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatLine } from "../../../agentkit/mate/src/shared";
import { Sure } from "../agent/parts";
import { Markdown } from "../chat/Markdown";
import { readPicture, type Picture } from "../chat/images";
import { at, dollars } from "./labels";
import type { Mate } from "./useMate";

const DRAFT = "pi-desktop.mate-draft";
const MAX_PICTURES = 4;
const EXAMPLES = ["지금 어떤 상태야?", "평일 아침 9시에 이 저장소를 살펴 줘", "이 기기에서 메모리를 많이 쓰는 게 뭐야?"];

/** The conversation with Mate. It answers by itself in the background, so what is said goes in a line. */
export function Talk({ mate }: { mate: Mate }) {
  const { now, call, run } = mate;
  const [text, setText] = useState(() => sessionStorage.getItem(DRAFT) ?? "");
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [sending, setSending] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const lines = now.chat.lines.filter((l) => l.kind !== "expire");
  const answered = new Set(now.chat.lines.map((l) => l.answerTo));

  useLayoutEffect(() => {
    const el = area.current!;
    el.style.height = "auto";
    // On a phone it may still be behind the list, with no height of its own.
    if (el.scrollHeight) el.style.height = `${Math.min(el.scrollHeight + 2, 240)}px`;
    sessionStorage.setItem(DRAFT, text);
  }, [text]);
  useEffect(() => {
    if (atEnd.current) view.current!.scrollTop = view.current!.scrollHeight;
  }, [lines.length, now.chat.busy]);

  const send = async (said: string, answerTo?: string) => {
    if (sending || (!said.trim() && pictures.length === 0)) return;
    setSending(true);
    atEnd.current = true;
    const own = answerTo ? [] : pictures;
    if (await run(() => call("chatSend", said.trim(), answerTo, own))) {
      if (!answerTo) {
        setText("");
        setPictures([]);
      }
    }
    setSending(false);
  };
  const attach = (files: Iterable<File>) =>
    void run(async () => {
      const read: Picture[] = [];
      for (const f of files) read.push(await readPicture(f));
      setPictures((all) => [...all, ...read].slice(0, MAX_PICTURES));
    });

  return (
    <>
      <div
        className="items"
        ref={view}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        <div className="column" role="log" aria-label="Mate와 나눈 대화">
          {lines.length === 0 && (
            <div>
              <p className="hint">Mate는 이 기기에 머물면서 맡긴 임무를 정한 때에 하고, 알릴 것이 있으면 알려 줍니다. 파일을 바꾸는 일은 적용하기 전에 묻습니다.</p>
              <div className="buttons">
                {EXAMPLES.map((e) => (
                  <button key={e} onClick={() => (setText(e), area.current!.focus())}>
                    {e}
                  </button>
                ))}
              </div>
            </div>
          )}
          {lines.map((l) => (
            <Line key={l.id} line={l} open={l.kind === "question" && !answered.has(l.id)} disabled={sending} onAnswer={(a) => void send(a, l.id)} />
          ))}
          {now.chat.busy && <div className="working">생각하는 중…</div>}
          {!now.chat.busy && now.chat.pending > 0 && <div className="working">맡긴 일 {now.chat.pending}개를 하는 중입니다. 끝나면 여기에 알립니다.</div>}
        </div>
      </div>
      <div className="column bottom">
        <div className="composer">
          {pictures.length > 0 && (
            <div className="pictures">
              {pictures.map((p, i) => (
                <button key={i} title="빼기" aria-label="이미지 빼기" onClick={() => setPictures(pictures.filter((o) => o !== p))}>
                  <img src={`data:${p.mimeType};base64,${p.data}`} alt="" />
                </button>
              ))}
            </div>
          )}
          <form
            className="card"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <textarea
              ref={area}
              rows={1}
              aria-label="Mate에게 할 말"
              placeholder="Mate에게 말하기"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
                if (files.length === 0) return;
                e.preventDefault();
                attach(files);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                void send(text);
              }}
            />
            <div className="line">
              <button type="button" className="ghost" title="이미지 붙이기" aria-label="이미지 붙이기" onClick={() => chooser.current!.click()}>
                <Plus />
              </button>
              <input ref={chooser} type="file" accept="image/*" multiple hidden onChange={(e) => (attach([...(e.target.files ?? [])]), (e.target.value = ""))} />
              {lines.length > 0 && (
                <div className="info">
                  <button type="button" className="ghost" title="지금까지의 대화는 남기고 새로 시작합니다" onClick={() => void send("/new")}>
                    새 대화
                  </button>
                  <Sure label="대화 지우기" sure="휴지통으로 옮기기" disabled={mate.busy} onSure={() => void run(() => call("clearChat"))} />
                </div>
              )}
              <button className="primary send" title="보내기" aria-label="보내기" disabled={sending || (!text.trim() && pictures.length === 0)}>
                <ArrowUp />
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

function Line(props: { line: ChatLine; open: boolean; disabled: boolean; onAnswer: (text: string) => void }) {
  const { line } = props;
  if (line.kind === "divider") return <div className="notice divider" role="separator">{line.text || "새 대화"}</div>;
  if (line.role === "user")
    return (
      <div className="user" title={at(line.at)}>
        {line.text}
        {(!!line.images || line.source === "telegram") && <small>{[line.source === "telegram" && "휴대폰에서", line.images && `이미지 ${line.images}장`].filter(Boolean).join(" · ")}</small>}
      </div>
    );
  if (line.kind === "notice") return <div className="notice">{line.text}</div>;
  return (
    <div className={props.open ? "banner question" : undefined}>
      <div>
        <Markdown text={line.text} />
        <span className="usage">{[at(line.at), dollars(line.usage?.costUsd)].filter(Boolean).join(" · ")}</span>
      </div>
      {props.open && line.options && (
        <div className="actions">
          {line.options.map((o, i) => (
            <button key={o} className={i === 0 ? "primary" : undefined} disabled={props.disabled} onClick={() => props.onAnswer(o)}>
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
