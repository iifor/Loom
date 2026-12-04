type Swatch = { base: string; border: string; soft: string };

type Palette = {
  name: string;
  mode: 'light' | 'dark';
  primary: Swatch;
  hover: string;
  active: string;
  assistant: Swatch;
  success: Swatch;
  warning: Swatch;
  danger: Swatch;
  info: Swatch;
  text: string;
  muted: string;
  tertiary: string;
  disabled: string;
  border: string;
  borderStrong: string;
  surface: string;
  sidebar: string;
  sidebarHover: string;
  background: string;
  fill: string;
  mask: string;
  chartExtra: string;
};

function swatch(base: string, border: string, soft: string): Swatch {
  return { base, border, soft };
}

// Two neutral surfaces carry the whole interface; the accent is reserved for what can be acted on.
export const palettes = {
  paper: {
    name: '纸',
    mode: 'light',
    primary: swatch('#2d5bd7', '#bccbf2', '#eef2fc'),
    hover: '#4a73e0',
    active: '#2149b8',
    assistant: swatch('#7a3fd1', '#d6c4f2', '#f5f0fc'),
    success: swatch('#11845b', '#a9dcc6', '#ebf7f1'),
    warning: swatch('#9a6a00', '#e6d3a6', '#faf5e8'),
    danger: swatch('#d23c33', '#f2c0bc', '#fcefee'),
    info: swatch('#0e7490', '#addde8', '#ecf7fa'),
    text: '#17191e',
    muted: '#5d626d',
    tertiary: '#959aa4',
    disabled: '#c3c6cd',
    border: '#e8e9ed',
    borderStrong: '#d2d5dc',
    surface: '#ffffff',
    sidebar: '#f7f7f9',
    sidebarHover: '#ededf1',
    background: '#f4f5f7',
    fill: '#eff0f3',
    mask: 'rgba(17, 19, 24, 0.45)',
    chartExtra: '#0d9488',
  },
  graphite: {
    name: '石墨',
    mode: 'dark',
    primary: swatch('#93affa', '#4a5d8c', '#28334f'),
    hover: '#adc2fb',
    active: '#7f9ef0',
    assistant: swatch('#c3a8f5', '#5f5080', '#302842'),
    success: swatch('#74cba8', '#3d6e5b', '#213731'),
    warning: swatch('#e2bb70', '#836a3e', '#3f3524'),
    danger: swatch('#f09795', '#8a4f50', '#412a2e'),
    info: swatch('#7fc8d6', '#436c77', '#25383f'),
    text: '#e6e7ea',
    muted: '#a4a9b4',
    tertiary: '#7f8592',
    disabled: '#5e6370',
    border: '#2a2d34',
    borderStrong: '#41454f',
    surface: '#17181c',
    sidebar: '#121316',
    sidebarHover: '#1f2127',
    background: '#1d1f24',
    fill: '#25282f',
    mask: 'rgba(0, 0, 0, 0.64)',
    chartExtra: '#e0a8c2',
  },
} satisfies Record<string, Palette>;

export type PaletteId = keyof typeof palettes;
export const defaultPalette: PaletteId = 'paper';
const paletteKey = 'ifor-code.palette';

export function savedPalette(): PaletteId {
  try {
    const key = localStorage.getItem(paletteKey);
    if (key && Object.hasOwn(palettes, key)) return key as PaletteId;
  } catch { /* The preview may disable storage. */ }
  return defaultPalette;
}

export function savePalette(id: PaletteId) {
  try {
    if (id === defaultPalette) localStorage.removeItem(paletteKey);
    else localStorage.setItem(paletteKey, id);
  } catch { /* Keep the in-memory preference when storage is unavailable. */ }
}

export function applyDocumentPalette(id: PaletteId) {
  const { mode, surface } = palettes[id];
  document.documentElement.style.colorScheme = mode;
  document.documentElement.style.backgroundColor = surface;
}
