import type { AppSettings, CompleteOnboardingCommand, UpdateSettingsCommand } from "../shared/settings-contracts.js";
import { PersistenceError } from "../persistence/persistence-error.js";

type SettingsListener = (settings: AppSettings) => void;

interface SettingsRepository {
  saveSettings(settings: AppSettings, expectedVersion: number): void;
}

export class SettingsController {
  private readonly listeners = new Set<SettingsListener>();
  private settings: AppSettings;

  constructor(initialSettings: AppSettings, private readonly repository: SettingsRepository) {
    this.settings = { ...initialSettings };
  }

  getSnapshot(): AppSettings {
    return { ...this.settings };
  }

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  completeOnboarding(command: CompleteOnboardingCommand): AppSettings {
    this.checkVersion(command.baseVersion);
    if (this.settings.onboardingComplete) return this.getSnapshot();

    const petName = command.petName.trim();
    if (petName.length < 1 || petName.length > 40) {
      throw new Error("Pet name must be between 1 and 40 characters.");
    }
    return this.save({ ...this.settings, onboardingComplete: true, petName });
  }

  update(command: UpdateSettingsCommand): AppSettings {
    this.checkVersion(command.baseVersion);
    const current = this.settings;
    const update = command.update;
    const { type: _type, ...change } = update;
    const next = { ...current, ...change };
    if (
      next.alwaysOnTop === current.alwaysOnTop &&
      next.clickThrough === current.clickThrough &&
      next.quietMode === current.quietMode &&
      next.reducedMotion === current.reducedMotion
    ) {
      return this.getSnapshot();
    }
    return this.save(next);
  }

  private checkVersion(baseVersion: number): void {
    if (baseVersion !== this.settings.settingsVersion) {
      throw new PersistenceError("settings.version_conflict", "Settings changed before this update could be applied.");
    }
  }

  private save(next: AppSettings): AppSettings {
    const expectedVersion = this.settings.settingsVersion;
    const saved = { ...next, settingsVersion: expectedVersion + 1 };
    this.repository.saveSettings(saved, expectedVersion);
    this.settings = saved;
    for (const listener of this.listeners) listener(this.getSnapshot());
    return this.getSnapshot();
  }
}
