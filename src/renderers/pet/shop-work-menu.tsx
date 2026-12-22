import { useEffect, useState } from "react";
import {
  SHOP_ITEMS,
  WORK_OPTIONS,
  type PetMenuCommand,
  type PetMenuSnapshot,
} from "../../shared/pet-menu.js";

type Section = "shop" | "work";

const CATEGORIES = ["All", ...new Set(SHOP_ITEMS.map(item => item.category))];
const coins = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

function duration(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function ShopWorkMenu() {
  const [section, setSection] = useState<Section | null>(null);
  const [snapshot, setSnapshot] = useState<PetMenuSnapshot | null>(null);
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (section === null || pending) return;
    let disposed = false;
    let reading = false;
    async function refresh() {
      if (reading) return;
      reading = true;
      try {
        const next = await window.desktopPet.getMenuSnapshot();
        if (!disposed) {
          setSnapshot(next);
          setNow(Date.now());
        }
      } catch {
        if (!disposed) setError("Could not load the pet menu.");
      } finally {
        reading = false;
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [section, pending]);

  async function execute(command: PetMenuCommand) {
    setPending(true);
    setError("");
    try {
      setSnapshot(await window.desktopPet.executeMenuCommand(command));
      setNow(Date.now());
    } catch (reason) {
      setError(reason instanceof Error
        ? reason.message.replace(/^Error invoking remote method '[^']+': Error: /, "")
        : "Could not complete the action.");
    } finally {
      setPending(false);
    }
  }

  function runMenuAction(action: () => Promise<void>, message: string) {
    setError("");
    void action().catch(() => setError(message));
  }

  const items = SHOP_ITEMS.filter(item =>
    (category === "All" || item.category === category) &&
    item.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <>
      <div className="control-row" role="group" aria-label="Pet menu">
        {(["shop", "work"] as const).map(name => (
          <button
            key={name}
            type="button"
            aria-controls="pet-menu-section"
            aria-expanded={section === name}
            onClick={() => {
              setError("");
              setSection(section === name ? null : name);
            }}
          >
            {name === "shop" ? "Shop" : "Work"}
          </button>
        ))}
        <button type="button" onClick={() => runMenuAction(() => window.desktopPet.openSettings(), "Settings could not be opened.")}>
          Settings
        </button>
        <button type="button" onClick={() => runMenuAction(() => window.desktopPet.openIntegrations(), "Google integrations could not be opened.")}>
          Google integrations
        </button>
        <button type="button" onClick={() => runMenuAction(() => window.desktopPet.quitApplication(), "Desktop Pet could not quit.")}>
          Quit
        </button>
      </div>
      {error && <output className="pet-menu-error" role="alert">{error}</output>}
      <section id="pet-menu-section" className="pet-menu-section"
        aria-label={section === "shop" ? "Pet shop" : "Pet work"} hidden={section === null}>
        {section !== null && <output role="status">{snapshot?.message}</output>}
        {section !== null && snapshot === null && !error && <p>Loading…</p>}
        {section !== null && snapshot !== null && (
          <>
            <div className="pet-menu-summary">
              <strong>{coins.format(snapshot.coins)} coins</strong>
              {section === "work" && <span>Level {snapshot.level} · {snapshot.xp}/{snapshot.xpToNextLevel} XP</span>}
            </div>
            {section === "shop" ? (
              <>
                <div className="pet-shop-filters">
                  <input aria-label="Search shop items" placeholder="Find an item" type="search"
                    value={search} onChange={event => setSearch(event.target.value)} />
                  <select aria-label="Category" value={category} onChange={event => setCategory(event.target.value)}>
                    {CATEGORIES.map(name => <option key={name}>{name}</option>)}
                  </select>
                </div>
                {items.length === 0 && <p>No matching items.</p>}
                <ul>
                  {items.map(item => (
                    <li key={item.id}>
                      <span><strong>{item.name}</strong><small>{item.category} · {item.price} coins</small></span>
                      <button type="button" aria-label={`Buy ${item.name}`}
                        disabled={pending || snapshot.coins < item.price}
                        onClick={() => void execute({ type: "buy", id: item.id })}>Buy</button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <ul>
                {snapshot.work && (
                  <li>
                    <span><strong>{snapshot.work.name}</strong><small>
                      Time left {duration(Math.max(0, Math.ceil((snapshot.work.endsAt - now) / 1_000)))}
                    </small></span>
                    <button type="button" disabled={pending} onClick={() => void execute({ type: "cancel" })}>Cancel</button>
                  </li>
                )}
                {WORK_OPTIONS.map(work => (
                  <li key={work.id}>
                    <span><strong>{work.name}</strong><small>
                      Level {work.level} · {duration(work.durationSeconds)} · {work.coins} coins · {work.xp} XP
                    </small></span>
                    <button type="button" aria-label={`Start ${work.name}`}
                      disabled={pending || snapshot.busy || snapshot.level < work.level}
                      onClick={() => void execute({ type: "start", id: work.id })}>
                      {snapshot.level < work.level ? `Level ${work.level}` : "Start"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </>
  );
}
