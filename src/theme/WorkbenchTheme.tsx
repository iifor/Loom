import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { flushSync } from 'react-dom';
import zhCN from 'antd/locale/zh_CN';
import { desktopTokens } from './desktop-tokens';
import { applyDocumentPalette, defaultPalette, palettes, savePalette, savedPalette, type PaletteId } from './palettes';

export const paletteIds = Object.keys(palettes) as PaletteId[];
const ThemeContext = createContext<{ id: PaletteId; select: (id: PaletteId) => void }>({
  id: defaultPalette, select: () => {},
});
export const useWorkbenchTheme = () => useContext(ThemeContext);

export function WorkbenchTheme({ children }: { children: ReactNode }) {
  const [id, setId] = useState(savedPalette);
  const { style, theme } = useMemo(() => {
    const tokens = desktopTokens(id);
    const algorithm = palettes[id].mode === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm;
    return { style: tokens.style, theme: { ...tokens.theme, algorithm } };
  }, [id]);
  useLayoutEffect(() => {
    applyDocumentPalette(id);
    for (const [key, value] of Object.entries(style)) document.documentElement.style.setProperty(key, String(value));
  }, [id, style]);
  useEffect(() => {
    const restore = () => setId(savedPalette());
    window.addEventListener('storage', restore);
    return () => window.removeEventListener('storage', restore);
  }, []);
  function select(next: PaletteId) {
    savePalette(next);
    if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.startViewTransition(() => flushSync(() => setId(next)));
    } else {
      setId(next);
    }
  }
  return <ThemeContext.Provider value={{ id, select }}>
    <ConfigProvider locale={zhCN} theme={theme} button={{ autoInsertSpace: false }}>
      <div className="workbench">{children}</div>
    </ConfigProvider>
  </ThemeContext.Provider>;
}
