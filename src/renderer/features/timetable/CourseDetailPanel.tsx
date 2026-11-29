import { useEffect, useRef, type ReactNode } from "react";

export function CourseDetailPanel({ name, color, onClose, children }: {
  children?: ReactNode;
  name: string;
  color?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} closedby="any" onClose={onClose}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      <h2 id="course-detail-title">{name}</h2>
      <hr style={{ backgroundColor: color }} />
      {children}
    </dialog>
  );
}
