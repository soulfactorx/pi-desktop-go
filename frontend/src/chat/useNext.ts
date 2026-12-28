import { useCallback, useEffect, useRef, useState } from "react";
import * as bridge from "../bridge";
import { talkOf } from "./next";
import type { ChatItem } from "./chat-state";

const KEY = "pi-desktop.next";

/** Guesses the user's next words when a run ends, for who turned that on: it asks the model once more. */
export function useNext(props: { host: string; items: readonly ChatItem[]; running: boolean; quiet: boolean; model?: string }) {
  const [on, setOn] = useState(() => !!localStorage.getItem(KEY));
  const [guess, setGuess] = useState("");
  const now = useRef(props);
  now.current = props;
  const ran = useRef(false);
  const { running } = props;
  useEffect(() => {
    setGuess("");
    if (running) return void (ran.current = true);
    if (!ran.current) return; // opened, not ended just now
    ran.current = false;
    const { host, items, quiet, model } = now.current;
    const last = items.at(-1);
    if (!on || quiet || document.hidden || last?.kind !== "assistant" || last.errorMessage || last.stopReason === "aborted") return;
    let stale = false;
    // It is a help: what goes wrong with it is not worth a word.
    bridge.nextPrompt(host, talkOf(items), model).then(
      (text) => stale || setGuess(text),
      () => {},
    );
    return () => void (stale = true);
  }, [running, on]);
  const toggle = useCallback(() => {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "1");
    setOn(!on);
  }, [on]);
  return { on, toggle, guess, drop: () => setGuess("") };
}
