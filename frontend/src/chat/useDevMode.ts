import { useCallback, useEffect, useRef, useState } from "react";
import * as bridge from "../bridge";
import { extensionRoots } from "./dev";
import { folderName, message } from "../text";

const EVERY = 1500;

/** For who writes an extension: loads them again into the conversation when one was saved. */
export function useDevMode(props: {
  host: string;
  session: string;
  cwd: string;
  running: boolean;
  reload: () => Promise<void>;
  tell: (text: string, kind?: "info") => void;
}) {
  const { host, session, cwd } = props;
  const key = `pi-desktop.dev.${session}`;
  const [on, setOn] = useState(() => !!sessionStorage.getItem(key));
  const now = useRef(props);
  now.current = props;
  useEffect(() => {
    if (!on || !cwd) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let said = "";
    let changed: string[] = [];
    let roots: string[] | undefined;
    const id = `${session} ${Math.random()}`;
    const look = async () => {
      try {
        if (!roots) {
          const [status, list] = await Promise.all([bridge.piStatus(host), bridge.resources(host, cwd)]);
          roots = extensionRoots(list.items, cwd, status.data.agentDir);
        }
        const more = await bridge.lookAgain(host, id, roots);
        changed = [...new Set([...changed, ...more])];
        // Still being saved, or Pi is at work: later.
        if (changed.length > 0 && more.length === 0 && !now.current.running && !stopped) {
          const names = changed.map(folderName);
          changed = [];
          await now.current.reload();
          now.current.tell(`확장을 다시 읽었습니다: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` 외 ${names.length - 3}개` : ""}`, "info");
        }
      } catch (e) {
        // It is tried again and again, but said once.
        if (!stopped && said !== message(e)) now.current.tell((said = message(e)));
      }
      if (!stopped) timer = setTimeout(look, EVERY);
    };
    void look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [on, host, session, cwd]);
  const toggle = useCallback(() => {
    if (on) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, "1");
    setOn(!on);
    now.current.tell(on ? "확장 개발 모드를 껐습니다" : "확장 개발 모드를 켰습니다. 확장 파일을 저장하면 이 대화가 다시 읽습니다", "info");
  }, [on, key]);
  return { on, toggle };
}
