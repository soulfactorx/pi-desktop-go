import { useContext, useEffect, useState } from "react";
import { OpenSettings } from "./AppSettings";
import * as bridge from "./bridge";
import { message } from "./text";

/** Whether the app starts by itself with this machine; undefined where that can't be chosen. */
function useAutoStart() {
  const [now, setNow] = useState<bridge.AutoStart>();
  useEffect(() => {
    if (!bridge.signIn.afar) bridge.autoStart().then(setNow, () => {});
  }, []);
  return [now?.supported ? now : undefined, setNow] as const;
}

/** Turns on that the app starts by itself, for what is to be done at a set time. */
export function AutoStart() {
  const [now, setNow] = useAutoStart();
  const [problem, setProblem] = useState("");
  if (!now) return null;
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
    <label className="provider check">
      <input type="checkbox" checked={now.on} onChange={(e) => void change(e.target.checked)} />
      <span>
        <b>기기를 켜면 앱도 켜기</b>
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

/** Where things are done at a set time: says that they need the app, and leads to the setting. */
export function NeedsAutoStart({ host }: { host: string }) {
  const [now] = useAutoStart();
  const open = useContext(OpenSettings);
  if (host !== "local" || !now || now.on) return null;
  return (
    <p className="hint">
      기기를 다시 켠 뒤에도 하게 하려면{" "}
      <button className="link" onClick={() => open("general")}>
        설정에서 “기기를 켜면 앱도 켜기”
      </button>
      를 켜세요.
    </p>
  );
}
