import type { PetState, WindowPoint } from "../shared/contracts.js";
import type { PetRepository } from "./pet-repository.js";

export class PersistenceSession {
  constructor(private readonly repository: PetRepository, private position: WindowPoint) {}

  close(): void {
    this.repository.close();
  }

  getPosition(): WindowPoint {
    return { ...this.position };
  }

  saveClean(state: PetState, now: number): void {
    this.repository.save({ cleanExit: true, position: this.position, savedAt: now, state });
  }

  saveCommand(state: PetState, now: number): void {
    this.repository.save({ cleanExit: false, position: this.position, savedAt: now, state });
  }

  savePosition(position: WindowPoint, state: PetState, now: number): void {
    this.repository.save({ cleanExit: false, position, savedAt: now, state });
    this.position = { ...position };
  }
}
