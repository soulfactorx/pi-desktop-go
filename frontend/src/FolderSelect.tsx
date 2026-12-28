import { folderName } from "./text";

/** Whether something is for the user everywhere, or for one project's folder. */
export function FolderSelect(props: {
  label: string;
  /** What it is called when no folder is chosen */ none?: string;
  folders: string[];
  value: string;
  onChange: (folder: string) => void;
}) {
  return (
    <select aria-label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
      <option value="">{props.none ?? "모든 폴더에서"}</option>
      {props.folders.map((f) => (
        <option key={f} value={f}>
          {props.none ? `${folderName(f)} 폴더에서` : `${folderName(f)} 폴더에서만`}
        </option>
      ))}
    </select>
  );
}
