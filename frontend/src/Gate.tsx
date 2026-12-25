import { useEffect, useState } from "react";
import { App } from "./App";
import { login, whoAmI } from "./bridge";
import { message } from "./text";

/** Shows the app, or on another device first asks for the password. */
export function Gate() {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const look = () =>
    whoAmI().then(
      (now) => {
        setSignedIn(now);
        setProblem("");
      },
      (e) => setProblem(message(e)),
    );
  useEffect(() => void look(), []);

  if (signedIn) return <App />;
  if (signedIn === undefined) {
    return problem ? (
      <div className="gate">
        <p className="problem">{problem}</p>
        <button onClick={() => void look()}>다시 연결</button>
      </div>
    ) : null;
  }
  const enter = async () => {
    setBusy(true);
    try {
      await login(password);
      await look();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="gate"
      onSubmit={(e) => {
        e.preventDefault();
        void enter();
      }}
    >
      <h1>Pi Desktop</h1>
      <label>
        비밀번호
        <input
          autoFocus
          type="password"
          autoComplete="current-password"
          autoCapitalize="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <button className="primary" disabled={busy || !password.trim()}>
        {busy ? "확인하는 중…" : "들어가기"}
      </button>
    </form>
  );
}
