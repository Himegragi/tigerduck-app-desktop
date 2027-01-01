import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import "./bulletin-pane-divider.css";

// The Mac app's HSplitView limits: list pane min 260 / ideal 300 / max 340, detail pane min 420.
// Like the Mac app, the position is not saved between visits.
const listMinWidth = 260;
const listIdealWidth = 300;
const listMaxWidth = 340;
const detailMinWidth = 420;
const dividerWidth = 1;

interface Drag {
  pointerId: number;
  startX: number;
  startWidth: number;
}

export function useBulletinPaneWidth() {
  const [listWidth, setListWidth] = useState(listIdealWidth);
  // The CSS clamp also keeps the limits when the window narrows after a drag.
  const style: CSSProperties = {
    gridTemplateColumns: `clamp(${listMinWidth}px, min(${listWidth}px, 100% - ${dividerWidth + detailMinWidth}px), ` +
      `${listMaxWidth}px) ${dividerWidth}px minmax(0, 1fr)`,
  };
  return { style, listWidth, setListWidth };
}

export function BulletinPaneDivider({ listWidth, onChange }: {
  listWidth: number;
  onChange: (width: number) => void;
}) {
  const drag = useRef<Drag>(undefined);

  function clampToContainer(element: HTMLElement, width: number) {
    const available = (element.parentElement?.clientWidth ?? Infinity) - dividerWidth - detailMinWidth;
    return Math.max(listMinWidth, Math.min(width, listMaxWidth, available));
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: clampToContainer(event.currentTarget, listWidth),
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    onChange(clampToContainer(event.currentTarget, current.startWidth + event.clientX - current.startX));
  }

  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = undefined;
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      className="bulletin-pane-divider"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    />
  );
}
