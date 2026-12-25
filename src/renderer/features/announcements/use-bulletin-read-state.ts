import { useEffect, useState } from "react";

export function useBulletinReadState() {
  const [readIds, setReadIds] = useState<Set<number>>();
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getReadBulletinIds().then((ids) => {
      if (active) setReadIds((current) => loadAttempt === 0 && current ? current : new Set(ids));
    }, () => {});
    return () => { active = false; };
  }, [loadAttempt]);

  function setRead(ids: number[], isRead: boolean) {
    void window.tigerDuck.setBulletinsRead(ids, isRead).then((updated) => {
      setReadIds(new Set(updated));
    }, () => {});
  }

  return { readIds, setRead, reload: () => setLoadAttempt((attempt) => attempt + 1) };
}
