import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

/**
 * Hands the focus to `returnTo` when what holds it goes away, so that the panel's shortcuts keep
 * reaching it.
 */
export function FocusReturn({ returnTo, className, children }: {
  returnTo: RefObject<HTMLElement | null>;
  className: string;
  children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = container.current;
    return () => {
      if (element?.contains(document.activeElement)) returnTo.current?.focus({ preventScroll: true });
    };
  }, [returnTo]);
  return <div ref={container} className={className}>{children}</div>;
}
