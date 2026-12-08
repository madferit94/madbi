// Colour sets for charts (Settings → 차트 색). The colours themselves live in styles.css as --series-N.
export const PALETTES = [['default','기본'],['vivid','선명'],['calm','차분'],['safe','색각 안전'],['mono','단색 농도']];
export const validPalette = p => PALETTES.some(([key]) => key === p);
export const PALETTE_PREVIEW = {"default": ["var(--accent-line)", "var(--chart-ink)", "#5c9c85", "#c69a55", "#6f8fc4"], "vivid": ["#2563eb", "#e11d48", "#059669", "#d97706", "#7c3aed"], "calm": ["#4c6a92", "#a0655c", "#5d8a72", "#a8873f", "#77648f"], "safe": ["#0072b2", "#d55e00", "#009e73", "#cc79a7", "#b07a00"], "mono": ["#4b2a80", "#6b4aa3", "#8a6cc0", "#9a7fd0", "#3a3a44"]};
// A chart's own colours: {series or item name: '#rrggbb'}, at most 24.
export function validColors(colors) {
  if (!colors || typeof colors !== 'object' || Array.isArray(colors)) return null;
  const out = {};
  for (const [name, hex] of Object.entries(colors).slice(0, 24)) if (name.length <= 120 && typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) out[name] = hex.toLowerCase();
  return Object.keys(out).length ? out : null;
}
