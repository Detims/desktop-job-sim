export type IntegrationConnectionState =
  | "unconfigured"
  | "disconnected"
  | "connecting"
  | "connected"
  | "reauthRequired"
  | "error";

export interface UpcomingCalendarEvent {
  eventId: string;
  startsAt: string;
}

export interface CompletedGoogleTask {
  taskListId: string;
  taskId: string;
  completedAt: string;
}

export interface IntegrationSnapshot {
  accountEmail: string | null;
  calendar: {
    itemCount: number;
    lastError: string | null;
    lastSyncAt: number | null;
    nextEventAt: string | null;
  };
  configured: boolean;
  connectionState: IntegrationConnectionState;
  gmailRecentUnreadCount: number;
  lastAnnouncementAt: number | null;
  lastAnnouncementCount: number;
  lastError: string | null;
  lastSyncAt: number | null;
  syncing: boolean;
  tasks: {
    completedCount: number;
    lastError: string | null;
    lastSyncAt: number | null;
    rewardsToday: number;
  };
}

export type IntegrationCommand =
  | { type: "connect" }
  | { type: "disconnect" }
  | { type: "refresh" };

export interface GmailMessageReference {
  detectedAt: number;
  messageId: string;
}

export interface IntegrationDurableState {
  lastAnnouncementAt: number | null;
  lastAnnouncementCount: number;
  lastSyncAt: number | null;
}

export interface GoogleCredential {
  accountEmail: string;
  refreshToken: string;
}

export interface GoogleAccessToken {
  accessToken: string;
  expiresAt: number;
}

export interface MailNotification {
  count: number;
  createdAt: number;
  notificationId: string;
}
