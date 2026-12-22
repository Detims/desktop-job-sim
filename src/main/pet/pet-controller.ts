import type { PetPatch, PetSnapshot, PetState } from "../../shared/contracts.js";
import { createInitialPetState } from "./pet-state.js";
import {
  SHOP_ITEMS,
  WORK_OPTIONS,
  workProgress,
  type PetMenuCommand,
  type PetMenuSnapshot,
  type WorkOption,
} from "../../shared/pet-menu.js";

function limitNeed(value: number): number {
  return Math.max(0, Math.min(100, value));
}

export class PetController {
  private readonly listeners = new Set<(patch: PetPatch) => void>();
  private state: PetState;
  private work: { option: WorkOption; endsAt: number } | null = null;
  private menuMessage = "";

  constructor(initial: number | PetState, private readonly save?: (state: PetState, now: number) => void) {
    this.state = typeof initial === "number" ? createInitialPetState(initial) : structuredClone(initial);
  }

  getSnapshot(): PetSnapshot {
    return {
      state: structuredClone(this.state),
    };
  }

  subscribe(listener: (patch: PetPatch) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getMenuSnapshot(): PetMenuSnapshot {
    return {
      ...workProgress(this.state.workXp),
      coins: this.state.household.wallet,
      work: this.work === null ? null : { name: this.work.option.name, endsAt: this.work.endsAt },
      busy: this.work !== null,
      message: this.menuMessage,
    };
  }

  executeMenuCommand(command: PetMenuCommand, now: number): PetMenuSnapshot {
    this.completeMenuWork(now);
    switch (command.type) {
      case "buy": {
        const item = SHOP_ITEMS.find(({ id }) => id === command.id);
        if (item === undefined) throw new Error("Unknown shop item.");
        const { household, needs } = this.state;
        if (household.wallet < item.price) throw new Error("Not enough coins.");
        const previous = needs[item.stat];
        const restored = limitNeed(previous + item.restore);
        this.commit({
          ...this.state,
          household: { ...household, wallet: household.wallet - item.price },
          needs: { ...needs, [item.stat]: restored },
          updatedAt: now,
        }, now);
        this.menuMessage = restored === previous
          ? `Purchased ${item.name}. Your pet's ${item.stat} is already full.`
          : `Purchased ${item.name}. Restored ${Number((restored - previous).toFixed(1))} ${item.stat}.`;
        break;
      }
      case "start": {
        const option = WORK_OPTIONS.find(({ id }) => id === command.id);
        if (option === undefined) throw new Error("Unknown work option.");
        if (this.work !== null) throw new Error("Your pet is busy.");
        if (workProgress(this.state.workXp).level < option.level) {
          throw new Error(`Requires work level ${option.level}.`);
        }
        const { needs } = this.state;
        this.commit({
          ...this.state,
          needs: { ...needs, energy: limitNeed(needs.energy - 5), mood: limitNeed(needs.mood - 1) },
          updatedAt: now,
        }, now);
        this.work = { option, endsAt: now + option.durationSeconds * 1_000 };
        this.menuMessage = "";
        break;
      }
      case "cancel":
        if (this.work !== null) {
          this.work = null;
          this.menuMessage = "Work cancelled.";
        }
        break;
    }
    return this.getMenuSnapshot();
  }

  private completeMenuWork(now: number): void {
    if (this.work === null || now < this.work.endsAt) return;
    const { option } = this.work;
    const { household, needs, workXp } = this.state;
    this.commit({
      ...this.state,
      household: { ...household, wallet: household.wallet + option.coins },
      needs: {
        energy: limitNeed(needs.energy - 5),
        mood: limitNeed(needs.mood + 8),
      },
      workXp: workXp + option.xp,
      updatedAt: now,
    }, now);
    this.work = null;
    this.menuMessage = `Completed ${option.name}. Earned ${option.coins} coins and ${option.xp} XP.`;
  }

  tick(now: number): void {
    this.completeMenuWork(now);
    if (this.state.presentation !== "petted" || now < (this.state.presentationUntil ?? 0)) return;
    this.commit({ ...this.state, presentation: "idle", presentationUntil: null }, now, false);
  }

  pet(now: number): PetSnapshot {
    const { needs } = this.state;
    this.commit({
      ...this.state,
      needs: { ...needs, mood: limitNeed(needs.mood + 5) },
      presentation: "petted",
      presentationUntil: now + 900,
      updatedAt: now,
    }, now);
    return this.getSnapshot();
  }

  settleWork(now: number): void {
    this.completeMenuWork(now);
    if (this.work !== null) this.menuMessage = "Work cancelled.";
    this.work = null;
  }

  private commit(next: PetState, now: number, durable = true): void {
    const baseVersion = this.state.stateVersion;
    const nextVersion = baseVersion + 1;
    const { needs, household, workXp, updatedAt, presentation, presentationUntil } = next;
    const state = { ...next, stateVersion: nextVersion };
    if (durable) this.save?.(state, now);
    this.state = state;
    const patch = {
      baseVersion,
      changes: { needs, household, workXp, updatedAt, presentation, presentationUntil },
      nextVersion,
    };
    for (const listener of this.listeners) listener(patch);
  }
}
