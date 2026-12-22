import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import type {
  AppSettings,
  SettingsUpdate,
} from "../../shared/settings-contracts.js";
import "./styles.css";

function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [petName, setPetName] = useState("");

  const resync = useCallback(async () => {
    try {
      setSettings(await window.desktopSettings.getSettings());
      setError(null);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Unable to load settings.");
    }
  }, []);

  useEffect(() => {
    void resync();
    return window.desktopSettings.onSettingsChanged(setSettings);
  }, [resync]);

  const update = useCallback(async (change: SettingsUpdate) => {
    if (settings === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      setSettings(await window.desktopSettings.updateSettings({
        baseVersion: settings.settingsVersion,
        update: change,
      }));
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Setting could not be saved.");
      await resync();
    } finally {
      setSaving(false);
    }
  }, [resync, saving, settings]);

  if (settings === null) {
    return <main className="loading">{error ?? "Loading settings…"}</main>;
  }

  const completeOnboarding = async () => {
    if (saving || petName.trim() === "") return;
    setSaving(true);
    setError(null);
    try {
      setSettings(await window.desktopSettings.completeOnboarding({
        baseVersion: settings.settingsVersion,
        petName,
      }));
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Could not save your pet’s name.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="settings-shell">
      <header><p className="eyebrow">Desktop Pet</p><h1>Settings</h1></header>
      {error !== null && <div className="error-banner" role="alert">{error}</div>}
      {!settings.onboardingComplete ? (
        <form className="settings-card setup-form" onSubmit={(event) => {
          event.preventDefault();
          void completeOnboarding();
        }}>
          <label htmlFor="pet-name">Name your pet</label>
          <input id="pet-name" autoFocus maxLength={40} required value={petName} disabled={saving}
            onChange={(event) => setPetName(event.currentTarget.value)} />
          <button type="submit" disabled={saving || petName.trim() === ""}>Create pet</button>
        </form>
      ) : <section className="settings-card">
        <label className="setting-row">
          <span><strong>Always on top</strong><small>Keep the desktop pet above ordinary windows.</small></span>
          <input
            checked={settings.alwaysOnTop}
            disabled={saving}
            onChange={(event) => void update({ alwaysOnTop: event.currentTarget.checked, type: "setAlwaysOnTop" })}
            type="checkbox"
          />
        </label>
        <label className="setting-row">
          <span><strong>Click-through</strong><small>Let pointer input pass through the pet. Use the tray menu to turn this off.</small></span>
          <input
            checked={settings.clickThrough}
            disabled={saving}
            onChange={(event) => void update({ clickThrough: event.currentTarget.checked, type: "setClickThrough" })}
            type="checkbox"
          />
        </label>
        <label className="setting-row">
          <span><strong>Quiet mode</strong><small>Hide nonessential pet speech and integration notification bubbles.</small></span>
          <input
            checked={settings.quietMode}
            disabled={saving}
            onChange={(event) => void update({ quietMode: event.currentTarget.checked, type: "setQuietMode" })}
            type="checkbox"
          />
        </label>
        <label className="setting-row">
          <span><strong>Reduced motion</strong><small>Use static character frames and minimize interface animation.</small></span>
          <input
            checked={settings.reducedMotion}
            disabled={saving}
            onChange={(event) => void update({ reducedMotion: event.currentTarget.checked, type: "setReducedMotion" })}
            type="checkbox"
          />
        </label>
      </section>}
      <p className="save-state" aria-live="polite">{saving ? "Saving…" : settings.onboardingComplete ? "Changes apply immediately." : ""}</p>
    </main>
  );
}

const root = document.querySelector("#root");
if (root === null) throw new Error("Settings root was not found.");
createRoot(root).render(<App />);
