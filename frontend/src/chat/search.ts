/**
 * Finding words in the conversation as it is on the screen. The places are
 * painted with CSS highlights, so nothing that React drew is touched.
 * Ported from pi-desktop's chat-find.ts.
 */

export interface FindOptions {
  /** Capital and small letters are different */
  exact: boolean;
  /** Only as a word of its own */
  word: boolean;
}

const MOST = 5000;

/** Where the query is in a text: [start, end) */
export function findMatches(text: string, query: string, options: FindOptions): Array<[number, number]> {
  if (!query) return [];
  const body = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = options.word ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body;
  const found: Array<[number, number]> = [];
  for (const m of text.matchAll(new RegExp(pattern, options.exact ? "gu" : "giu"))) {
    found.push([m.index, m.index + m[0].length]);
    if (found.length === MOST) break;
  }
  return found;
}

/** What is read as one text, though bold and colored parts divide it */
const BLOCK = "p,li,pre,td,th,h1,h2,h3,h4,h5,h6,summary,blockquote,.user,.notice,.thinking div";
const SKIP = ".tools,button,small";

interface Piece {
  node: Text;
  start: number;
}

/** The places in root, in the order of the screen. */
export function findRanges(root: Element, query: string, options: FindOptions): Range[] {
  const blocks = new Map<Element, { text: string; pieces: Piece[] }>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement!;
    if (parent.closest(SKIP)) continue;
    const at = parent.closest(BLOCK) ?? root;
    const block = blocks.get(at) ?? { text: "", pieces: [] };
    blocks.set(at, block);
    block.pieces.push({ node, start: block.text.length });
    block.text += node.data;
  }
  const ranges: Range[] = [];
  for (const { text, pieces } of blocks.values()) {
    for (const [start, end] of findMatches(text, query, options)) {
      const first = pieces.findLast((p) => p.start <= start)!;
      const last = pieces.findLast((p) => p.start < end)!;
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      ranges.push(range);
    }
  }
  return ranges;
}

interface Painter {
  set(name: string, value: unknown): void;
  delete(name: string): void;
}
const painter = (CSS as unknown as { highlights?: Painter }).highlights;
const Paint = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;

/** Paints the places, and the one at hand more. Where it can't, going there still works. */
export function paint(ranges: Range[], at: number): void {
  painter?.delete("found");
  painter?.delete("found-here");
  if (!painter || !Paint || ranges.length === 0) return;
  painter.set("found", new Paint(...ranges));
  if (ranges[at]) painter.set("found-here", new Paint(ranges[at]));
}
