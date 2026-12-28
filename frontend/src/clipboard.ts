/** Copies a text. Tells whether it went: some web views let nobody at the clipboard but by an old way. */
export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement("textarea");
    field.value = text;
    field.style.cssText = "position:fixed;opacity:0";
    // In the box that is open: outside of it the focus may not be held.
    ([...document.querySelectorAll(".box")].at(-1) ?? document.body).append(field);
    field.select();
    const done = document.execCommand("copy");
    field.remove();
    return done;
  }
}
