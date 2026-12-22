import { useEffect, useState } from "react";
import type { PetMenuSnapshot } from "../../shared/pet-menu.js";

export type ActiveWork = NonNullable<PetMenuSnapshot["work"]>;

export function formatWorkTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function WorkPopup({ work, onDismiss }: { work: ActiveWork; onDismiss(): void }) {
  const [now, setNow] = useState(Date.now);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const secondsLeft = Math.max(0, Math.ceil((work.endsAt - now) / 1_000));

  useEffect(() => {
    if (pending) return;
    let disposed = false;
    let reading = false;

    async function refresh() {
      if (reading) return;
      setNow(Date.now());
      reading = true;
      try {
        const snapshot = await window.desktopPet.getMenuSnapshot();
        if (!disposed && (snapshot.work === null || snapshot.work.endsAt !== work.endsAt)) {
          onDismiss();
        }
      } catch {
        if (!disposed) setError("Could not check work status.");
      } finally {
        reading = false;
      }
    }
    const timer = window.setInterval(() => void refresh(), 1_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [onDismiss, pending, work.endsAt]);

  async function cancel() {
    setPending(true);
    setError("");
    try {
      await window.desktopPet.executeMenuCommand({ type: "cancel" });
      onDismiss();
    } catch {
      setError("Could not cancel work.");
      setPending(false);
    }
  }

  return (
    <section className="work-popup" aria-label="Active work">
      <div className="work-popup-details">
        <strong>{work.name}</strong>
        <span role="timer">{formatWorkTime(secondsLeft)} left</span>
      </div>
      <button type="button" disabled={pending} onClick={() => void cancel()}>Cancel</button>
      {error && <output role="alert">{error}</output>}
    </section>
  );
}
