import { describe, expect, it } from "vitest";
import { CompleteOnboardingCommandSchema, UpdateSettingsCommandSchema } from "./settings-contracts.js";

describe("settings commands", () => {
  it("requires only a nonempty name and version for onboarding", () => {
    expect(CompleteOnboardingCommandSchema.parse({ baseVersion: 0, petName: " Mochi " }))
      .toEqual({ baseVersion: 0, petName: "Mochi" });
    expect(CompleteOnboardingCommandSchema.safeParse({ baseVersion: 0, petName: " " }).success)
      .toBe(false);
  });

  it("accepts display settings and rejects retired commands", () => {
    expect(UpdateSettingsCommandSchema.safeParse({
      baseVersion: 0,
      update: { type: "setReducedMotion", reducedMotion: true },
    }).success).toBe(true);

    expect(UpdateSettingsCommandSchema.safeParse({
      baseVersion: 0,
      update: { type: "setCareIntensity", careIntensity: "sandbox" },
    }).success).toBe(false);
  });
});
