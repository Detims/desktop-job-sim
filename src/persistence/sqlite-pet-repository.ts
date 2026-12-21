import {
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { assertValidHomeLayout } from "../domain/home-layout.js";
import { HomeLayoutSchema } from "../shared/home-contracts.js";
import { PersistedPetRecordSchema } from "../shared/contracts.js";
import { CharacterPackManifestSchema } from "../shared/character-contracts.js";
import { MemoryEntrySchema } from "../shared/memory-contracts.js";
import { IntegrationSettingsSchema } from "../shared/integration-contracts.js";
import {
  AppSettingsSchema,
  MeaningfulEventSchema,
} from "../shared/settings-activity-contracts.js";
import type { HomeLayout } from "../shared/home-types.js";
import type {
  CharacterRegistryRecord,
  InstalledCharacterPackRecord,
} from "../shared/character-types.js";
import type { PersistedPetRecord } from "../shared/pet-types.js";
import type {
  MemoryCursor,
  MemoryEntry,
  MemoryPage,
} from "../shared/memory-types.js";
import {
  DEFAULT_INTEGRATION_SETTINGS,
  type GmailMessageReference,
  type IntegrationDurableState,
  type IntegrationSettings,
} from "../shared/integration-types.js";
import {
  DEFAULT_APP_SETTINGS,
  type ActivityCursor,
  type ActivityPage,
  type AppSettings,
  type MeaningfulEvent,
} from "../shared/settings-activity-types.js";
import type { DiagnosticLogger } from "./diagnostic-logger.js";
import type { CharacterRegistryRepository } from "./character-registry-repository.js";
import type { HomeLayoutRepository } from "./home-layout-repository.js";
import type { PetRepository } from "./pet-repository.js";
import type { SettingsActivityRepository } from "./settings-activity-repository.js";
import type { MemoryRepository } from "./memory-repository.js";
import type { IntegrationRepository } from "./integration-repository.js";
import { PersistenceError } from "./persistence-error.js";

export const CURRENT_SCHEMA_VERSION = 15;

export interface SqliteRepositoryPaths {
  backupPath: string;
  databasePath: string;
}

interface RuntimeRow {
  clean_exit: number;
  position_x: number;
  position_y: number;
  saved_at: number;
  state_json: string;
}

interface PragmaRow {
  [key: string]: number | string;
}

interface HomeLayoutRow {
  layout_json: string;
  layout_version: number;
}

interface SettingsRow {
  activity_retention: string;
  always_on_top: number;
  autonomy_mode: string;
  autonomy_reserve: number;
  care_intensity: string;
  click_through: number;
  offline_autonomy_enabled: number;
  offline_reward_multiplier: number;
  onboarding_complete: number;
  pet_name: string;
  quiet_mode: number;
  reduced_motion: number;
  settings_version: number;
}

interface EventRow {
  details_json: string;
  event_id: string;
  occurred_at: number;
  pet_id: string | null;
  retention: string;
  summary: string;
  type: string;
}

interface MemoryRow {
  category: string;
  description: string;
  memory_id: string;
  occurred_at: number;
  pet_id: string;
  title: string;
}

interface CharacterPackRow {
  archive_sha256: string;
  installed_at: number;
  manifest_json: string;
  pack_id: string;
  version: string;
}

interface IntegrationSettingsRow {
  privacy_mode: string;
  quiet_end_minutes: number;
  quiet_hours_enabled: number;
  quiet_start_minutes: number;
  settings_version: number;
}

interface IntegrationSyncRow {
  last_announcement_at: number | null;
  last_announcement_count: number;
  last_sync_at: number | null;
}

interface GmailMessageRow {
  detected_at: number;
  message_id: string;
  thread_id: string;
}

export class SqlitePetRepository
  implements PetRepository, HomeLayoutRepository, MemoryRepository, SettingsActivityRepository, CharacterRegistryRepository, IntegrationRepository
{
  private constructor(
    private database: DatabaseSync,
    private readonly logger: DiagnosticLogger,
  ) {}

  static open(
    paths: SqliteRepositoryPaths,
    logger: DiagnosticLogger,
  ): SqlitePetRepository {
    mkdirSync(dirname(paths.databasePath), { recursive: true });
    const existed =
      existsSync(paths.databasePath) && statSync(paths.databasePath).size > 0;
    let database: DatabaseSync | null = null;

    try {
      database = SqlitePetRepository.openDatabase(paths.databasePath);
      SqlitePetRepository.assertHealthy(database);
      const schemaVersion = SqlitePetRepository.readSchemaVersion(database);

      if (schemaVersion > CURRENT_SCHEMA_VERSION) {
        throw new PersistenceError(
          "database.unsupported_schema",
          `Database schema ${schemaVersion} is newer than supported schema ${CURRENT_SCHEMA_VERSION}.`,
        );
      }

      if (schemaVersion < CURRENT_SCHEMA_VERSION) {
        if (existed) {
          database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
          database.close();
          database = null;
          SqlitePetRepository.createVerifiedBackup(paths, logger);
          database = SqlitePetRepository.openDatabase(paths.databasePath);
        }

        SqlitePetRepository.migrate(database, schemaVersion);
        SqlitePetRepository.assertHealthy(database);
        logger.write(
          "info",
          "database.migrated",
          "The local database schema was migrated successfully.",
          { fromVersion: schemaVersion, toVersion: CURRENT_SCHEMA_VERSION },
        );
      }

      database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
      return new SqlitePetRepository(database, logger);
    } catch (error: unknown) {
      database?.close();
      const persistenceError =
        error instanceof PersistenceError
          ? error
          : new PersistenceError(
              "database.open_failed",
              "The local database could not be opened safely.",
              { cause: error },
            );
      logger.write(
        "error",
        persistenceError.eventCode,
        persistenceError.message,
        { cause: error instanceof Error ? error.message : String(error) },
      );
      throw persistenceError;
    }
  }

  close(): void {
    this.database.close();
  }

  load(): PersistedPetRecord | null {
    try {
      const row = this.database
        .prepare(
          `SELECT state_json, position_x, position_y, saved_at, clean_exit
             FROM pet_runtime
            WHERE id = 1`,
        )
        .get() as RuntimeRow | undefined;

      if (row === undefined) {
        return null;
      }

      return PersistedPetRecordSchema.parse({
        cleanExit: row.clean_exit === 1,
        position: { x: row.position_x, y: row.position_y },
        savedAt: row.saved_at,
        state: JSON.parse(row.state_json),
      });
    } catch (error: unknown) {
      const wrapped = new PersistenceError(
        "database.state_invalid",
        "Persisted pet state failed validation.",
        { cause: error },
      );
      this.logger.write("error", wrapped.eventCode, wrapped.message, {
        cause: error instanceof Error ? error.message : String(error),
      });
      throw wrapped;
    }
  }

  loadHomeLayout(): HomeLayout | null {
    try {
      const row = this.database
        .prepare(
          `SELECT layout_json, layout_version
             FROM home_layout
            WHERE id = 1`,
        )
        .get() as HomeLayoutRow | undefined;
      if (row === undefined) {
        return null;
      }

      const parsed = HomeLayoutSchema.parse(JSON.parse(row.layout_json));
      if (parsed.layoutVersion !== row.layout_version) {
        throw new Error("Home layout version columns do not match.");
      }
      return assertValidHomeLayout(parsed);
    } catch (error: unknown) {
      const wrapped = new PersistenceError(
        "database.home_layout_invalid",
        "Persisted home layout failed validation.",
        { cause: error },
      );
      this.logger.write("error", wrapped.eventCode, wrapped.message, {
        cause: error instanceof Error ? error.message : String(error),
      });
      throw wrapped;
    }
  }

  loadSettings(): AppSettings {
    try {
      const row = this.database
        .prepare(
          `SELECT care_intensity, always_on_top, autonomy_mode, autonomy_reserve,
                  offline_autonomy_enabled, offline_reward_multiplier,
                  activity_retention, click_through, onboarding_complete,
                  pet_name, quiet_mode, reduced_motion, settings_version
             FROM app_settings
            WHERE id = 1`,
        )
        .get() as SettingsRow | undefined;
      if (row === undefined) {
        throw new Error("The app settings singleton is missing.");
      }
      return AppSettingsSchema.parse({
        activityRetention: row.activity_retention,
        alwaysOnTop: row.always_on_top === 1,
        autonomyMode: row.autonomy_mode,
        autonomyReserve: row.autonomy_reserve,
        careIntensity: row.care_intensity,
        clickThrough: row.click_through === 1,
        offlineAutonomyEnabled: row.offline_autonomy_enabled === 1,
        offlineRewardMultiplier: row.offline_reward_multiplier,
        onboardingComplete: row.onboarding_complete === 1,
        petName: row.pet_name,
        quietMode: row.quiet_mode === 1,
        reducedMotion: row.reduced_motion === 1,
        settingsVersion: row.settings_version,
      });
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.settings_invalid",
        "Persisted application settings failed validation.",
        error,
      );
    }
  }

  loadIntegrationState(): IntegrationDurableState {
    try {
      const settings = this.database.prepare(
        `SELECT privacy_mode, quiet_hours_enabled, quiet_start_minutes,
                quiet_end_minutes, settings_version
           FROM integration_settings WHERE id = 1`,
      ).get() as IntegrationSettingsRow | undefined;
      const sync = this.database.prepare(
        `SELECT last_sync_at, last_announcement_at, last_announcement_count
           FROM integration_sync_state WHERE id = 1`,
      ).get() as IntegrationSyncRow | undefined;
      if (settings === undefined || sync === undefined) {
        throw new Error("Integration singleton rows are missing.");
      }
      return {
        lastAnnouncementAt: sync.last_announcement_at,
        lastAnnouncementCount: sync.last_announcement_count,
        lastSyncAt: sync.last_sync_at,
        settings: IntegrationSettingsSchema.parse({
          privacyMode: settings.privacy_mode,
          quietEndMinutes: settings.quiet_end_minutes,
          quietHoursEnabled: settings.quiet_hours_enabled === 1,
          quietStartMinutes: settings.quiet_start_minutes,
          settingsVersion: settings.settings_version,
        }),
      };
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.integration_state_invalid",
        "Persisted integration state failed validation.",
        error,
      );
    }
  }

  saveIntegrationSettings(
    settings: IntegrationSettings,
    expectedVersion: number,
  ): void {
    const validated = IntegrationSettingsSchema.parse(settings);
    try {
      const result = this.database.prepare(
        `UPDATE integration_settings
            SET privacy_mode = ?, quiet_hours_enabled = ?, quiet_start_minutes = ?,
                quiet_end_minutes = ?, settings_version = ?
          WHERE id = 1 AND settings_version = ?`,
      ).run(
        validated.privacyMode,
        validated.quietHoursEnabled ? 1 : 0,
        validated.quietStartMinutes,
        validated.quietEndMinutes,
        validated.settingsVersion,
        expectedVersion,
      );
      if (Number(result.changes) !== 1) {
        throw new Error("Integration settings changed in another window.");
      }
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.integration_settings_failed",
        "Integration settings could not be saved.",
        error,
      );
    }
  }

  recordCompletedTaskReward(input: {
    dailyCap: number;
    dailyEnd: number;
    dailyStart: number;
    rewardPerTask: number;
    signalKey: string;
    completedAt: number;
  }): { amount: number; duplicate: boolean } {
    if (!input.signalKey.trim() || input.completedAt < 0 || input.dailyStart < 0 || input.dailyEnd <= input.dailyStart || input.rewardPerTask < 0 || input.dailyCap < 0) {
      throw new PersistenceError("database.productivity_reward_invalid", "The productivity reward request was invalid.");
    }
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const prior = this.database.prepare(
        "SELECT amount FROM productivity_reward WHERE signal_key = ?",
      ).get(input.signalKey) as { amount: number } | undefined;
      if (prior !== undefined) {
        this.database.exec("COMMIT");
        return { amount: prior.amount, duplicate: true };
      }
      const row = this.database.prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM productivity_reward WHERE granted_at >= ? AND granted_at < ?",
      ).get(input.dailyStart, input.dailyEnd) as { total: number };
      const amount = Math.min(input.rewardPerTask, Math.max(0, input.dailyCap - row.total));
      this.database.prepare(
        "INSERT INTO productivity_reward (signal_key, completed_at, granted_at, amount) VALUES (?, ?, ?, ?)",
      ).run(input.signalKey, input.completedAt, Math.max(input.dailyStart, input.completedAt), amount);
      this.database.exec("COMMIT");
      return { amount, duplicate: false };
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      throw this.wrapAndLog("database.productivity_reward_failed", "The productivity reward could not be recorded.", error);
    }
  }

  loadProductivityRewardsSince(startAt: number): number {
    try {
      const row = this.database.prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM productivity_reward WHERE granted_at >= ?",
      ).get(startAt) as { total: number };
      return row.total;
    } catch (error: unknown) {
      throw this.wrapAndLog("database.productivity_reward_load_failed", "Productivity rewards could not be loaded.", error);
    }
  }

  recordDetectedGmailMessages(
    messages: readonly GmailMessageReference[],
  ): number {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const insert = this.database.prepare(
        `INSERT OR IGNORE INTO gmail_message_detection
           (message_id, thread_id, detected_at, announced_at)
         VALUES (?, ?, ?, NULL)`,
      );
      let inserted = 0;
      for (const message of messages) {
        inserted += Number(insert.run(
          message.messageId,
          message.threadId,
          message.detectedAt,
        ).changes);
      }
      this.database.exec("COMMIT");
      return inserted;
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      throw this.wrapAndLog(
        "database.gmail_detection_failed",
        "Gmail message identifiers could not be recorded.",
        error,
      );
    }
  }

  loadPendingGmailMessages(limit: number): GmailMessageReference[] {
    try {
      const bounded = Math.max(1, Math.min(500, Math.trunc(limit)));
      const rows = this.database.prepare(
        `SELECT message_id, thread_id, detected_at
           FROM gmail_message_detection
          WHERE announced_at IS NULL
          ORDER BY detected_at ASC, message_id ASC
          LIMIT ?`,
      ).all(bounded) as unknown as GmailMessageRow[];
      return rows.map((row) => ({
        detectedAt: row.detected_at,
        messageId: row.message_id,
        threadId: row.thread_id,
      }));
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.gmail_pending_failed",
        "Pending Gmail identifiers could not be loaded.",
        error,
      );
    }
  }

  markGmailMessagesAnnounced(
    messageIds: readonly string[],
    announcedAt: number,
  ): void {
    if (messageIds.length === 0) return;
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const update = this.database.prepare(
        `UPDATE gmail_message_detection
            SET announced_at = ?
          WHERE message_id = ? AND announced_at IS NULL`,
      );
      let changed = 0;
      for (const messageId of messageIds) {
        changed += Number(update.run(announcedAt, messageId).changes);
      }
      if (changed !== messageIds.length) {
        throw new Error("One or more Gmail messages were already announced.");
      }
      this.database.prepare(
        `UPDATE integration_sync_state
            SET last_announcement_at = ?, last_announcement_count = ?
          WHERE id = 1`,
      ).run(announcedAt, messageIds.length);
      this.database.exec("COMMIT");
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      throw this.wrapAndLog(
        "database.gmail_announcement_failed",
        "Gmail announcement state could not be saved.",
        error,
      );
    }
  }

  saveIntegrationSync(syncAt: number): void {
    try {
      this.database.prepare(
        "UPDATE integration_sync_state SET last_sync_at = ? WHERE id = 1",
      ).run(syncAt);
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.integration_sync_failed",
        "Integration synchronization state could not be saved.",
        error,
      );
    }
  }

  loadCharacterRegistry(): CharacterRegistryRecord {
    try {
      const selection = this.database
        .prepare("SELECT active_pack_id FROM character_selection WHERE id = 1")
        .get() as { active_pack_id: string } | undefined;
      if (selection === undefined) {
        throw new Error("The character selection singleton is missing.");
      }
      const rows = this.database
        .prepare(
          `SELECT pack_id, version, manifest_json, archive_sha256, installed_at
             FROM installed_character_pack
            ORDER BY installed_at, pack_id`,
        )
        .all() as unknown as CharacterPackRow[];
      return {
        activePackId: selection.active_pack_id,
        packs: rows.map((row) => {
          const manifest = CharacterPackManifestSchema.parse(
            JSON.parse(row.manifest_json),
          );
          if (manifest.id !== row.pack_id || manifest.version !== row.version) {
            throw new Error("Stored character identity does not match its manifest.");
          }
          return {
            archiveSha256: row.archive_sha256,
            installedAt: row.installed_at,
            manifest,
          } as InstalledCharacterPackRecord;
        }),
      };
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.character_registry_invalid",
        "Persisted character-pack metadata failed validation.",
        error,
      );
    }
  }

  saveInstalledCharacter(
    pack: InstalledCharacterPackRecord,
    event: MeaningfulEvent,
  ): void {
    const manifest = CharacterPackManifestSchema.parse(pack.manifest);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.prepare(
        `INSERT INTO installed_character_pack (
           pack_id, version, manifest_json, archive_sha256, installed_at
         ) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(pack_id) DO UPDATE SET
           version = excluded.version,
           manifest_json = excluded.manifest_json,
           archive_sha256 = excluded.archive_sha256,
           installed_at = excluded.installed_at`,
      ).run(
        manifest.id,
        manifest.version,
        JSON.stringify(manifest),
        pack.archiveSha256,
        pack.installedAt,
      );
      this.insertEvent(event);
      this.database.exec("COMMIT");
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      throw this.wrapAndLog(
        "database.character_install_failed",
        "Character-pack metadata could not be installed transactionally.",
        error,
      );
    }
  }

  setActiveCharacter(packId: string, event: MeaningfulEvent): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.prepare(
        "UPDATE character_selection SET active_pack_id = ? WHERE id = 1",
      ).run(packId);
      this.insertEvent(event);
      this.database.exec("COMMIT");
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      throw this.wrapAndLog(
        "database.character_selection_failed",
        "The active character could not be saved transactionally.",
        error,
      );
    }
  }

  removeInstalledCharacter(packId: string, event: MeaningfulEvent): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = this.database.prepare(
        "DELETE FROM installed_character_pack WHERE pack_id = ?",
      ).run(packId);
      if (Number(result.changes) !== 1) {
        throw new Error("The installed character pack does not exist.");
      }
      this.insertEvent(event);
      this.database.exec("COMMIT");
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      throw this.wrapAndLog(
        "database.character_remove_failed",
        "Character-pack metadata could not be removed transactionally.",
        error,
      );
    }
  }

  loadActivityPage(
    before: ActivityCursor | undefined,
    limit: number,
  ): ActivityPage {
    try {
      const boundedLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
      const rows = (before === undefined
        ? this.database
            .prepare(
              `SELECT event_id, occurred_at, type, summary, details_json, pet_id, retention
                 FROM meaningful_event
                ORDER BY occurred_at DESC, event_id DESC
                LIMIT ?`,
            )
            .all(boundedLimit + 1)
        : this.database
            .prepare(
              `SELECT event_id, occurred_at, type, summary, details_json, pet_id, retention
                 FROM meaningful_event
                WHERE occurred_at < ? OR (occurred_at = ? AND event_id < ?)
                ORDER BY occurred_at DESC, event_id DESC
                LIMIT ?`,
            )
            .all(
              before.occurredAt,
              before.occurredAt,
              before.eventId,
              boundedLimit + 1,
            )) as unknown as EventRow[];
      const hasMore = rows.length > boundedLimit;
      const events = rows.slice(0, boundedLimit).map((row) => {
        const candidate = {
          details: JSON.parse(row.details_json),
          eventId: row.event_id,
          occurredAt: row.occurred_at,
          retention: row.retention,
          summary: row.summary,
          type: row.type,
          ...(row.pet_id === null ? {} : { petId: row.pet_id }),
        };
        return MeaningfulEventSchema.parse(candidate) as MeaningfulEvent;
      });
      const last = events.at(-1);
      return {
        events,
        nextCursor:
          hasMore && last !== undefined
            ? { eventId: last.eventId, occurredAt: last.occurredAt }
            : null,
      };
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.activity_invalid",
        "Persisted activity history failed validation.",
        error,
      );
    }
  }

  loadMemoryPage(
    before: MemoryCursor | undefined,
    limit: number,
  ): MemoryPage {
    try {
      const boundedLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
      const rows = (before === undefined
        ? this.database
            .prepare(
              `SELECT memory_id, occurred_at, pet_id, category, title, description
                 FROM life_memory
                ORDER BY occurred_at DESC, memory_id DESC
                LIMIT ?`,
            )
            .all(boundedLimit + 1)
        : this.database
            .prepare(
              `SELECT memory_id, occurred_at, pet_id, category, title, description
                 FROM life_memory
                WHERE occurred_at < ? OR (occurred_at = ? AND memory_id < ?)
                ORDER BY occurred_at DESC, memory_id DESC
                LIMIT ?`,
            )
            .all(
              before.occurredAt,
              before.occurredAt,
              before.memoryId,
              boundedLimit + 1,
            )) as unknown as MemoryRow[];
      const hasMore = rows.length > boundedLimit;
      const memories = rows.slice(0, boundedLimit).map((row) =>
        MemoryEntrySchema.parse({
          category: row.category,
          description: row.description,
          memoryId: row.memory_id,
          occurredAt: row.occurred_at,
          petId: row.pet_id,
          title: row.title,
        }) as MemoryEntry,
      );
      const last = memories.at(-1);
      return {
        memories,
        nextCursor:
          hasMore && last !== undefined
            ? { memoryId: last.memoryId, occurredAt: last.occurredAt }
            : null,
      };
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.memory_invalid",
        "Persisted life memories failed validation.",
        error,
      );
    }
  }

  save(
    record: PersistedPetRecord,
    events: readonly MeaningfulEvent[] = [],
    memories: readonly MemoryEntry[] = [],
  ): void {
    const validated = PersistedPetRecordSchema.parse(record);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database
        .prepare(
          `INSERT INTO pet_runtime (
             id, state_json, position_x, position_y, saved_at, clean_exit
           ) VALUES (1, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             state_json = excluded.state_json,
             position_x = excluded.position_x,
             position_y = excluded.position_y,
             saved_at = excluded.saved_at,
             clean_exit = excluded.clean_exit`,
        )
        .run(
          JSON.stringify(validated.state),
          validated.position.x,
          validated.position.y,
          validated.savedAt,
          validated.cleanExit ? 1 : 0,
        );
      for (const event of events) this.insertEvent(event);
      for (const memory of memories) this.insertMemory(memory);
      this.database.exec("COMMIT");
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      const wrapped = new PersistenceError(
        "database.save_failed",
        "Pet state could not be saved transactionally.",
        { cause: error },
      );
      this.logger.write("error", wrapped.eventCode, wrapped.message, {
        cause: error instanceof Error ? error.message : String(error),
      });
      throw wrapped;
    }
  }

  saveHomeLayout(
    layout: HomeLayout,
    expectedVersion: number | null,
    event?: MeaningfulEvent,
  ): void {
    const validated = assertValidHomeLayout(HomeLayoutSchema.parse(layout));
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const row = this.database
        .prepare("SELECT layout_version FROM home_layout WHERE id = 1")
        .get() as Pick<HomeLayoutRow, "layout_version"> | undefined;
      const persistedVersion = row?.layout_version ?? null;
      if (persistedVersion !== expectedVersion) {
        throw new PersistenceError(
          "home.layout_conflict",
          "The home layout changed before this save could be applied.",
        );
      }

      this.database
        .prepare(
          `INSERT INTO home_layout (id, layout_json, layout_version)
           VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             layout_json = excluded.layout_json,
             layout_version = excluded.layout_version`,
        )
        .run(JSON.stringify(validated), validated.layoutVersion);
      if (event !== undefined) {
        this.insertEvent(event);
      }
      this.database.exec("COMMIT");
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      const wrapped =
        error instanceof PersistenceError
          ? error
          : new PersistenceError(
              "database.home_layout_save_failed",
              "The home layout could not be saved transactionally.",
              { cause: error },
            );
      this.logger.write("error", wrapped.eventCode, wrapped.message, {
        cause: error instanceof Error ? error.message : String(error),
      });
      throw wrapped;
    }
  }

  appendEvent(event: MeaningfulEvent): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.insertEvent(event);
      this.database.exec("COMMIT");
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      throw this.wrapAndLog(
        "database.activity_save_failed",
        "The activity event could not be saved transactionally.",
        error,
      );
    }
  }

  saveSettings(
    settings: AppSettings,
    expectedVersion: number,
    event: MeaningfulEvent,
    pruneOlderThan?: number,
  ): void {
    const validated = AppSettingsSchema.parse(settings);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const row = this.database
        .prepare("SELECT settings_version FROM app_settings WHERE id = 1")
        .get() as Pick<SettingsRow, "settings_version"> | undefined;
      if (row?.settings_version !== expectedVersion) {
        throw new PersistenceError(
          "settings.version_conflict",
          "Settings changed before this update could be applied.",
        );
      }
      this.database
        .prepare(
          `UPDATE app_settings
              SET care_intensity = ?, always_on_top = ?, autonomy_mode = ?,
                  autonomy_reserve = ?, offline_autonomy_enabled = ?,
                  offline_reward_multiplier = ?, activity_retention = ?,
                  click_through = ?, onboarding_complete = ?, pet_name = ?,
                  quiet_mode = ?, reduced_motion = ?, settings_version = ?
            WHERE id = 1`,
        )
        .run(
          validated.careIntensity,
          validated.alwaysOnTop ? 1 : 0,
          validated.autonomyMode,
          validated.autonomyReserve,
          validated.offlineAutonomyEnabled ? 1 : 0,
          validated.offlineRewardMultiplier,
          validated.activityRetention,
          validated.clickThrough ? 1 : 0,
          validated.onboardingComplete ? 1 : 0,
          validated.petName,
          validated.quietMode ? 1 : 0,
          validated.reducedMotion ? 1 : 0,
          validated.settingsVersion,
        );
      this.insertEvent(event);
      if (pruneOlderThan !== undefined) {
        this.database
          .prepare("DELETE FROM meaningful_event WHERE occurred_at < ?")
          .run(pruneOlderThan);
      }
      this.database.exec("COMMIT");
    } catch (error: unknown) {
      this.database.exec("ROLLBACK");
      const wrapped =
        error instanceof PersistenceError
          ? error
          : this.wrapAndLog(
              "database.settings_save_failed",
              "Settings could not be saved transactionally.",
              error,
            );
      if (wrapped === error) {
        this.logger.write("warning", wrapped.eventCode, wrapped.message);
      }
      throw wrapped;
    }
  }

  pruneActivity(olderThan: number): number {
    try {
      const result = this.database
        .prepare("DELETE FROM meaningful_event WHERE occurred_at < ?")
        .run(olderThan);
      return Number(result.changes);
    } catch (error: unknown) {
      throw this.wrapAndLog(
        "database.activity_prune_failed",
        "Expired activity events could not be pruned.",
        error,
      );
    }
  }

  private insertEvent(event: MeaningfulEvent): void {
    const validated = MeaningfulEventSchema.parse(event);
    this.database
      .prepare(
        `INSERT INTO meaningful_event (
           event_id, occurred_at, type, summary, details_json, pet_id, retention
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        validated.eventId,
        validated.occurredAt,
        validated.type,
        validated.summary,
        JSON.stringify(validated.details),
        validated.petId ?? null,
        validated.retention,
      );
  }

  private insertMemory(memory: MemoryEntry): void {
    const validated = MemoryEntrySchema.parse(memory);
    this.database
      .prepare(
        `INSERT INTO life_memory (
           memory_id, occurred_at, pet_id, category, title, description
         ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        validated.memoryId,
        validated.occurredAt,
        validated.petId,
        validated.category,
        validated.title,
        validated.description,
      );
  }

  private wrapAndLog(
    eventCode: string,
    message: string,
    error: unknown,
  ): PersistenceError {
    const wrapped = new PersistenceError(eventCode, message, { cause: error });
    this.logger.write("error", wrapped.eventCode, wrapped.message, {
      cause: error instanceof Error ? error.message : String(error),
    });
    return wrapped;
  }

  private static assertHealthy(database: DatabaseSync): void {
    const row = database.prepare("PRAGMA integrity_check").get() as
      | PragmaRow
      | undefined;
    if (row?.integrity_check !== "ok") {
      throw new PersistenceError(
        "database.integrity_failed",
        "The local database failed its integrity check.",
      );
    }
  }

  private static createVerifiedBackup(
    paths: SqliteRepositoryPaths,
    logger: DiagnosticLogger,
  ): void {
    const temporaryBackupPath = `${paths.backupPath}.tmp`;
    rmSync(temporaryBackupPath, { force: true });

    try {
      copyFileSync(paths.databasePath, temporaryBackupPath);
      const backup = new DatabaseSync(temporaryBackupPath, { readOnly: true });
      try {
        SqlitePetRepository.assertHealthy(backup);
      } finally {
        backup.close();
      }
      copyFileSync(temporaryBackupPath, paths.backupPath);
      logger.write(
        "info",
        "database.backup_created",
        "A verified pre-migration database backup was created.",
      );
    } catch (error: unknown) {
      throw new PersistenceError(
        "database.backup_failed",
        "A verified pre-migration backup could not be created.",
        { cause: error },
      );
    } finally {
      rmSync(temporaryBackupPath, { force: true });
    }
  }

  private static migrate(database: DatabaseSync, fromVersion: number): void {
    database.exec("BEGIN IMMEDIATE");
    try {
      if (fromVersion < 1) {
        database.exec(`
          CREATE TABLE pet_runtime (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            state_json TEXT NOT NULL,
            position_x REAL NOT NULL,
            position_y REAL NOT NULL,
            saved_at INTEGER NOT NULL CHECK (saved_at >= 0),
            clean_exit INTEGER NOT NULL CHECK (clean_exit IN (0, 1))
          ) STRICT;
        `);
      }
      if (fromVersion < 2) {
        database.exec(`
          CREATE TABLE home_layout (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            layout_json TEXT NOT NULL,
            layout_version INTEGER NOT NULL CHECK (layout_version >= 0)
          ) STRICT;
        `);
      }
      if (fromVersion < 3) {
        database.exec(`
          CREATE TABLE app_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            care_intensity TEXT NOT NULL,
            always_on_top INTEGER NOT NULL CHECK (always_on_top IN (0, 1)),
            activity_retention TEXT NOT NULL,
            settings_version INTEGER NOT NULL CHECK (settings_version >= 0)
          ) STRICT;
          CREATE TABLE meaningful_event (
            event_id TEXT PRIMARY KEY,
            occurred_at INTEGER NOT NULL CHECK (occurred_at >= 0),
            type TEXT NOT NULL,
            summary TEXT NOT NULL,
            details_json TEXT NOT NULL,
            pet_id TEXT,
            retention TEXT NOT NULL
          ) STRICT;
          CREATE INDEX meaningful_event_chronology
            ON meaningful_event (occurred_at DESC, event_id DESC);
        `);
        database
          .prepare(
            `INSERT INTO app_settings (
               id, care_intensity, always_on_top, activity_retention, settings_version
             ) VALUES (1, ?, ?, ?, ?)`,
          )
          .run(
            DEFAULT_APP_SETTINGS.careIntensity,
            DEFAULT_APP_SETTINGS.alwaysOnTop ? 1 : 0,
            DEFAULT_APP_SETTINGS.activityRetention,
            DEFAULT_APP_SETTINGS.settingsVersion,
          );
      }
      if (fromVersion < 4) {
        // Career state is schema-controlled JSON inside pet_runtime. Bumping the
        // database version still guarantees a verified pre-migration backup.
      }
      if (fromVersion < 5) {
        database.exec(`
          CREATE TABLE life_memory (
            memory_id TEXT PRIMARY KEY,
            occurred_at INTEGER NOT NULL CHECK (occurred_at >= 0),
            pet_id TEXT NOT NULL,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL
          ) STRICT;
          CREATE INDEX life_memory_chronology
            ON life_memory (occurred_at DESC, memory_id DESC);
        `);
      }
      if (fromVersion < 6) {
        // Household, inventory, and care state remain schema-controlled JSON
        // inside pet_runtime. The version bump creates a verified backup before
        // legacy wallet state is normalized into the household object.
      }
      if (fromVersion < 7) {
        // Relationship state remains schema-controlled JSON inside pet_runtime.
        // The version bump guarantees a verified backup before legacy saves
        // receive Affection, Bond, cooldown, cap, and milestone defaults.
      }
      if (fromVersion < 8) {
        // Burnout exposure and recurrence protection remain schema-controlled
        // JSON inside pet_runtime. Legacy saves receive neutral defaults.
      }
      if (fromVersion < 9) {
        // Personal Growth remains schema-controlled JSON inside pet_runtime.
        // Legacy saves receive zero General XP and retain all prior progress.
      }
      if (fromVersion < 10) {
        database.exec(`
          ALTER TABLE app_settings
            ADD COLUMN autonomy_mode TEXT NOT NULL DEFAULT 'manual';
          ALTER TABLE app_settings
            ADD COLUMN autonomy_reserve INTEGER NOT NULL DEFAULT 10
              CHECK (autonomy_reserve BETWEEN 0 AND 1000);
        `);
      }
      if (fromVersion < 11) {
        database.exec(`
          ALTER TABLE app_settings
            ADD COLUMN offline_autonomy_enabled INTEGER NOT NULL DEFAULT 0
              CHECK (offline_autonomy_enabled IN (0, 1));
          ALTER TABLE app_settings
            ADD COLUMN offline_reward_multiplier REAL NOT NULL DEFAULT 0.5
              CHECK (offline_reward_multiplier IN (0, 0.25, 0.5, 0.75, 1));
        `);
      }
      if (fromVersion < 12) {
        database.exec(`
          CREATE TABLE installed_character_pack (
            pack_id TEXT PRIMARY KEY,
            version TEXT NOT NULL,
            manifest_json TEXT NOT NULL,
            archive_sha256 TEXT NOT NULL,
            installed_at INTEGER NOT NULL CHECK (installed_at >= 0)
          ) STRICT;
          CREATE TABLE character_selection (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            active_pack_id TEXT NOT NULL
          ) STRICT;
          INSERT INTO character_selection (id, active_pack_id)
          VALUES (1, 'core:prototype-cat');
        `);
      }
      if (fromVersion < 13) {
        database.exec(`
          CREATE TABLE integration_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            privacy_mode TEXT NOT NULL,
            quiet_hours_enabled INTEGER NOT NULL CHECK (quiet_hours_enabled IN (0, 1)),
            quiet_start_minutes INTEGER NOT NULL CHECK (quiet_start_minutes BETWEEN 0 AND 1439),
            quiet_end_minutes INTEGER NOT NULL CHECK (quiet_end_minutes BETWEEN 0 AND 1439),
            settings_version INTEGER NOT NULL CHECK (settings_version >= 0),
            CHECK (quiet_start_minutes <> quiet_end_minutes)
          ) STRICT;
          CREATE TABLE integration_sync_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            last_sync_at INTEGER CHECK (last_sync_at IS NULL OR last_sync_at >= 0),
            last_announcement_at INTEGER CHECK (last_announcement_at IS NULL OR last_announcement_at >= 0),
            last_announcement_count INTEGER NOT NULL DEFAULT 0 CHECK (last_announcement_count >= 0)
          ) STRICT;
          CREATE TABLE gmail_message_detection (
            message_id TEXT PRIMARY KEY,
            thread_id TEXT NOT NULL,
            detected_at INTEGER NOT NULL CHECK (detected_at >= 0),
            announced_at INTEGER CHECK (announced_at IS NULL OR announced_at >= 0)
          ) STRICT;
          CREATE INDEX gmail_message_pending
            ON gmail_message_detection (announced_at, detected_at, message_id);
        `);
        database.prepare(
          `INSERT INTO integration_settings (
             id, privacy_mode, quiet_hours_enabled, quiet_start_minutes,
             quiet_end_minutes, settings_version
           ) VALUES (1, ?, ?, ?, ?, ?)`,
        ).run(
          DEFAULT_INTEGRATION_SETTINGS.privacyMode,
          DEFAULT_INTEGRATION_SETTINGS.quietHoursEnabled ? 1 : 0,
          DEFAULT_INTEGRATION_SETTINGS.quietStartMinutes,
          DEFAULT_INTEGRATION_SETTINGS.quietEndMinutes,
          DEFAULT_INTEGRATION_SETTINGS.settingsVersion,
        );
        database.exec(`
          INSERT INTO integration_sync_state (
            id, last_sync_at, last_announcement_at, last_announcement_count
          ) VALUES (1, NULL, NULL, 0);
        `);
      }
      if (fromVersion < 14) {
        database.exec(`
          ALTER TABLE app_settings
            ADD COLUMN click_through INTEGER NOT NULL DEFAULT 0
              CHECK (click_through IN (0, 1));
          ALTER TABLE app_settings
            ADD COLUMN onboarding_complete INTEGER NOT NULL DEFAULT 0
              CHECK (onboarding_complete IN (0, 1));
          ALTER TABLE app_settings
            ADD COLUMN pet_name TEXT NOT NULL DEFAULT '';
          ALTER TABLE app_settings
            ADD COLUMN quiet_mode INTEGER NOT NULL DEFAULT 0
              CHECK (quiet_mode IN (0, 1));
          ALTER TABLE app_settings
            ADD COLUMN reduced_motion INTEGER NOT NULL DEFAULT 0
              CHECK (reduced_motion IN (0, 1));
          UPDATE app_settings
             SET onboarding_complete = CASE
                   WHEN EXISTS (SELECT 1 FROM pet_runtime WHERE id = 1) THEN 1
                   ELSE 0
                 END,
                 pet_name = CASE
                   WHEN EXISTS (SELECT 1 FROM pet_runtime WHERE id = 1) THEN 'Pet'
                   ELSE ''
                 END
           WHERE id = 1;
        `);
      }
      if (fromVersion < 15) {
        database.exec(`
          CREATE TABLE productivity_reward (
            signal_key TEXT PRIMARY KEY,
            completed_at INTEGER NOT NULL CHECK (completed_at >= 0),
            granted_at INTEGER NOT NULL CHECK (granted_at >= 0),
            amount REAL NOT NULL CHECK (amount >= 0)
          ) STRICT;
          CREATE INDEX productivity_reward_day ON productivity_reward (granted_at);
        `);
      }
      database.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION}`);
      database.exec("COMMIT");
    } catch (error: unknown) {
      database.exec("ROLLBACK");
      throw new PersistenceError(
        "database.migration_failed",
        "The local database migration failed and was rolled back.",
        { cause: error },
      );
    }
  }

  private static openDatabase(path: string): DatabaseSync {
    return new DatabaseSync(path, {
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
      enableForeignKeyConstraints: true,
      timeout: 5_000,
    });
  }

  private static readSchemaVersion(database: DatabaseSync): number {
    const row = database.prepare("PRAGMA user_version").get() as
      | PragmaRow
      | undefined;
    const version = row?.user_version;
    if (typeof version !== "number" || !Number.isInteger(version)) {
      throw new PersistenceError(
        "database.schema_invalid",
        "The local database schema version is invalid.",
      );
    }
    return version;
  }
}
