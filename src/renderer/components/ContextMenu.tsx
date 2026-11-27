import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import "./context-menu.css";

export type ContextMenuEntry = { label: string; onSelect: () => void } | "separator";

export interface ContextMenuPosition {
  x: number;
  y: number;
}

/** Where a right click, or the keyboard's context menu key on a focused element, asks the menu to open. */
export function contextMenuPosition(event: MouseEvent<HTMLElement>): ContextMenuPosition {
  // The keyboard menu key reports no pointer position; open below the element instead.
  if (event.clientX === 0 && event.clientY === 0) {
    const { left, bottom } = event.currentTarget.getBoundingClientRect();
    return { x: left, y: bottom };
  }
  return { x: event.clientX, y: event.clientY };
}

interface Props {
  label: string;
  position: ContextMenuPosition;
  entries: ContextMenuEntry[];
  onClose: () => void;
}

/** A right-click menu: it takes focus, moves with the arrow keys and closes on Escape or anywhere outside it. */
export function ContextMenu({ label, position, entries, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(0, Math.min(position.x, window.innerWidth - width))}px`;
    element.style.top = `${Math.max(0, Math.min(position.y, window.innerHeight - height))}px`;
  }, [position]);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      close.current();
    };
    const dismissAlways = () => close.current();
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismissAlways);
    window.addEventListener("blur", dismissAlways);
    return () => {
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismissAlways);
      window.removeEventListener("blur", dismissAlways);
      if (menu.current?.contains(document.activeElement) || document.activeElement === document.body) {
        if (opener?.isConnected) opener.focus();
      }
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const current = items.indexOf(document.activeElement as HTMLElement);
    const move = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: items.length - 1 }[event.key];
    if (move !== undefined) {
      event.preventDefault();
      items[(move + items.length) % items.length]?.focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close.current();
    }
  }

  return createPortal(
    <div ref={menu} className="context-menu" role="menu" aria-label={label} tabIndex={-1}
      style={{ left: position.x, top: position.y }} onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}>
      {entries.map((entry, index) => entry === "separator"
        ? <div key={`separator-${index}`} className="context-menu-separator" role="separator" />
        : (
          <button key={entry.label} type="button" role="menuitem" tabIndex={-1} onClick={() => {
            close.current();
            entry.onSelect();
          }}>
            {entry.label}
          </button>
        ))}
    </div>,
    document.body,
  );
}
