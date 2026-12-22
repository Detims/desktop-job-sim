import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  CompletedGoogleTask,
  GmailMessageReference,
  GoogleCredential,
  IntegrationDurableState,
} from "../shared/integration-types.js";
import { DiagnosticLogger } from "../persistence/diagnostic-logger.js";
import type { GoogleCredentialVault } from "../persistence/google-credential-vault.js";
import type { IntegrationRepository } from "../persistence/integration-repository.js";
import { PersistenceError } from "../persistence/persistence-error.js";
import {
  IntegrationController,
  type CalendarReader,
  type GmailReader,
  type GoogleAuthorizationClient,
  type GoogleTasksReader,
} from "./integration-controller.js";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { force: true, recursive: true });
});

class MemoryRepository implements IntegrationRepository {
  state: IntegrationDurableState;
  readonly messages = new Map<string, GmailMessageReference & { announcedAt: number | null }>();
  readonly productivityRewards = new Map<string, { amount: number; grantedAt: number }>();

  constructor() {
    this.state = {
      lastAnnouncementAt: null,
      lastAnnouncementCount: 0,
      lastSyncAt: null,
    };
  }

  loadIntegrationState() { return structuredClone(this.state); }
  recordCompletedTaskReward(input: { dailyCap: number; dailyEnd: number; dailyStart: number; rewardPerTask: number; signalKey: string; completedAt: number }) {
    const existing = this.productivityRewards.get(input.signalKey);
    if (existing !== undefined) return { amount: existing.amount, duplicate: true };
    const dailyTotal = [...this.productivityRewards.values()]
      .filter(({ grantedAt }) => grantedAt >= input.dailyStart && grantedAt < input.dailyEnd)
      .reduce((total, reward) => total + reward.amount, 0);
    const amount = Math.min(input.rewardPerTask, Math.max(0, input.dailyCap - dailyTotal));
    this.productivityRewards.set(input.signalKey, { amount, grantedAt: Math.max(input.dailyStart, input.completedAt) });
    return { amount, duplicate: false };
  }
  loadProductivityRewardsSince(startAt: number) {
    return [...this.productivityRewards.values()]
      .filter(({ grantedAt }) => grantedAt >= startAt)
      .reduce((total, reward) => total + reward.amount, 0);
  }
  loadPendingGmailMessageIds(messageIds: readonly string[]) {
    return [...new Set(messageIds)].filter(id => this.messages.get(id)?.announcedAt === null);
  }
  markGmailMessagesAnnounced(messageIds: readonly string[], announcedAt: number) {
    for (const id of messageIds) this.messages.get(id)!.announcedAt = announcedAt;
    this.state.lastAnnouncementAt = announcedAt;
    this.state.lastAnnouncementCount = messageIds.length;
  }
  recordDetectedGmailMessages(messages: readonly GmailMessageReference[]) {
    let inserted = 0;
    for (const message of messages) {
      if (!this.messages.has(message.messageId)) {
        this.messages.set(message.messageId, { ...message, announcedAt: null });
        inserted += 1;
      }
    }
    return inserted;
  }
  saveIntegrationSync(syncAt: number) { this.state.lastSyncAt = syncAt; }
}

function fixture(input?: {
  credential?: GoogleCredential | null;
  now?: number;
}) {
  const directory = mkdtempSync(join(tmpdir(), "desktop-pet-integration-"));
  directories.push(directory);
  let now = input?.now ?? new Date(2026, 0, 1, 12).getTime();
  let credential = input?.credential === undefined
    ? { accountEmail: "pet@example.com", refreshToken: "refresh" }
    : input.credential;
  const repository = new MemoryRepository();
  const vault: GoogleCredentialVault = {
    async clear() { credential = null; },
    async load() { return credential; },
    async save(value) { credential = value; },
  };
  const oauth: GoogleAuthorizationClient = {
    async authorize() {
      return {
        access: { accessToken: "authorized", expiresAt: now + 3_600_000 },
        credential: { accountEmail: "pet@example.com", refreshToken: "refresh" },
      };
    },
    async refresh() { return { accessToken: "access", expiresAt: now + 3_600_000 }; },
    async revoke() {},
  };
  const gmail: GmailReader = {
    async listUnread(_token, _since, detectedAt) {
      return [{ detectedAt, messageId: "message-1" }];
    },
  };
  const calendar: CalendarReader = { async listUpcoming() { return []; } };
  const tasks: GoogleTasksReader = { async listRecentlyCompleted(): Promise<CompletedGoogleTask[]> { return []; } };
  const controller = new IntegrationController(
    repository,
    vault,
    oauth,
    gmail,
    new DiagnosticLogger(join(directory, "diagnostics.jsonl")),
    calendar,
    tasks,
    () => now,
  );
  return {
    controller,
    calendar,
    gmail,
    oauth,
    repository,
    tasks,
    setNow(value: number) { now = value; },
    vault,
  };
}

