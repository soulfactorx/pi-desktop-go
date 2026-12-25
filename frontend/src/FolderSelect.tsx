import { folderName } from "./text";

/** Whether something is for the user everywhere, or for one project's folder. */
export function FolderSelect(props: { label: string; folders: string[]; value: string; onChange: (folder: string) => void }) {
  return (
    <select aria-label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
      <option value="">모든 폴더에서</option>
      {props.folders.map((f) => (
        <option key={f} value={f}>
          {folderName(f)} 폴더에서만
        </option>
      ))}
    </select>
  );
}
