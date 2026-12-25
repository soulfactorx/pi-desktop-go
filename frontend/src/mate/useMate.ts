import { useCallback, useEffect, useMemo, useState } from "react";
import type { Overview } from "../../../agentkit/runner/src/view-types";
import * as bridge from "../bridge";
import { useAgent, type Call } from "../agent/useAgent";
import { message } from "../text";

export interface Mate {
  host: string;
  now: Overview;
  call: Call;
  /** Does something and reads how things are after it; answers whether it went well */
  run: (work: () => Promise<unknown>) => Promise<boolean>;
  problem: string;
  busy: boolean;
  /** Shows another page */
  go: (page: string) => void;
}

/** How Mate is on one machine, read again while the page is seen. */
export function useMate(host: string, on: boolean, go: (page: string) => void) {
  const [now, setNow] = useState<Overview>();
  const [away, setAway] = useState("");
  const { call, run: attempt, problem, busy } = useAgent(host, "mate");
  const read = useCallback(async () => {
    try {
      setNow(await bridge.mate<Overview>(host, "overview"));
      setAway("");
    } catch (e) {
      const why = message(e);
      setAway(/mate\.call/.test(why) ? "Mate를 쓰려면 앱을 업데이트하기 전부터 돌던 데몬을 다시 시작하세요" : why);
    }
  }, [host]);
  const working = !!now?.chat.busy || !!now?.runner.running?.length || !!now?.chat.pending;
  useEffect(() => {
    if (!on) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (!document.hidden) await read();
      if (!stopped) timer = setTimeout(loop, working ? 1500 : 4000);
    };
    void loop();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [on, read, working]);
  const run = useCallback(
    (work: () => Promise<unknown>) =>
      attempt(async () => {
        await work();
        await read();
      }),
    [attempt, read],
  );
  const mate = useMemo<Mate | undefined>(() => now && { host, now, call, run, problem, busy, go }, [host, now, call, run, problem, busy, go]);
  return { mate, away };
}
