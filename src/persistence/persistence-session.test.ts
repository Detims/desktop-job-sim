import { describe, expect, it, vi } from "vitest";
import { createInitialPetState } from "../main/pet/pet-state.js";
import { PersistenceSession } from "./persistence-session.js";

describe("pet persistence session", () => {
  it("keeps the committed window position when saving a clean exit", () => {
    const repository = { close: vi.fn(), load: vi.fn(), save: vi.fn() };
    const session = new PersistenceSession(repository, { x: 0, y: 0 });
    const state = createInitialPetState(1_000);
    session.savePosition({ x: 80, y: 60 }, state, 2_000);
    session.saveClean(state, 3_000);
    expect(repository.save).toHaveBeenLastCalledWith({
      cleanExit: true,
      position: { x: 80, y: 60 },
      savedAt: 3_000,
      state,
    });
  });
});
