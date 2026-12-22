import { z } from "zod";

const version = z.number().int().nonnegative();

export const AppSettingsSchema = z.object({
  alwaysOnTop: z.boolean(),
  clickThrough: z.boolean(),
  onboardingComplete: z.boolean(),
  petName: z.string().trim().max(40),
  quietMode: z.boolean(),
  reducedMotion: z.boolean(),
  settingsVersion: version,
});

const SettingsUpdateSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setAlwaysOnTop"), alwaysOnTop: z.boolean() }),
  z.object({ type: z.literal("setClickThrough"), clickThrough: z.boolean() }),
  z.object({ type: z.literal("setQuietMode"), quietMode: z.boolean() }),
  z.object({ type: z.literal("setReducedMotion"), reducedMotion: z.boolean() }),
]);

export const CompleteOnboardingCommandSchema = z.object({
  baseVersion: version,
  petName: z.string().trim().min(1).max(40),
});

export const UpdateSettingsCommandSchema = z.object({
  baseVersion: version,
  update: SettingsUpdateSchema,
});

export type AppSettings = z.infer<typeof AppSettingsSchema>;
export type CompleteOnboardingCommand = z.infer<typeof CompleteOnboardingCommandSchema>;
export type SettingsUpdate = z.infer<typeof SettingsUpdateSchema>;
export type UpdateSettingsCommand = z.infer<typeof UpdateSettingsCommandSchema>;

export const DEFAULT_APP_SETTINGS: Readonly<AppSettings> = Object.freeze({
  alwaysOnTop: true,
  clickThrough: false,
  onboardingComplete: false,
  petName: "",
  quietMode: false,
  reducedMotion: false,
  settingsVersion: 0,
});
