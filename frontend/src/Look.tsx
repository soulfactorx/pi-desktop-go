import { useState } from "react";
import type { Space } from "./bridge";
import { copy } from "./clipboard";
import { Modal } from "./dialogs";
import { hiddenSpaces, hideSpaces, SPACES } from "./spaces";
import { COLORS, DEFAULT, kept, PRESETS, put, read, schemeOf, SIZES, type Color, type Theme } from "./theme";

/** How the app looks on this device. What is chosen shows at once. */
export function Look(props: { onSpaces: () => void; onClose: () => void }) {
  const [hidden, setHidden] = useState(hiddenSpaces);
  const show = (space: Space, on: boolean) => {
    const next = on ? hidden.filter((s) => s !== space) : [...hidden, space];
    setHidden(next);
    hideSpaces(next);
    props.onSpaces();
  };
  const [theme, setTheme] = useState(kept);
  const [said, setSaid] = useState("");
  const [pasting, setPasting] = useState(false);
  const change = (part: Partial<Theme>) => {
    const next = { ...theme, ...part };
    setTheme(next);
    put(next);
  };
  const scheme = schemeOf(theme);
  const own = theme.own[scheme];
  const shown = (name: Color) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  const choice = <K extends "mode" | "spacing">(key: K, label: string, options: Array<[Theme[K], string]>) => (
    <div className="choice">
      {label}
      <div className="spaces" role="radiogroup" aria-label={label}>
        {options.map(([value, name]) => (
          <button key={value} role="radio" aria-checked={theme[key] === value} onClick={() => change({ [key]: value } as Partial<Theme>)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
  const size = (key: "size" | "code", label: string) => (
    <label>
      {label} {theme[key]}px
      <input type="range" min={SIZES[key][0]} max={SIZES[key][1]} value={theme[key]} onChange={(e) => change({ [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <Modal label="화면 모양" className="look" onClose={props.onClose}>
      <h2>화면 모양</h2>
      <div className="page">
        <p className="hint">이 기기에만 기억합니다.</p>
        {choice("mode", "밝기", [
          ["system", "시스템 따라"],
          ["light", "밝게"],
          ["dark", "어둡게"],
        ])}
        <div className="presets" role="radiogroup" aria-label="색">
          {Object.entries(PRESETS).map(([id, p]) => (
            <button key={id} role="radio" aria-checked={theme.preset === id} onClick={() => change({ preset: id })}>
              <b>{p.name}</b>
              <small>{p.about}</small>
            </button>
          ))}
        </div>
        {size("size", "글자 크기")}
        {size("code", "코드와 터미널의 글자 크기")}
        {choice("spacing", "대화 사이", [
          ["tight", "좁게"],
          ["normal", "보통"],
          ["wide", "넓게"],
        ])}
        <div className="choice">
          목록에 보일 작업 공간
          {(["agent", "mate"] as Space[]).map((s) => (
            <label key={s} className="check">
              <input type="checkbox" checked={!hidden.includes(s)} onChange={(e) => show(s, e.target.checked)} />
              <span>{SPACES[s]}</span>
            </label>
          ))}
          <small className="hint">숨겨도 예약과 임무는 계속됩니다.</small>
        </div>
        <details>
          <summary>색을 하나씩 고르기 ({scheme === "dark" ? "어두울 때" : "밝을 때"})</summary>
          {(Object.keys(COLORS) as Color[]).map((name) => (
            <label key={name} className="color">
              <input type="color" value={shown(name)} onChange={(e) => change({ own: { ...theme.own, [scheme]: { ...own, [name]: e.target.value } } })} />
              {COLORS[name]}
            </label>
          ))}
          <div className="buttons">
            <button disabled={Object.keys(own).length === 0} onClick={() => change({ own: { ...theme.own, [scheme]: {} } })}>
              고른 색 지우기
            </button>
          </div>
        </details>
        <div className="buttons">
          <button
            onClick={() => void copy(JSON.stringify(theme)).then((ok) => setSaid(ok ? "복사했습니다. 다른 기기에서 “붙여 넣기”를 누르세요" : "복사하지 못했습니다"))}
          >
            이 모양 복사
          </button>
          <button onClick={() => setPasting(true)}>붙여 넣기</button>
          <button onClick={() => change(DEFAULT)}>처음으로</button>
        </div>
        {pasting && (
          <input
            autoFocus
            aria-label="복사한 모양"
            placeholder="여기에 붙여 넣으세요"
            value=""
            onChange={(e) => {
              if (!e.target.value.trim().startsWith("{")) return setSaid("복사한 모양이 아닙니다");
              change(read(e.target.value));
              setPasting(false);
              setSaid("적용했습니다");
            }}
          />
        )}
        {said && <p role="status">{said}</p>}
      </div>
      <div className="actions">
        <button className="primary" onClick={props.onClose}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
