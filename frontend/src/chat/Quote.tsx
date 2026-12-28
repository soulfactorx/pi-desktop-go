import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { copy } from "../clipboard";

const WIDTH = 190;

/** What can be done with a text chosen in the conversation, beside it. */
export function Quote(props: { view: RefObject<HTMLElement>; onQuote?: (text: string) => void }) {
  const [spot, setSpot] = useState<{ text: string; left: number; top: number }>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const view = props.view.current!;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      setCopied(false);
      const chosen = getSelection();
      const text = chosen?.toString().trim();
      const range = text && chosen!.getRangeAt(0);
      const box = view.getBoundingClientRect();
      const end = range && view.contains(range.commonAncestorContainer) ? [...range.getClientRects()].at(-1) : undefined;
      if (!end || end.bottom < box.top || end.top > box.bottom) return setSpot(undefined);
      const under = end.bottom + 8;
      setSpot({
        text: text!,
        left: Math.max(8, Math.min(end.right - WIDTH / 2, innerWidth - WIDTH - 8)),
        top: under + 44 > box.bottom ? Math.max(8, end.top - 48) : under,
      });
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(look, 150);
    };
    document.addEventListener("selectionchange", later);
    view.addEventListener("scroll", later, { passive: true });
    addEventListener("resize", later);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", later);
      view.removeEventListener("scroll", later);
      removeEventListener("resize", later);
    };
  }, [props.view]);

  if (!spot) return null;
  return createPortal(
    // Without this a press would take the choice away before the click.
    <div className="quote" style={{ left: spot.left, top: spot.top }} onMouseDown={(e) => e.preventDefault()}>
      {props.onQuote && (
        <button
          onClick={() => {
            getSelection()?.removeAllRanges();
            setSpot(undefined);
            props.onQuote!(spot.text);
          }}
        >
          이 부분 묻기
        </button>
      )}
      <button onClick={() => void copy(spot.text).then(setCopied)}>{copied ? "복사했습니다" : "복사"}</button>
    </div>,
    document.body,
  );
}
