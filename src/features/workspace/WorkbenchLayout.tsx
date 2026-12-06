import { memo, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

const sidebarWidthKey = 'ifor-workbench.sidebar-width';
const minSidebarWidth = 180;
const sidebarWidthLimit = 480;
const maxSidebarWidth = () => Math.min(sidebarWidthLimit, Math.floor(window.innerWidth / 2));

export function SidebarDivider() {
  const handle = useRef<HTMLDivElement>(null);
  const dragOffset = useRef(0);
  const [width, setWidth] = useState(0);

  // Resize the grid directly so dragging does not rerender the task tree and open editors.
  function applyWidth(value: number | null) {
    const shell = handle.current?.closest<HTMLElement>('.desktop');
    if (value === null) shell?.style.removeProperty('--sidebar-user-width');
    else shell?.style.setProperty('--sidebar-user-width', value + 'px');
  }
  function saveWidth(value: number | null) {
    applyWidth(value);
    try {
      if (value === null) localStorage.removeItem(sidebarWidthKey);
      else localStorage.setItem(sidebarWidthKey, String(value));
    } catch { /* The current window still keeps the chosen width. */ }
  }
  useLayoutEffect(() => {
    try {
      const saved = Number(localStorage.getItem(sidebarWidthKey));
      if (Number.isFinite(saved) && saved >= minSidebarWidth && saved <= sidebarWidthLimit) applyWidth(saved);
    } catch { /* Use the responsive default when storage is unavailable. */ }
    const sidebar = handle.current!.parentElement!;
    const measure = () => setWidth(Math.round(sidebar.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(sidebar);
    return () => observer.disconnect();
  }, []);
  const clamp = (value: number) => Math.min(maxSidebarWidth(), Math.max(minSidebarWidth, Math.round(value)));
  return <div ref={handle} className="sidebar-divider" role="separator" tabIndex={0} aria-label="调整侧栏宽度"
    aria-controls="workbench-sidebar" aria-orientation="vertical" aria-valuemin={minSidebarWidth}
    aria-valuemax={maxSidebarWidth()} aria-valuenow={width} aria-valuetext={width + ' 像素'}
    title="拖动调整侧栏宽度，双击恢复默认"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      const rect = event.currentTarget.parentElement!.getBoundingClientRect();
      dragOffset.current = event.clientX - rect.width;
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) applyWidth(clamp(event.clientX - dragOffset.current));
    }}
    onPointerUp={event => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      saveWidth(clamp(event.clientX - dragOffset.current));
      event.currentTarget.releasePointerCapture(event.pointerId);
    }}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      saveWidth(clamp(event.currentTarget.parentElement!.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? -8 : 8)));
    }}
    onDoubleClick={() => saveWidth(null)}/>;
}

export const DocumentArea = memo(function DocumentArea({ split, children }: { split?: 'columns' | 'rows'; children: ReactNode }) {
  const [ratio, setRatio] = useState(50);
  const surface = useRef<HTMLElement>(null);
  const bounds = useRef<DOMRect | null>(null);
  const draftRatio = useRef(50);
  const clamp = (value: number) => Math.min(80, Math.max(20, Math.round(value)));
  const applyPreview = (next: number) => {
    draftRatio.current = next;
    surface.current?.style.setProperty('--pane-a', next + 'fr');
    surface.current?.style.setProperty('--pane-b', (100 - next) + 'fr');
  };
  return <main ref={surface} className="document-area" aria-label="工作画布" data-split={split}
    style={{ '--pane-a': ratio + 'fr', '--pane-b': (100 - ratio) + 'fr' } as CSSProperties}>
    {split && <div className="pane-divider" role="separator" tabIndex={0} aria-label="调整窗格尺寸"
      aria-valuenow={ratio} aria-valuemin={20} aria-valuemax={80} aria-orientation={split === 'columns' ? 'vertical' : 'horizontal'}
      onPointerDown={event => {
        event.preventDefault();
        bounds.current = surface.current!.getBoundingClientRect();
        draftRatio.current = ratio;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const rect = bounds.current;
        if (!rect || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const position = split === 'columns' ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height;
        const next = clamp(position * 100);
        applyPreview(next);
        event.currentTarget.setAttribute('aria-valuenow', String(next));
      }}
      onPointerUp={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        setRatio(draftRatio.current);
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onLostPointerCapture={() => {
        bounds.current = null;
        setRatio(draftRatio.current);
      }}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        setRatio(value => clamp(value + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -5 : 5)));
      }}
      onDoubleClick={() => setRatio(50)} />}
    {children}
  </main>;
});
