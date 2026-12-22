import type { PetState } from "../../shared/contracts.js";

export function createInitialPetState(now: number): PetState {
  return {
    household: { wallet: 100 },
    needs: { energy: 88, hunger: 82, mood: 90, thirst: 78 },
    petId: "prototype-pet",
    presentation: "idle",
    presentationUntil: null,
    stateVersion: 0,
    statusText: "Ready to play.",
    updatedAt: now,
    workXp: 0,
  };
}
