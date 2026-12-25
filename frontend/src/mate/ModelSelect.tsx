import { useEffect, useState } from "react";
import * as bridge from "../bridge";

/** A model that Pi can use there. "" leaves the choice to `otherwise`. */
export function ModelSelect(props: { host: string; label: string; otherwise: string; value: string; onChange: (model: string) => void }) {
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => void bridge.piModels(props.host).then((all) => setModels(all.map((m) => `${m.provider}/${m.id}`)), () => {}), [props.host]);
  const known = models.includes(props.value) || !props.value;
  return (
    <label>
      {props.label}
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        <option value="">{props.otherwise}</option>
        {!known && <option>{props.value}</option>}
        {models.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
    </label>
  );
}
