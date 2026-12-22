import { describe, expect, it } from "vitest";
import { createInitialPetState } from "../main/pet/pet-state.js";
import { PetStateSchema } from "./contracts.js";

describe("pet-state contracts", () => {
  it("reads a legacy wallet and preserves inactive legacy data", () => {
    const legacy: Record<string, unknown> = createInitialPetState(0);
    delete legacy.workXp;
    delete legacy.household;
    legacy.wallet = 27;
    legacy.careers = { clerk: { mastery: 20 } };
    const parsed = PetStateSchema.parse(legacy);
    expect(parsed.household.wallet).toBe(27);
    expect(parsed.workXp).toBe(0);
    expect(parsed.careers).toEqual(legacy.careers);
  });
});
