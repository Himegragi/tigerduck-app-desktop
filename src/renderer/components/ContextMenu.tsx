import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import "./context-menu.css";

type MenuAction = { label: string; onSelect: () => void; checked?: boolean; mark?: ReactNode; disabled?: boolean };
export type ContextMenuEntry = MenuAction | { label: string; children: MenuAction[] } | "separator";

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
  container?: HTMLElement;
  position: ContextMenuPosition;
  entries: ContextMenuEntry[];
  onClose: () => void;
}

/** A right-click menu: it takes focus, moves with the arrow keys and closes on Escape or anywhere outside it. */
export function ContextMenu({ label, container, position, entries, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [subIndex, setSubIndex] = useState<number>();
  const subEntry = subIndex === undefined ? undefined : entries[subIndex];
  const submenu = subEntry && subEntry !== "separator" && "children" in subEntry ? subEntry : undefined;
  const activeEntries = submenu?.children ?? entries;
  const focusIndex = useRef(0);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    if (!opener.current && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(0, Math.min(position.x, window.innerWidth - width))}px`;
    element.style.top = `${Math.max(0, Math.min(position.y, window.innerHeight - height))}px`;
    element.querySelectorAll<HTMLButtonElement>("button")[focusIndex.current]?.focus();
    focusIndex.current = 0;
  }, [position, subIndex]);

  useEffect(() => {
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      close.current();
    };
    const dismissAlways = () => close.current();
    window.addEventListener("pointerdown", dismiss, true);
    // The keyboard's menu key scrolls the focused element into view before asking for the menu,
    // but that scroll's event only arrives with the next frame. Listen for scrolls after it.
    const listenForScroll = requestAnimationFrame(() => window.addEventListener("scroll", dismiss, true));
    window.addEventListener("resize", dismissAlways);
    window.addEventListener("blur", dismissAlways);
    return () => {
      cancelAnimationFrame(listenForScroll);
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismissAlways);
      window.removeEventListener("blur", dismissAlways);
      if (menu.current?.contains(document.activeElement) || document.activeElement === document.body) {
        if (opener.current?.isConnected) opener.current.focus();
      }
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const current = items.indexOf(document.activeElement as HTMLElement);
    const move = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: items.length - 1 }[event.key];
    if (move !== undefined) {
      event.preventDefault();
      items[(move + items.length) % items.length]?.focus();
    } else if (event.key === "ArrowRight" && items[current]?.hasAttribute("aria-haspopup")) {
      event.preventDefault();
      items[current].click();
    } else if (submenu && (event.key === "ArrowLeft" || event.key === "Escape")) {
      event.preventDefault();
      focusIndex.current = entries.slice(0, subIndex).filter(entry => entry !== "separator").length;
      setSubIndex(undefined);
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close.current();
    }
  }

  return createPortal(
    <div ref={menu} className="context-menu" role="menu" aria-label={submenu?.label ?? label} tabIndex={-1}
      style={{ left: position.x, top: position.y }} onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}>
      {activeEntries.map((entry, index) => entry === "separator"
        ? <div key={`separator-${index}`} className="context-menu-separator" role="separator" />
        : (
          <button key={index} type="button" role={"checked" in entry ? "menuitemradio" : "menuitem"}
            aria-checked={"checked" in entry ? entry.checked : undefined}
            aria-disabled={"disabled" in entry ? entry.disabled : undefined}
            aria-haspopup={"children" in entry ? "menu" : undefined} tabIndex={-1} onClick={() => {
            if ("children" in entry) { setSubIndex(index); return; }
            if (entry.disabled) return;
            close.current();
            entry.onSelect();
          }}>
            {entry.label}
            {"mark" in entry && entry.mark}
            {"children" in entry && <span aria-hidden="true"> ›</span>}
            {"checked" in entry && entry.checked && <span aria-hidden="true"> ✓</span>}
          </button>
        ))}
    </div>,
    container ?? document.body,
  );
}
