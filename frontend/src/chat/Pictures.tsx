import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Modal } from "../dialogs";

/** The pictures of a message. A press shows one large. */
export function Pictures(props: { list: Array<{ mimeType: string; data: string }> }) {
  const [at, setAt] = useState<number>();
  /** In its own size, not fitted to the window */
  const [actual, setActual] = useState(false);
  const url = (i: number) => `data:${props.list[i]!.mimeType};base64,${props.list[i]!.data}`;
  const go = (step: number) => {
    setActual(false);
    setAt((at! + step + props.list.length) % props.list.length);
  };
  const many = props.list.length > 1;
  return (
    <>
      {props.list.map((_, i) => (
        <button key={i} className="picture" title="크게 보기" onClick={() => (setActual(false), setAt(i))}>
          <img alt="보낸 이미지" src={url(i)} />
        </button>
      ))}
      {at !== undefined && (
        <Modal label="이미지 크게 보기" className="large" onClose={() => setAt(undefined)}>
          <div className={actual ? "actual" : ""} onKeyDown={(e) => many && (e.key === "ArrowLeft" ? go(-1) : e.key === "ArrowRight" && go(1))}>
            <button autoFocus title={actual ? "창에 맞추기" : "원래 크기로"} onClick={() => setActual(!actual)}>
              <img alt="보낸 이미지" src={url(at)} />
            </button>
          </div>
          <div className="actions">
            {many && (
              <>
                <button aria-label="앞의 이미지" onClick={() => go(-1)}>
                  <ChevronLeft />
                </button>
                <span>
                  {at + 1} / {props.list.length}
                </span>
                <button aria-label="다음 이미지" onClick={() => go(1)}>
                  <ChevronRight />
                </button>
              </>
            )}
            <button className="primary" onClick={() => setAt(undefined)}>
              닫기
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
