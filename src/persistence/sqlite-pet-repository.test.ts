import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import { createInitialPetState } from "../main/pet/pet-state.js";
import { DiagnosticLogger } from "./diagnostic-logger.js";
import { PersistenceError } from "./persistence-error.js";
import { SqlitePetRepository } from "./sqlite-pet-repository.js";
import { DEFAULT_APP_SETTINGS } from "../shared/settings-contracts.js";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "desktop-pet-db-"));
  temporaryDirectories.push(directory);
  const paths = {
    backupPath: join(directory, "pet.sqlite.backup"),
    databasePath: join(directory, "pet.sqlite"),
  };
  const logger = new DiagnosticLogger(
    join(directory, "diagnostics.jsonl"),
  );
  return { directory, logger, paths };
}

describe("SqlitePetRepository", () => {
  it("round-trips validated pet state and position", () => {
    const { logger, paths } = fixture();
    const repository = SqlitePetRepository.open(paths, logger);
    const record = {
      cleanExit: false,
      position: { x: 321, y: -45 },
      savedAt: 10_000,
      state: createInitialPetState(10_000),
    };

    repository.save(record);
    expect(repository.load()).toEqual(record);
    repository.close();
  });

  it("creates a verified backup before migrating an existing database", () => {
    const { logger, paths } = fixture();
    const legacy = new DatabaseSync(paths.databasePath);
    legacy.exec(
      "PRAGMA journal_mode = WAL; CREATE TABLE legacy_marker (value TEXT NOT NULL); INSERT INTO legacy_marker VALUES ('kept');",
    );
    legacy.close();

    const repository = SqlitePetRepository.open(paths, logger);
    repository.close();

    expect(existsSync(paths.backupPath)).toBe(true);
    const backup = new DatabaseSync(paths.backupPath, { readOnly: true });
    const marker = backup
      .prepare("SELECT value FROM legacy_marker")
      .get() as { value: string };
    expect(marker.value).toBe("kept");
    backup.close();
  });

  it("fails closed on corruption without replacing the prior backup", () => {
    const { logger, paths } = fixture();
    writeFileSync(paths.databasePath, "not a sqlite database");
    writeFileSync(paths.backupPath, "previous verified backup");

    expect(() => SqlitePetRepository.open(paths, logger)).toThrow(
      PersistenceError,
    );
    expect(readFileSync(paths.backupPath, "utf8")).toBe(
      "previous verified backup",
    );
  });

  it("rolls back a failed migration and keeps its verified backup", () => {
    const { logger, paths } = fixture();
    const incompatible = new DatabaseSync(paths.databasePath);
    incompatible.exec(
      "CREATE TABLE pet_runtime (legacy_value TEXT); INSERT INTO pet_runtime VALUES ('original');",
    );
    incompatible.close();

    expect(() => SqlitePetRepository.open(paths, logger)).toThrowError(
      expect.objectContaining({ eventCode: "database.migration_failed" }),
    );
    expect(existsSync(paths.backupPath)).toBe(true);

    const original = new DatabaseSync(paths.databasePath);
    const row = original
      .prepare("SELECT legacy_value FROM pet_runtime")
      .get() as { legacy_value: string };
    expect(row.legacy_value).toBe("original");
    original.close();
  });

  it("migrates a version one profile to the current schema", () => {
    const { logger, paths } = fixture();
    const versionOne = new DatabaseSync(paths.databasePath);
    versionOne.exec(`
      CREATE TABLE pet_runtime (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        state_json TEXT NOT NULL,
        position_x REAL NOT NULL,
        position_y REAL NOT NULL,
        saved_at INTEGER NOT NULL CHECK (saved_at >= 0),
        clean_exit INTEGER NOT NULL CHECK (clean_exit IN (0, 1))
      ) STRICT;
      PRAGMA user_version = 1;
    `);
    versionOne.close();

    const repository = SqlitePetRepository.open(paths, logger);
    expect(repository.load()).toBeNull();
    repository.close();
    expect(existsSync(paths.backupPath)).toBe(true);

    const migrated = new DatabaseSync(paths.databasePath);
    const version = migrated.prepare("PRAGMA user_version").get() as {
      user_version: number;
    };
    expect(version.user_version).toBe(15);
    migrated.close();
  });

  it("persists integration settings and deduplicates Gmail identifiers without content", () => {
    const { logger, paths } = fixture();
    const repository = SqlitePetRepository.open(paths, logger);
    expect(repository.loadIntegrationState()).toEqual({
      lastAnnouncementAt: null,
      lastAnnouncementCount: 0,
      lastSyncAt: null,
      settings: {
        privacyMode: "countOnly",
        quietEndMinutes: 480,
        quietHoursEnabled: false,
        quietStartMinutes: 1_320,
        settingsVersion: 0,
      },
    });

    repository.saveIntegrationSettings({
      privacyMode: "senderSubject",
      quietEndMinutes: 420,
      quietHoursEnabled: true,
      quietStartMinutes: 1_380,
      settingsVersion: 1,
    }, 0);
    const messages = [
      { detectedAt: 100, messageId: "message-1", threadId: "thread-1" },
      { detectedAt: 200, messageId: "message-2", threadId: "thread-2" },
    ];
    expect(repository.recordDetectedGmailMessages(messages)).toBe(2);
    expect(repository.recordDetectedGmailMessages(messages)).toBe(0);
    expect(repository.loadPendingGmailMessages(10)).toEqual(messages);
    repository.markGmailMessagesAnnounced(["message-1", "message-2"], 300);
    repository.saveIntegrationSync(400);
    expect(repository.loadPendingGmailMessages(10)).toEqual([]);
    expect(repository.loadIntegrationState()).toEqual({
      lastAnnouncementAt: 300,
      lastAnnouncementCount: 2,
      lastSyncAt: 400,
      settings: {
        privacyMode: "senderSubject",
        quietEndMinutes: 420,
        quietHoursEnabled: true,
        quietStartMinutes: 1_380,
        settingsVersion: 1,
      },
    });
    repository.close();

    const database = new DatabaseSync(paths.databasePath, { readOnly: true });
    const columns = database.prepare(
      "SELECT name FROM pragma_table_info('gmail_message_detection') ORDER BY cid",
    ).all() as unknown as Array<{ name: string }>;
    expect(columns.map(({ name }) => name)).toEqual([
      "message_id", "thread_id", "detected_at", "announced_at",
    ]);
    database.close();
  });

  it("records completed-task rewards once and enforces a durable daily cap", () => {
    const { logger, paths } = fixture();
    let repository = SqlitePetRepository.open(paths, logger);
    const first = { dailyCap: 3, dailyStart: 1_000, dailyEnd: 2_000, rewardPerTask: 2, signalKey: "acct:task-1", completedAt: 1_100 };
    expect(repository.recordCompletedTaskReward(first)).toEqual({ amount: 2, duplicate: false });
    expect(repository.recordCompletedTaskReward(first)).toEqual({ amount: 2, duplicate: true });
    expect(repository.recordCompletedTaskReward({ ...first, signalKey: "acct:task-2", completedAt: 1_200 })).toEqual({ amount: 1, duplicate: false });
    expect(repository.recordCompletedTaskReward({ ...first, signalKey: "acct:task-3", completedAt: 1_300 })).toEqual({ amount: 0, duplicate: false });
    expect(repository.recordCompletedTaskReward({ ...first, dailyStart: 2_000, dailyEnd: 3_000, signalKey: "acct:task-4", completedAt: 2_100 })).toEqual({ amount: 2, duplicate: false });
    // A historical task recorded after a later-day task must be capped only
    // against rewards from its own local day.
    expect(repository.recordCompletedTaskReward({ ...first, dailyStart: 1_000, dailyEnd: 2_000, signalKey: "acct:task-5", completedAt: 1_400 })).toEqual({ amount: 0, duplicate: false });
    expect(repository.loadProductivityRewardsSince(1_000)).toBe(5);
    expect(() => repository.recordCompletedTaskReward({ ...first, dailyEnd: first.dailyStart })).toThrow();
    repository.close();

    repository = SqlitePetRepository.open(paths, logger);
    expect(repository.recordCompletedTaskReward(first)).toEqual({ amount: 2, duplicate: true });
    expect(repository.recordCompletedTaskReward({ ...first, dailyStart: 2_000, dailyEnd: 3_000, signalKey: "acct:task-6", completedAt: 2_200 })).toEqual({ amount: 1, duplicate: false });
    repository.close();
  });

  it("saves current settings with a version check and leaves old history and settings columns intact", () => {
    const { logger, paths } = fixture();
    const repository = SqlitePetRepository.open(paths, logger);
    expect(repository.loadSettings()).toEqual(DEFAULT_APP_SETTINGS);
    repository.close();

    const legacy = new DatabaseSync(paths.databasePath);
    legacy.exec(
      "UPDATE app_settings SET care_intensity = 'relaxed', activity_retention = 'indefinite';" +
      "INSERT INTO meaningful_event VALUES ('old-event', 1, 'exam.passed', 'Passed an exam.', '{}', NULL, 'standard');" +
      "INSERT INTO life_memory VALUES ('old-memory', 1, 'prototype-pet', 'qualification', 'Passed', 'Passed an exam.');",
    );
    legacy.close();

    const reopened = SqlitePetRepository.open(paths, logger);
    const saved = { ...reopened.loadSettings(), petName: "Mochi", quietMode: true, settingsVersion: 1 };
    reopened.saveSettings(saved, 0);
    expect(reopened.loadSettings()).toEqual(saved);
    expect(() => reopened.saveSettings({ ...saved, quietMode: false }, 0))
      .toThrowError(expect.objectContaining({ eventCode: "settings.version_conflict" }));
    expect(reopened.loadSettings()).toEqual(saved);
    reopened.save({
      cleanExit: true,
      position: { x: 0, y: 0 },
      savedAt: 2,
      state: createInitialPetState(2),
    });
    reopened.close();

    const inspect = new DatabaseSync(paths.databasePath, { readOnly: true });
    try {
      expect(inspect.prepare("SELECT event_id FROM meaningful_event").all()).toEqual([{ event_id: "old-event" }]);
      expect(inspect.prepare("SELECT memory_id FROM life_memory").all()).toEqual([{ memory_id: "old-memory" }]);
      expect(inspect.prepare("SELECT care_intensity, activity_retention FROM app_settings").get())
        .toEqual({ care_intensity: "relaxed", activity_retention: "indefinite" });
    } finally {
      inspect.close();
    }
  });
});
