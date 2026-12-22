import type { PersistedPetRecord } from "../shared/contracts.js";

export interface PetRepository {
  close(): void;
  load(): PersistedPetRecord | null;
  save(record: PersistedPetRecord): void;
}