describe("IntegrationController", () => {
  it("summarizes Calendar and completed Tasks and awards a task only once across syncs", async () => {
    const value = fixture();
    const completedAt = new Date(2026, 0, 1, 11).toISOString();
    value.calendar.listUpcoming = vi.fn(async () => [
      { eventId: "event-1", startsAt: "2026-01-02T10:00:00Z" },
    ]);
    value.tasks.listRecentlyCompleted = vi.fn(async () => [
      { taskListId: "list-1", taskId: "task-1", completedAt },
    ]);

    await value.controller.initialize();
    await value.controller.execute({ type: "refresh" });

    expect(value.controller.getSnapshot()).toMatchObject({
      calendar: { itemCount: 1, nextEventAt: "2026-01-02T10:00:00Z", lastError: null },
      tasks: { completedCount: 1, rewardsToday: 2, lastError: null },
    });
    expect([...value.repository.productivityRewards.keys()][0]).toContain("google-tasks:");
    expect(value.repository.productivityRewards.size).toBe(1);
  });

  it("keeps service failures isolated while preserving the other provider summary", async () => {
    const value = fixture();
    value.calendar.listUpcoming = vi.fn().mockRejectedValue(Object.assign(
      new Error("calendar unavailable"),
      { code: "calendar.unavailable" },
    ));
    value.tasks.listRecentlyCompleted = vi.fn(async () => [
      { taskListId: "list-1", taskId: "task-1", completedAt: new Date(2026, 0, 1, 11).toISOString() },
    ]);

    await value.controller.initialize();

    expect(value.controller.getSnapshot()).toMatchObject({
      connectionState: "connected",
      calendar: { itemCount: 0, lastError: "calendar unavailable" },
      tasks: { completedCount: 1, rewardsToday: 2, lastError: null },
    });
  });

  it("requires renewed Google consent when a provider reports missing read scope", async () => {
    const value = fixture();
    value.calendar.listUpcoming = vi.fn().mockRejectedValue(Object.assign(
      new Error("Google Calendar access was denied. Reconnect and grant Calendar read access."),
      { code: "calendar.permission_denied", reauthRequired: true },
    ));
    const clear = vi.spyOn(value.vault, "clear");

    await value.controller.initialize();

    expect(clear).toHaveBeenCalledOnce();
    expect(value.controller.getSnapshot()).toMatchObject({
      accountEmail: null,
      connectionState: "reauthRequired",
      calendar: { lastError: "Google Calendar access was denied. Reconnect and grant Calendar read access." },
    });
  });

  it("synchronizes connected Gmail once and emits a private count-only batch", async () => {
    const { controller, repository } = fixture();
    await controller.initialize();
    expect(controller.getSnapshot()).toEqual(expect.objectContaining({
      accountEmail: "pet@example.com",
      connectionState: "connected",
      lastAnnouncementCount: 1,
      lastError: null,
    }));
    expect(controller.getNotifications()).toEqual([
      { count: 1, createdAt: expect.any(Number), notificationId: expect.any(String) },
    ]);
    await controller.execute({ type: "refresh" });
    expect(repository.messages).toHaveLength(1);
    expect(controller.getNotifications()).toHaveLength(1);
  });

  it("announces only messages in the current unread result and clears bubbles on disconnect", async () => {
    const { controller, repository } = fixture({ now: new Date(2026, 0, 1, 23).getTime() });
    repository.recordDetectedGmailMessages([{ detectedAt: 1, messageId: "older-message" }]);
    await controller.initialize();
    expect(controller.getNotifications()).toEqual([{
      count: 1,
      createdAt: expect.any(Number),
      notificationId: expect.any(String),
    }]);
    expect(repository.messages.get("older-message")?.announcedAt).toBeNull();
    await controller.execute({ type: "disconnect" });
    expect(controller.getNotifications()).toEqual([]);
  });

  it("moves expired authorization to a reconnect state and clears credentials", async () => {
    const value = fixture();
    value.oauth.refresh = vi.fn().mockRejectedValue(Object.assign(
      new Error("Reconnect the account."),
      { code: "oauth.exchange_failed", reauthRequired: true },
    ));
    const clear = vi.spyOn(value.vault, "clear");
    await value.controller.initialize();
    expect(clear).toHaveBeenCalledOnce();
    expect(value.controller.getSnapshot().connectionState).toBe("reauthRequired");
  });

  it("propagates persistence failures so the application can fail closed", async () => {
    const value = fixture();
    vi.spyOn(value.repository, "recordDetectedGmailMessages").mockImplementation(() => {
      throw new PersistenceError(
        "database.gmail_detection_failed",
        "Gmail identifiers could not be recorded.",
      );
    });
    await expect(value.controller.initialize()).rejects.toEqual(
      expect.objectContaining({ eventCode: "database.gmail_detection_failed" }),
    );
  });
});
