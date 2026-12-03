import { forwardRef, memo, useCallback, useImperativeHandle, useLayoutEffect, useState } from 'react';
import { useVirtualWindow } from '../hooks/useVirtualWindow.js';

// The scroll state belongs here: retained cells keep both their DOM and their
// render props while the window moves, instead of rerendering the host screen.
const Cell = memo(function Cell({ item, index, renderItem }) {
  return renderItem(item, index);
});

export const WindowedCollection = forwardRef(function WindowedCollection({
  items = [], columns = 1, rowHeight: fixedHeight, gap = 0,
  overscan = 600, minItems = 200, renderItem, pinnedIndex, viewportRef,
  style, ...props
}, ref) {
  const [width, setWidth] = useState(() => typeof window === 'undefined' ? 1024 : window.innerWidth);
  const [dragIndex, setDragIndex] = useState(null);
  const rowHeight = fixedHeight ?? Math.max(1, (width - gap * (columns - 1)) / columns) + gap;
  const enabled = items.length > minItems;
  const windowed = useVirtualWindow({ count: items.length, columns, rowHeight, enabled, overscan });
  const windowRef = windowed.ref;
  const setNode = useCallback(node => {
    windowRef.current = node;
    if (typeof viewportRef === 'function') viewportRef(node);
    else if (viewportRef) viewportRef.current = node;
  }, [windowRef, viewportRef]);
  useLayoutEffect(() => {
    if (fixedHeight || !enabled || !windowRef.current) return undefined;
    const node = windowRef.current;
    setWidth(node.clientWidth);
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, [fixedHeight, enabled, windowRef]);
  useImperativeHandle(ref, () => ({
    scrollTo: windowed.scrollTo,
    element: windowRef.current,
    hitTest(area) {
      const cellWidth = (windowRef.current.clientWidth - gap * (columns - 1)) / columns;
      const height = fixedHeight ?? cellWidth + gap;
      const first = Math.max(0, Math.floor(area.top / height));
      const last = Math.min(Math.ceil(items.length / columns), Math.ceil((area.top + area.height) / height));
      const hits = [];
      for (let row = first; row < last; row++) for (let col = 0; col < columns; col++) {
        const item = items[row * columns + col], left = col * (cellWidth + gap);
        if (item && left < area.left + area.width && left + cellWidth > area.left && row * height < area.top + area.height && (row + 1) * height - gap > area.top) hits.push(item.id);
      }
      return hits;
    },
  }));
  const indices = Array.from({ length: windowed.end - windowed.start }, (_, i) => i + windowed.start);
  const pinned = pinnedIndex ?? dragIndex;
  if (enabled && pinned != null && items[pinned] && !indices.includes(pinned)) indices.push(pinned);
  return <div {...props} ref={setNode}
    onDragStartCapture={event => { props.onDragStartCapture?.(event); const index = event.target.closest('[data-window-index]')?.dataset.windowIndex; if (index != null) setDragIndex(Number(index)); }}
    onDragEnd={event => { setDragIndex(null); props.onDragEnd?.(event); }}
    style={enabled ? { ...style, position: 'relative', height: Math.max(0, windowed.height - gap) } : { ...style, display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap }}>
    {indices.map(index => <div key={items[index].id} data-window-index={index} style={enabled ? {
      position: 'absolute', top: Math.floor(index / columns) * rowHeight,
      contain: 'layout paint style',
      overflowClipMargin: '4px',
      left: `${(index % columns) * 100 / columns}%`,
      marginLeft: gap * (index % columns) / columns,
      width: `calc((100% - ${gap * (columns - 1)}px) / ${columns})`,
    } : undefined}>
      <Cell item={items[index]} index={index} renderItem={renderItem} />
    </div>)}
  </div>;
});
