import { ArrowDown, ArrowUp, List } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { Modal } from "../dialogs";

/**
 * Finding one's way in a long conversation: a button to its end while it is
 * elsewhere, one to the question before, and one to a list of the questions.
 */
export function Turns(props: { view: RefObject<HTMLElement>; onEnd: () => void }) {
  const { view } = props;
  const [away, setAway] = useState(false);
  const [list, setList] = useState<string[]>();
  useEffect(() => {
    const el = view.current!;
    const look = () => setAway(el.scrollHeight - el.scrollTop - el.clientHeight > el.clientHeight / 2);
    el.addEventListener("scroll", look, { passive: true });
    return () => el.removeEventListener("scroll", look);
  }, [view]);

  const questions = () => [...view.current!.querySelectorAll<HTMLElement>(".user:not(.waiting)")];
  const topOf = (el: HTMLElement) => el.getBoundingClientRect().top - view.current!.getBoundingClientRect().top;
  // Without the time below it
  const said = (el: HTMLElement) => [...el.childNodes].map((n) => (n.nodeName === "SMALL" ? "" : n.textContent)).join("");
  const show = (el: HTMLElement) => {
    view.current!.scrollTop += topOf(el) - 12;
    el.classList.add("shown");
    setTimeout(() => el.classList.remove("shown"), 1200);
  };
  return (
    <>
      {away && (
        <div className="turns">
          <button title="앞의 질문으로" aria-label="앞의 질문으로" onClick={() => show(questions().findLast((q) => topOf(q) < 0) ?? questions()[0]!)}>
            <ArrowUp />
          </button>
          <button title="질문 목록" aria-label="질문 목록" onClick={() => setList(questions().map((q) => said(q).trim().slice(0, 200) || "(이미지)"))}>
            <List />
          </button>
          <button title="맨 아래로" aria-label="맨 아래로" onClick={props.onEnd}>
            <ArrowDown />
          </button>
        </div>
      )}
      {list && (
        <Modal label="질문 목록" className="tall" onClose={() => setList(undefined)}>
          <h2>질문 목록</h2>
          <div className="rows">
            {list.map((text, i) => (
              <button
                key={i}
                onClick={() => {
                  setList(undefined);
                  const q = questions()[i];
                  if (q) show(q);
                }}
              >
                {text}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
