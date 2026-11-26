import { useEffect, useState } from "react";

export function useBulletinReadState() {
  const [readIds, setReadIds] = useState<Set<number>>();
  const [readStateFailed, setReadStateFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getReadBulletinIds().then((ids) => {
      if (active) setReadIds((current) => current ?? new Set(ids));
    }, () => {
      if (active) setReadStateFailed(true);
    });
    return () => { active = false; };
  }, []);

  function setRead(ids: number[], isRead: boolean) {
    void window.tigerDuck.setBulletinsRead(ids, isRead).then((updated) => {
      setReadIds(new Set(updated));
      setReadStateFailed(false);
    }, () => setReadStateFailed(true));
  }

  return { readIds, readStateFailed, setRead };
}
