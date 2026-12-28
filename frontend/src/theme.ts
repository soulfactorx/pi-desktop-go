/** How the pages look, as chosen on this device. */

export type Mode = "system" | "light" | "dark";
type Scheme = "light" | "dark";

/** The colors that can be chosen; style.css has more, and what they are at first */
export const COLORS = {
  bg: "배경",
  side: "옆 목록",
  raised: "질문과 단추",
  line: "테두리",
  text: "글자",
  soft: "흐린 글자",
  accent: "강조",
  "on-accent": "강조 위의 글자",
} as const;
export type Color = keyof typeof COLORS;
type Colors = Partial<Record<Color, string>>;

export interface Preset {
  name: string;
  about: string;
  light: Colors;
  dark: Colors;
}

export const PRESETS: Record<string, Preset> = {
  default: { name: "기본", about: "차분하고 눈에 덜 띄는 색", light: {}, dark: {} },
  contrast: {
    name: "고대비",
    about: "글자와 구분선이 가장 또렷한 색",
    light: { bg: "#ffffff", side: "#ffffff", raised: "#ececec", line: "#3a3a3a", text: "#000000", soft: "#333333", accent: "#0033cc", "on-accent": "#ffffff" },
    dark: { bg: "#000000", side: "#0b0b0b", raised: "#1a1a1a", line: "#8a8a8a", text: "#ffffff", soft: "#c8c8c8", accent: "#ffd400", "on-accent": "#000000" },
  },
  soft: {
    name: "부드럽게",
    about: "따뜻한 종이 느낌의 낮은 대비",
    light: { bg: "#fbf7f0", side: "#f5efe4", raised: "#efe7da", line: "#ddd2c1", text: "#3b342c", soft: "#7c7064", accent: "#a8641f", "on-accent": "#ffffff" },
    dark: { bg: "#1f1c19", side: "#191714", raised: "#302b26", line: "#3e3832", text: "#e9e1d6", soft: "#a89c8d", accent: "#d9a35f", "on-accent": "#1f1c19" },
  },
  terminal: {
    name: "터미널",
    about: "초록 글자의 터미널 느낌",
    light: { bg: "#f8fbf8", side: "#eef4ef", raised: "#e3ece5", line: "#c4d6c8", text: "#11261a", soft: "#4f6b58", accent: "#11804a", "on-accent": "#ffffff" },
    dark: { bg: "#0c120e", side: "#050806", raised: "#17231b", line: "#24382a", text: "#d6f5dc", soft: "#7fa889", accent: "#39d98a", "on-accent": "#04140a" },
  },
};

export interface Theme {
  mode: Mode;
  preset: string;
  /** In pixels */
  size: number;
  code: number;
  spacing: "tight" | "normal" | "wide";
  /** Over the preset's */
  own: Record<Scheme, Colors>;
}

export const SIZES = { size: [11, 20], code: [10, 18] } as const;
export const DEFAULT: Theme = { mode: "system", preset: "default", size: 14, code: 13, spacing: "normal", own: { light: {}, dark: {} } };

const GAPS = { tight: "8px", normal: "14px", wide: "24px" };

/** A theme from what was kept, or what another person gave: only what is sound of it. */
export function read(text: string | null): Theme {
  let v: Partial<Theme> = {};
  try {
    v = (JSON.parse(text ?? "") ?? {}) as Partial<Theme>;
  } catch {
    // as it is at first
  }
  const between = (n: unknown, [low, high]: readonly [number, number], or: number) => (typeof n === "number" && n >= low && n <= high ? Math.round(n) : or);
  const colors = (of: unknown): Colors =>
    Object.fromEntries(Object.entries((of ?? {}) as object).filter(([k, c]) => Object.hasOwn(COLORS, k) && typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)));
  return {
    mode: v.mode === "light" || v.mode === "dark" ? v.mode : "system",
    preset: typeof v.preset === "string" && Object.hasOwn(PRESETS, v.preset) ? v.preset : "default",
    size: between(v.size, SIZES.size, DEFAULT.size),
    code: between(v.code, SIZES.code, DEFAULT.code),
    spacing: v.spacing === "tight" || v.spacing === "wide" ? v.spacing : "normal",
    own: { light: colors(v.own?.light), dark: colors(v.own?.dark) },
  };
}

const KEPT = "pi-desktop.theme";
const systemDark = () => matchMedia("(prefers-color-scheme: dark)");
export const kept = (): Theme => read(localStorage.getItem(KEPT));

export const schemeOf = (t: Theme): Scheme => (t.mode === "system" ? (systemDark().matches ? "dark" : "light") : t.mode);

export function put(t: Theme): void {
  localStorage.setItem(KEPT, JSON.stringify(t));
  show(t);
}

function show(t: Theme): void {
  const scheme = schemeOf(t);
  const { dataset, style } = document.documentElement;
  dataset.scheme = scheme;
  const colors = { ...PRESETS[t.preset]![scheme], ...t.own[scheme] };
  for (const name of Object.keys(COLORS) as Color[]) {
    if (colors[name]) style.setProperty(`--${name}`, colors[name]);
    else style.removeProperty(`--${name}`);
  }
  style.setProperty("--size", `${t.size}px`);
  style.setProperty("--code", `${t.code}px`);
  style.setProperty("--gap", GAPS[t.spacing]);
}

/** Shows what was chosen, and follows the system and the other windows. */
export function setUp(): void {
  show(kept());
  systemDark().addEventListener("change", () => show(kept()));
  addEventListener("storage", (e) => e.key === KEPT && show(kept()));
}
