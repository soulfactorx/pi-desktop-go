import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { findRanges, paint, type FindOptions } from "./search";

const OPTIONS = "pi-desktop.find";

/** Looks for words in the conversation. again: changes when the conversation does. */
export function Find(props: { view: RefObject<HTMLElement>; again: unknown; onClose: () => void }) {
  const [query, setQuery] = useState(() => {
    const chosen = getSelection()?.toString().trim() ?? "";
    return chosen.includes("\n") || chosen.length > 200 ? "" : chosen;
  });
  const [options, setOptions] = useState<FindOptions>(() => ({ exact: false, word: false, ...(JSON.parse(localStorage.getItem(OPTIONS) ?? "{}") as Partial<FindOptions>) }));
  const [found, setFound] = useState<Range[]>([]);
  const [at, setAt] = useState(0);
  const asked = useRef("");

  useEffect(() => {
    const timer = setTimeout(() => {
      const ranges = findRanges(props.view.current!, query, options);
      setFound(ranges);
      const now = JSON.stringify([query, options]);
      if (asked.current === now) setAt((n) => Math.min(n, Math.max(0, ranges.length - 1)));
      else go(ranges, 0);
      asked.current = now;
    }, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, options, props.again]);
  useEffect(() => paint(found, at), [found, at]);
  useEffect(() => () => paint([], 0), []);

  const go = (ranges: Range[], to: number) => {
    if (ranges.length === 0) return setAt(0);
    const next = (to + ranges.length) % ranges.length;
    setAt(next);
    const range = ranges[next]!;
    for (let el = range.startContainer.parentElement; el; el = el.parentElement) if (el instanceof HTMLDetailsElement) el.open = true;
    const view = props.view.current!;
    view.scrollTop += range.getBoundingClientRect().top - view.getBoundingClientRect().top - view.clientHeight / 3;
  };
  const switchTo = (part: Partial<FindOptions>) => {
    const next = { ...options, ...part };
    setOptions(next);
    localStorage.setItem(OPTIONS, JSON.stringify(next));
  };

  return (
    <div
      className="find"
      role="search"
      aria-label="대화에서 찾기"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") props.onClose();
      }}
    >
      <input
        autoFocus
        aria-label="찾을 말"
        placeholder="대화에서 찾기"
        value={query}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          go(found, at + (e.shiftKey ? -1 : 1));
        }}
      />
      <span role="status">{query && (found.length ? `${at + 1}/${found.length}` : "없음")}</span>
      <button className="ghost" title="대소문자 구분" aria-pressed={options.exact} onClick={() => switchTo({ exact: !options.exact })}>
        Aa
      </button>
      <button className="ghost" title="단어 전체" aria-pressed={options.word} onClick={() => switchTo({ word: !options.word })}>
        <u>ab</u>
      </button>
      <button className="ghost" title="앞의 것" aria-label="앞의 것" disabled={!found.length} onClick={() => go(found, at - 1)}>
        <ChevronUp />
      </button>
      <button className="ghost" title="다음 것" aria-label="다음 것" disabled={!found.length} onClick={() => go(found, at + 1)}>
        <ChevronDown />
      </button>
      <button className="ghost" title="닫기" aria-label="찾기 닫기" onClick={props.onClose}>
        <X />
      </button>
    </div>
  );
}
