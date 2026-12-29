import { useCallback, useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { HostEntry } from "./bridge";
import { missingPackages, placeThere, serverDifferences, serverFor, settingDifferences, withServerOf } from "./differences";
import { inFolder, isObject, type Json } from "./json";
import { changeJson, readJson } from "./json-file";
import { KINDS } from "./Resources";
import { toText } from "./settings-form";
import { message } from "./text";

/** Something the sending machine has and the other hasn't, or has otherwise */
interface Item {
  id: string;
  group: string;
  name: string;
  isNew: boolean;
  note?: string;
  copy: () => Promise<unknown>;
}

async function side(host: string) {
  const status = await bridge.piStatus(host);
  const dir = status.data.agentDir;
  const [settings, models, list] = await Promise.all([readJson(host, inFolder(dir, "settings.json")), readJson(host, inFolder(dir, "models.json")), bridge.resources(host, "")]);
  return { host, dir, settings: settings.data, models: models.data, items: list.items };
}

async function compare(from: string, to: string): Promise<Item[]> {
  const [mine, theirs] = await Promise.all([side(from), side(to)]);
  const settings = inFolder(theirs.dir, "settings.json");
  const models = inFolder(theirs.dir, "models.json");
  const items: Item[] = [
    ...settingDifferences(mine.settings, theirs.settings).map(({ key, mine, theirs }) => ({
      id: `setting ${key}`,
      group: "설정",
      name: key,
      isNew: theirs === undefined,
      note: `${toText(theirs) || "정하지 않음"} → ${toText(mine)}`,
      copy: () => changeJson(to, settings, (now) => ({ ...now, [key]: mine })),
    })),
    ...serverDifferences(mine.models, theirs.models).map(({ key, mine, theirs }) => ({
      id: `server ${key}`,
      group: "내 모델",
      name: key,
      isNew: theirs === undefined,
      note: serverFor(mine as Json, isObject(theirs) ? theirs : undefined).left ? "키는 옮기지 않습니다. 저쪽에서 넣으세요" : undefined,
      copy: () => changeJson(to, models, (now) => withServerOf(now, key, mine as Json)),
    })),
    ...missingPackages(mine.settings, theirs.settings).map((source) => ({
      id: `package ${source}`,
      group: "패키지",
      name: source,
      isNew: true,
      note: "다음 대화를 열 때 Pi가 설치합니다",
      copy: () => changeJson(to, settings, (now) => ({ ...now, packages: [...(Array.isArray(now.packages) ? now.packages : []), source] })),
    })),
  ];

  const guide = [inFolder(mine.dir, "AGENTS.md"), inFolder(theirs.dir, "AGENTS.md")] as const;
  const [text, other] = await Promise.all([bridge.readText(from, guide[0]), bridge.readText(to, guide[1])]);
  if (text.exists && text.text !== other.text)
    items.push({
      id: "guide",
      group: "지침",
      name: "AGENTS.md",
      isNew: !other.exists,
      copy: () => bridge.writeText(to, { path: other.path, mark: other.mark, text: text.text }),
    });

  for (const r of mine.items) {
    const place = placeThere(r, mine.dir, theirs.dir);
    if (!place) continue;
    const [a, b] = await Promise.all([bridge.readBundle(from, r.root, true), bridge.readBundle(to, place, true)]);
    if (a.exists && a.mark !== b.mark)
      items.push({
        id: `${r.kind} ${r.root}`,
        group: KINDS[r.kind].title,
        name: r.name,
        isNew: !b.exists,
        copy: async () => {
          const whole = await bridge.readBundle(from, r.root, false);
          await bridge.writeBundle(to, { root: place, exists: b.exists, mark: b.mark, files: whole.files });
          await bridge.copied({ host: to, root: place, from, fromRoot: r.root, mark: whole.mark });
        },
      });
  }
  return items;
}

/** Copies what Pi has on one machine to another, piece by piece. */
export function Compare(props: { host: string; hosts: HostEntry[] }) {
  const others = props.hosts.filter((h) => h.id !== props.host);
  const [other, setOther] = useState(others[0]?.id ?? "");
  const [bring, setBring] = useState(false);
  const [items, setItems] = useState<Item[]>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const name = (id: string) => props.hosts.find((h) => h.id === id)?.name ?? id;
  const [from, to] = bring ? [other, props.host] : [props.host, other];

  const load = useCallback(async () => {
    if (!from || !to) return;
    setItems(undefined);
    setChosen(new Set());
    try {
      setItems(await compare(from, to));
    } catch (e) {
      setProblem(message(e));
    }
  }, [from, to]);
  useEffect(() => {
    setProblem("");
    setDone("");
    void load();
  }, [load]);

  const copy = async () => {
    setBusy(true);
    setProblem("");
    setDone("");
    const failed: string[] = [];
    const picked = items!.filter((i) => chosen.has(i.id));
    for (const item of picked) {
      try {
        await item.copy();
      } catch (e) {
        failed.push(`${item.name}: ${message(e)}`);
      }
    }
    if (picked.length > failed.length) setDone(`${name(to)}에 ${picked.length - failed.length}가지를 복사했습니다. 새로 여는 대화부터 쓰입니다.`);
    setProblem(failed.join("\n"));
    await load();
    setBusy(false);
  };

  if (others.length === 0) return <p className="hint">다른 컴퓨터를 더하면 설정과 스킬을 서로 복사할 수 있습니다. 목록 맨 위의 컴퓨터 단추에서 더하세요.</p>;
  const groups = [...new Set(items?.map((i) => i.group))];
  return (
    <div className="page">
      <div className="pair">
        <select aria-label="다른 컴퓨터" value={other} disabled={busy} onChange={(e) => setOther(e.target.value)}>
          {others.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </select>
        <select aria-label="방향" value={String(bring)} disabled={busy} onChange={(e) => setBring(e.target.value === "true")}>
          <option value="false">그쪽으로 보내기</option>
          <option value="true">여기로 가져오기</option>
        </select>
      </div>
      <p className="hint">
        {name(from)}에는 있고 {name(to)}에는 없거나 다른 것입니다. 로그인과 API 키는 옮기지 않습니다. 바뀌는 것은 {name(to)}에 전의 것이 남습니다.
      </p>
      {problem && (
        <p className="problem said" role="alert">
          {problem}
        </p>
      )}
      {done && (
        <p className="good" role="status">
          {done}
        </p>
      )}
      {!items && !problem && <p className="hint">비교하는 중…</p>}
      {items?.length === 0 && <p>모두 같습니다.</p>}
      {groups.map((group) => (
        <section key={group} aria-label={group}>
          <h3>{group}</h3>
          {items!
            .filter((i) => i.group === group)
            .map((i) => (
              <label key={i.id} className="check provider">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={chosen.has(i.id)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(i.id);
                    else next.delete(i.id);
                    setChosen(next);
                  }}
                />
                <span>
                  <b>{i.name}</b> <span className="hint">{i.isNew ? "없음" : "다름"}</span>
                  {i.note && <small>{i.note}</small>}
                </span>
              </label>
            ))}
        </section>
      ))}
      {items && items.length > 0 && (
        <div className="actions">
          <button disabled={busy} onClick={() => setChosen(chosen.size === items.length ? new Set() : new Set(items.map((i) => i.id)))}>
            {chosen.size === items.length ? "모두 풀기" : "모두 고르기"}
          </button>
          <button className="primary" disabled={busy || chosen.size === 0} onClick={() => void copy()}>
            {busy ? "복사하는 중…" : `${chosen.size}가지 복사`}
          </button>
        </div>
      )}
    </div>
  );
}
