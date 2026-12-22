import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import type {
  AppSettings,
} from "../../shared/settings-activity-types.js";
import "./styles.css";

function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [petName, setPetName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void window.desktopSettings.getSettings().then(setSettings).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : "Onboarding could not be loaded.");
    });
  }, []);

  async function finish() {
    if (settings === null || saving) return;
    if (petName.trim().length === 0) {
      setError("Enter a name for your pet.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await window.desktopSettings.completeOnboarding({
        autonomyMode: "manual",
        baseVersion: settings.settingsVersion,
        careIntensity: "sandbox",
        petName,
      });
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Onboarding could not be saved.");
      setSaving(false);
    }
  }

  return (
    <main>
      <header><span className="eyebrow">Welcome</span><h1>Meet your desktop companion</h1><p>Create a local pet profile. Integrations are optional and stay disabled.</p></header>
      {error !== null && <div className="error" role="alert">{error}</div>}
      <section aria-labelledby="identity-heading">
        <h2 id="identity-heading">Name and character</h2>
        <div className="identity">
          <label>Pet name<input autoFocus maxLength={40} onChange={(event) => setPetName(event.currentTarget.value)} placeholder="Mochi" value={petName} /></label>
          <div className="character" aria-label="Selected character"><span aria-hidden="true">🐈</span><strong>Prototype Cat</strong><small>Built-in character</small></div>
        </div>
      </section>
      <footer><button disabled={settings === null || saving} onClick={() => void finish()}>{saving ? "Creating…" : "Create pet"}</button></footer>
    </main>
  );
}

const root = document.querySelector("#root");
if (root === null) throw new Error("Onboarding root was not found.");
createRoot(root).render(<App />);
