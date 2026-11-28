// LUMEN math helpers shared by director, chapters, layers and systems. No imports (safe from import cycles).
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const seg = (x, a, b) => clamp01((x - a) / (b - a));
export const smooth = (x) => x * x * (3 - 2 * x);
export const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
export const mix = (a, b, t) => a + (b - a) * t;
// 0 -> 1 -> 0 envelope over s in [0,1] with soft edges of width a
export const bump = (s, a = 0.07) => smooth(seg(s, 0, a)) * (1 - smooth(seg(s, 1 - a, 1)));
