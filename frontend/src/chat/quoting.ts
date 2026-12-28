const MOST = 4000;

/** Puts a chosen text under what is being written, as a quotation to ask about. */
export function withQuote(draft: string, chosen: string): string {
  let text = chosen.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").trim();
  if (!text) return draft;
  if (text.length > MOST) text = `${text.slice(0, MOST)}…`;
  const quote = text
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
  const before = draft.trimEnd();
  return `${before ? `${before}\n\n` : ""}${quote}\n\n`;
}
