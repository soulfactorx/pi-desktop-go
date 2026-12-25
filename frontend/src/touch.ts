/** A touch keyboard: it has no Shift+Enter, and opens over what is being read. */
export const touch = matchMedia("(pointer: coarse)").matches;

/**
 * Opens the touch keyboard for a field that comes only in a moment. Browsers
 * open it only while a tap is handled; moving on to another field keeps it.
 */
export function holdKeyboard(): void {
  if (!touch) return;
  const field = document.createElement("textarea");
  field.setAttribute("aria-hidden", "true");
  field.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px";
  document.body.append(field);
  field.focus();
  const drop = () => field.remove();
  field.addEventListener("blur", () => setTimeout(drop), { once: true });
  setTimeout(drop, 5000);
}
