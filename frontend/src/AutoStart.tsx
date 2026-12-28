import { useEffect, useState } from "react";
import * as bridge from "./bridge";
import { message } from "./text";

/** Turns on that the app starts by itself, for what is to be done at a set time. Shown only for this machine. */
export function AutoStart({ host }: { host: string }) {
  const [now, setNow] = useState<bridge.AutoStart>();
  const [problem, setProblem] = useState("");
  const mine = host === "local" && !bridge.signIn.afar;
  useEffect(() => {
    if (mine) bridge.autoStart().then(setNow, () => {});
  }, [mine]);
  if (!mine || !now?.supported) return null;
  const change = async (on: boolean) => {
    setProblem("");
    try {
      await bridge.setAutoStart(on);
      setNow({ ...now, on });
    } catch (e) {
      setProblem(message(e));
    }
  };
  return (
    <label className="check">
      <input type="checkbox" checked={now.on} onChange={(e) => void change(e.target.checked)} />
      <span>
        기기를 켜면 앱도 켜기
        <small>창 없이 켜져서, 정해 둔 일을 하고 알립니다. {now.note}</small>
        {problem && (
          <small className="problem" role="alert">
            {problem}
          </small>
        )}
      </span>
    </label>
  );
}
