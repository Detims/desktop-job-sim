import { z } from "zod";

const need = z.number().min(0).max(100);
const needs = z.object({ energy: need, hunger: need, mood: need, thirst: need });
const presentation = z.enum([
  "dragged", "idle", "petted", "playing", "resting", "walking", "studying", "working", "ill",
]);

// Older profiles keep their saved fields. Only the active pet fields need validation here.
const petState = z.looseObject({
  household: z.looseObject({ wallet: z.number().nonnegative() }),
  needs,
  petId: z.string().min(1),
  presentation,
  presentationUntil: z.number().nonnegative().nullable(),
  stateVersion: z.number().int().nonnegative(),
  statusText: z.string(),
  updatedAt: z.number().nonnegative(),
  workXp: z.number().int().nonnegative().default(0),
});

export const PetStateSchema = z.preprocess(input => {
  if (typeof input !== "object" || input === null || !("wallet" in input) || "household" in input) return input;
  return { ...input, household: { wallet: input.wallet } };
}, petState);

export const WindowPointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });
export const PetSnapshotSchema = z.object({ state: PetStateSchema });
export const PetPatchSchema = z.object({
  baseVersion: z.number().int().nonnegative(),
  changes: petState.strip().omit({ petId: true, stateVersion: true }).partial(),
  nextVersion: z.number().int().nonnegative(),
});
export const PersistedPetRecordSchema = z.object({
  cleanExit: z.boolean(),
  position: WindowPointSchema,
  savedAt: z.number().nonnegative(),
  state: PetStateSchema,
});

export type Presentation = z.infer<typeof presentation>;
export type PetState = z.infer<typeof PetStateSchema>;
export type PetSnapshot = z.infer<typeof PetSnapshotSchema>;
export type PetPatch = z.infer<typeof PetPatchSchema>;
export type WindowPoint = z.infer<typeof WindowPointSchema>;
export type PersistedPetRecord = z.infer<typeof PersistedPetRecordSchema>;
