import { createContext, useContext, useState, type ReactNode } from "react";

type Status = "pending" | "offline" | "failed";

const Removals = createContext<{
  statuses: ReadonlyMap<string, Status>;
  setStatus: (pairingId: string, status?: Status) => void;
} | null>(null);

// The timetable unmounts on navigation. Keep requests for this sign-in and show
// any failure only on the affected pairing, even if the student returns later.
export function PenPalRemovals({ children }: { children: ReactNode }) {
  const [statuses, setStatuses] = useState(new Map<string, Status>());
  function setStatus(pairingId: string, status?: Status) {
    setStatuses(current => {
      const next = new Map(current);
      if (status) next.set(pairingId, status);
      else next.delete(pairingId);
      return next;
    });
  }
  return <Removals value={{ statuses, setStatus }}>{children}</Removals>;
}

export function usePenPalRemoval(pairingId: string | undefined) {
  const removals = useContext(Removals);
  if (!removals) throw new Error("Missing pen pal removals provider");
  if (!pairingId) return;
  const { statuses, setStatus } = removals;
  const status = statuses.get(pairingId);
  const pending = [...statuses.values()].includes("pending");
  return {
    status,
    pending,
    dismiss: () => setStatus(pairingId),
    async end(send: () => Promise<void | "offline">) {
      if (pending || status) return;
      setStatus(pairingId, "pending");
      try {
        const result = await send();
        setStatus(pairingId, result === "offline" ? "offline" : undefined);
      } catch {
        setStatus(pairingId, "failed");
      }
    },
  };
}
