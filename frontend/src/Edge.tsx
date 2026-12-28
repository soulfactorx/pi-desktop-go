import { useEffect, useState } from "react";

const KEPT = "pi-desktop-go.list-width";
const USUAL = 250;
const fit = (width: number) => Math.round(Math.min(480, Math.max(200, width)));

/** The edge between the list and the conversation: drags to another width, and twice pressed goes back to the usual one. */
export function Edge() {
  const [width, setWidth] = useState(() => fit(Number(localStorage.getItem(KEPT)) || USUAL));
  useEffect(() => {
    document.documentElement.style.setProperty("--list", `${width}px`);
    localStorage.setItem(KEPT, String(width));
  }, [width]);
  return (
    <div
      className="edge"
      role="separator"
      aria-orientation="vertical"
      aria-label="목록 너비"
      aria-valuenow={width}
      aria-valuemin={200}
      aria-valuemax={480}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && setWidth(fit(e.clientX))}
      onDoubleClick={() => setWidth(USUAL)}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
        if (step) setWidth((w) => fit(w + step));
      }}
    />
  );
}
