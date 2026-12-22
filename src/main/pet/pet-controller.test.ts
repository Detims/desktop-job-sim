import { describe, expect, it, vi } from "vitest";
import { PetController } from "./pet-controller.js";

describe("pet menu", () => {
  it("charges the catalog price and rejects purchases without enough coins", () => {
    const save = vi.fn();
    const controller = new PetController(0, save);
    expect(controller.executeMenuCommand({ type: "buy", id: "medicine" }, 1).coins).toBe(60);
    expect(controller.executeMenuCommand({ type: "buy", id: "medicine" }, 2).coins).toBe(20);
    expect(() => controller.executeMenuCommand({ type: "buy", id: "medicine" }, 3)).toThrow("Not enough coins.");
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("gates work by level, blocks overlapping work and credits completion once", () => {
    const controller = new PetController(0);
    expect(() => controller.executeMenuCommand({ type: "start", id: "sort-emails" }, 0)).toThrow("Requires work level 2.");
    controller.executeMenuCommand({ type: "start", id: "organize-desk" }, 0);
    expect(() => controller.executeMenuCommand({ type: "start", id: "organize-desk" }, 1)).toThrow("Your pet is busy.");
    controller.tick(29_999);
    expect(controller.getMenuSnapshot()).toMatchObject({ coins: 100, xp: 0 });
    controller.tick(30_000);
    controller.tick(31_000);
    const restored = new PetController(controller.getSnapshot().state);
    expect(restored.getMenuSnapshot()).toMatchObject({ coins: 110, work: null, xp: 15 });
  });

  it("cancels without rewards and leaves the starting energy cost in place", () => {
    const controller = new PetController(0);
    controller.executeMenuCommand({ type: "start", id: "organize-desk" }, 0);
    controller.executeMenuCommand({ type: "cancel" }, 1);
    controller.tick(30_000);
    expect(controller.getMenuSnapshot()).toMatchObject({ coins: 100, work: null, xp: 0 });
    expect(controller.getSnapshot().state.needs.energy).toBe(83);
  });

  it("leaves pending work available to retry if saving rewards fails", () => {
    const save = vi.fn();
    const controller = new PetController(0, save);
    controller.executeMenuCommand({ type: "start", id: "organize-desk" }, 0);
    save.mockImplementationOnce(() => { throw new Error("Save failed."); });
    expect(() => controller.tick(30_000)).toThrow("Save failed.");
    expect(controller.getMenuSnapshot()).toMatchObject({ coins: 100, busy: true, xp: 0 });
    controller.tick(30_001);
    expect(controller.getMenuSnapshot()).toMatchObject({ coins: 110, busy: false, xp: 15 });
  });
});
