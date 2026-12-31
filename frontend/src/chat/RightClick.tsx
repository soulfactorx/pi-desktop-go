import { Copy, Search } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { copy } from "../clipboard";
import { touch } from "../touch";

const WIDTH = 200;
const HEIGHT = 80;

/**
 * The conversation's menu at a right click. Links, pictures and fields keep
 * the browser's own, as does everything with Shift held, and on a touch
 * screen a long press goes on choosing text.
 */
export function RightClick(props: { view: RefObject<HTMLElement>; onFind: () => void }) {
  const [spot, setSpot] = useState<{ left: number; top: number; text: string }>();
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = props.view.current!;
    const open = (e: MouseEvent) => {
      if (touch || e.shiftKey || (e.target as Element).closest("a, img, video, input, textarea")) return;
      e.preventDefault();
      setSpot({ left: Math.min(e.clientX, innerWidth - WIDTH - 8), top: Math.min(e.clientY, innerHeight - HEIGHT - 8), text: getSelection()?.toString().trim() ?? "" });
    };
    view.addEventListener("contextmenu", open);
    return () => view.removeEventListener("contextmenu", open);
  }, [props.view]);
  useEffect(() => {
    if (!spot) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !at.current?.contains(e.target as Node)) setSpot(undefined);
    };
    const events = ["pointerdown", "keydown", "wheel", "blur"];
    for (const name of events) window.addEventListener(name, close);
    return () => events.forEach((name) => window.removeEventListener(name, close));
  }, [spot]);

  if (!spot) return null;
  const choose = (run: () => void) => () => {
    setSpot(undefined);
    run();
  };
  return createPortal(
    // Without this a press would take the chosen text away before the click.
    <div className="menu at-pointer" ref={at} style={{ left: spot.left, top: spot.top }} onMouseDown={(e) => e.preventDefault()}>
      <div role="menu" aria-label="대화 내용">
        <button role="menuitem" onClick={choose(props.onFind)}>
          <Search />
          대화에서 찾기
        </button>
        <button role="menuitem" disabled={!spot.text} onClick={choose(() => void copy(spot.text))}>
          <Copy />
          복사
        </button>
      </div>
    </div>,
    document.body,
  );
}
