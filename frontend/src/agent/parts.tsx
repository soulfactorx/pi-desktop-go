import { useState } from "react";

export const Problem = ({ text }: { text: string }) =>
  text ? (
    <p className="problem" role="alert">
      {text}
    </p>
  ) : null;

/** A button that asks once more in its own place. */
export function Sure(props: { label: string; sure: string; disabled?: boolean; onSure: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button disabled={props.disabled} onClick={() => setAsking(true)}>
        {props.label}
      </button>
    );
  return (
    <>
      <button onClick={() => setAsking(false)}>두기</button>
      <button
        className="primary"
        disabled={props.disabled}
        onClick={() => {
          setAsking(false);
          props.onSure();
        }}
      >
        {props.sure}
      </button>
    </>
  );
}
