import { createRoot } from "react-dom/client";
import { Gate } from "./Gate";
import { note } from "./report";
import "./style.css";
import { setUp } from "./theme";

setUp();
addEventListener("error", (e) => note(`${e.message} (${e.filename.split("/").at(-1)}:${e.lineno}:${e.colno})`));
addEventListener("unhandledrejection", (e) => note(String(e.reason)));

createRoot(document.getElementById("root")!).render(<Gate />);
