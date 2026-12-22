import { z } from "zod";

export type {
  CompletedGoogleTask,
  GmailMessageReference,
  GoogleAccessToken,
  GoogleCredential,
  IntegrationCommand,
  IntegrationConnectionState,
  IntegrationDurableState,
  IntegrationSnapshot,
  MailNotification,
  UpcomingCalendarEvent,
} from "./integration-types.js";

export const IntegrationCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("connect") }),
  z.object({ type: z.literal("disconnect") }),
  z.object({ type: z.literal("refresh") }),
]);

export const GmailMessageReferenceSchema = z.object({
  detectedAt: z.number().int().nonnegative(),
  messageId: z.string().min(1).max(256),
});

export const GoogleCredentialSchema = z.object({
  accountEmail: z.string().email().max(320),
  refreshToken: z.string().min(1).max(8_192),
});

export const MailNotificationIdSchema = z.string().uuid();
