import { describe, expect, it, vi } from "vitest";
import { DEFAULT_APP_SETTINGS } from "../shared/settings-contracts.js";
import { SettingsController } from "./settings-controller.js";

describe("SettingsController", () => {
  it("completes onboarding with a name and preserves existing preferences", () => {
    const saveSettings = vi.fn();
    const initial = { ...DEFAULT_APP_SETTINGS, reducedMotion: true };
    const controller = new SettingsController(initial, { saveSettings });

    const next = controller.completeOnboarding({ baseVersion: 0, petName: " Mochi " });

    expect(next).toEqual({ ...initial, onboardingComplete: true, petName: "Mochi", settingsVersion: 1 });
    expect(saveSettings).toHaveBeenCalledWith(next, 0);
  });

  it("publishes only after saving a changed display preference", () => {
    const calls: string[] = [];
    const saveSettings = vi.fn(() => calls.push("save"));
    const controller = new SettingsController(DEFAULT_APP_SETTINGS, { saveSettings });
    controller.subscribe(() => calls.push("publish"));

    controller.update({ baseVersion: 0, update: { type: "setClickThrough", clickThrough: true } });
    controller.update({ baseVersion: 1, update: { type: "setClickThrough", clickThrough: true } });

    expect(calls).toEqual(["save", "publish"]);
    expect(controller.getSnapshot()).toMatchObject({ clickThrough: true, settingsVersion: 1 });
    expect(() => controller.update({
      baseVersion: 0,
      update: { type: "setReducedMotion", reducedMotion: true },
    })).toThrowError(expect.objectContaining({ eventCode: "settings.version_conflict" }));
  });

  it("keeps the previous settings and emits no update if saving fails", () => {
    const saveSettings = vi.fn(() => { throw new Error("Save failed."); });
    const controller = new SettingsController(DEFAULT_APP_SETTINGS, { saveSettings });
    const listener = vi.fn();
    controller.subscribe(listener);

    expect(() => controller.update({
      baseVersion: 0,
      update: { type: "setReducedMotion", reducedMotion: true },
    })).toThrow("Save failed.");
    expect(listener).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toEqual(DEFAULT_APP_SETTINGS);
  });
});
