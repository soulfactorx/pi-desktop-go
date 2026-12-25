import { useState } from "react";
import { UNLOCK_PHRASE, type EmergencyLock } from "../../../agentkit/runner/src/power-types";
import { at } from "./labels";
import type { Mate } from "./useMate";

const BY: Record<EmergencyLock["by"], string> = { app: "앱", telegram: "휴대폰(텔레그램)", tray: "트레이", chat: "대화" };

/** In place of every page after an emergency stop, until the user takes it back. */
export function Locked({ mate, lock }: { mate: Mate; lock: EmergencyLock }) {
  const [phrase, setPhrase] = useState("");
  return (
    <div className="page" role="alertdialog" aria-label="Mate 잠김">
      <h2>비상 정지로 잠겨 있습니다</h2>
      <p>
        {lock.at ? `${at(lock.at)}에 ` : ""}
        {BY[lock.by]}에서 멈췄습니다. 하던 임무와 대화를 끝냈고, 기다리던 일은 버렸습니다. 명령 실행, 개발 명령과 휴대폰의 고치기는 꺼졌고, 풀어도 꺼진 채입니다.
      </p>
      <p className="hint">휴대폰을 잃어버렸거나 모르는 실행이 있었다면, 풀기 전에 텔레그램 계정부터 확인하세요. 텔레그램으로는 풀 수 없습니다.</p>
      <form
        className="pair"
        onSubmit={(e) => {
          e.preventDefault();
          void mate.run(() => mate.call("emergencyUnlock", phrase));
        }}
      >
        <input aria-label="확인 글" placeholder={`“${UNLOCK_PHRASE}”를 그대로 적으세요`} value={phrase} onChange={(e) => setPhrase(e.target.value)} />
        <button className="primary" disabled={mate.busy || phrase.trim() !== UNLOCK_PHRASE}>
          잠금 풀기
        </button>
      </form>
    </div>
  );
}
