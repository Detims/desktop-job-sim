import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  screen,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import { dirname, extname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  SaveHomeLayoutCommandSchema,
} from "../shared/home-contracts.js";
import {
  CommerceTabSchema,
  ManagementTabSchema,
  PetCommandSchema,
  WindowPointSchema,
  type CommerceTab,
  type ManagementTab,
  type PetPatch,
  type WindowPoint,
} from "../shared/contracts.js";
import { IPC_CHANNELS } from "../shared/ipc-channels.js";
import {
  IntegrationCommandSchema,
  MailNotificationIdSchema,
} from "../shared/integration-contracts.js";
import type {
  IntegrationSnapshot,
  MailNotification,
} from "../shared/integration-types.js";
import {
  ActivityPageRequestSchema,
  CompleteOnboardingCommandSchema,
  UpdateSettingsCommandSchema,
} from "../shared/settings-activity-contracts.js";
import {
  CharacterCommandSchema,
} from "../shared/character-contracts.js";
import type {
  CharacterLibrarySnapshot,
  CharacterVisual,
} from "../shared/character-types.js";
import { MemoryPageRequestSchema } from "../shared/memory-contracts.js";
import {
  ACTIVITY_RETENTION_MS,
  CARE_INTENSITY_MULTIPLIERS,
  type AppSettings,
  type MeaningfulEvent,
  type MeaningfulEventDraft,
} from "../shared/settings-activity-types.js";
import type { PetState } from "../shared/pet-types.js";
import type { OfflineReturnSummary } from "../shared/offline-summary-types.js";
import type { MemoryEntryDraft } from "../shared/memory-types.js";
import { DiagnosticLogger } from "../persistence/diagnostic-logger.js";
import { PersistenceError } from "../persistence/persistence-error.js";
import { PersistenceSession } from "../persistence/persistence-session.js";
import { recoverPetState } from "../persistence/recovery.js";
import { SqlitePetRepository } from "../persistence/sqlite-pet-repository.js";
import { CharacterPackStore } from "../persistence/character-pack-store.js";
import { EncryptedGoogleCredentialVault } from "../persistence/google-credential-vault.js";
import {
  createInitialHomeLayout,
  isHomeFurnitureUnlocked,
} from "../domain/home-layout.js";
import { resolveFurnitureBonuses } from "../domain/furniture-bonuses.js";
import { careerEventDrafts } from "../domain/career.js";
import { createInitialPetState } from "../simulation/pet-simulation.js";
import { HomeLayoutController } from "./home-layout-controller.js";
import { PetController } from "./pet-controller.js";
import { SettingsController } from "./settings-controller.js";
import { CharacterController } from "./character-controller.js";
import { IntegrationController } from "./integration-controller.js";
import { ElectronStringProtector } from "./integrations/electron-string-protector.js";
import { GmailProvider } from "./integrations/gmail-provider.js";
import { CalendarProvider } from "./integrations/calendar-provider.js";
import { GoogleTasksProvider } from "./integrations/google-tasks-provider.js";
import { loadGoogleClientId } from "./integrations/google-config.js";
import { GoogleOAuthClient } from "./integrations/google-oauth-client.js";
import { isSafeGmailTarget } from "../domain/email-notifications.js";
import {
  calculateInitialPetBounds,
  clampPetBoundsToWorkAreas,
  createPetWindowOptions,
  PET_WINDOW_SIZE,
} from "./platform/pet-window.js";

let petWindow: BrowserWindow | null = null;
let managementWindow: BrowserWindow | null = null;
let homeWindow: BrowserWindow | null = null;
let commerceWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let charactersWindow: BrowserWindow | null = null;
let integrationsWindow: BrowserWindow | null = null;
let onboardingWindow: BrowserWindow | null = null;
let dragOffset: WindowPoint | null = null;
let scheduler: NodeJS.Timeout | null = null;
let lastTickAt = performance.now();
let simulationPaused = false;
let petController: PetController | null = null;
let persistenceSession: PersistenceSession | null = null;
let diagnosticLogger: DiagnosticLogger | null = null;
let cleanShutdownSaved = false;
let persistenceFailed = false;
let homeLayoutController: HomeLayoutController | null = null;
let homeIsDirty = false;
let homeCloseConfirmed = false;
let isQuitting = false;
let homeReadyTimeout: NodeJS.Timeout | null = null;
let settingsController: SettingsController | null = null;
let pendingReturnSummary: OfflineReturnSummary | null = null;
let settingsRepository: SqlitePetRepository | null = null;
let characterController: CharacterController | null = null;
let integrationController: IntegrationController | null = null;
let integrationPoller: NodeJS.Timeout | null = null;
let tray: Tray | null = null;

function requirePetController(): PetController {
  if (petController === null) {
    throw new Error("Pet controller is not initialized.");
  }
  return petController;
}

function requireHomeLayoutController(): HomeLayoutController {
  if (homeLayoutController === null) {
    throw new Error("Home layout controller is not initialized.");
  }
  return homeLayoutController;
}

function requireSettingsController(): SettingsController {
  if (settingsController === null) {
    throw new Error("Settings controller is not initialized.");
  }
  return settingsController;
}

function requireCharacterController(): CharacterController {
  if (characterController === null) {
    throw new Error("Character controller is not initialized.");
  }
  return characterController;
}

function requireIntegrationController(): IntegrationController {
  if (integrationController === null) {
    throw new Error("Integration controller is not initialized.");
  }
  return integrationController;
}

function handlePersistenceFailure(error: unknown): void {
  if (persistenceFailed) {
    return;
  }

  persistenceFailed = true;
  simulationPaused = true;
  if (scheduler !== null) {
    clearInterval(scheduler);
    scheduler = null;
  }
  diagnosticLogger?.write(
    "error",
    error instanceof PersistenceError
      ? error.eventCode
      : "persistence.runtime_failed",
    "Persistence failed while the application was running.",
    { cause: error instanceof Error ? error.message : String(error) },
  );
  dialog.showErrorBox(
    "Desktop Pet paused",
    "Pet state could not be saved safely. Simulation has been paused; progress was not reset. Check the local diagnostics before restarting.",
  );
}

function isPetSender(
  event: IpcMainEvent | IpcMainInvokeEvent,
): boolean {
  return petWindow !== null && event.sender === petWindow.webContents;
}

function isPetStateSender(
  event: IpcMainEvent | IpcMainInvokeEvent,
): boolean {
  return (
    isPetSender(event) ||
    (homeWindow !== null && event.sender === homeWindow.webContents) ||
    (managementWindow !== null &&
      event.sender === managementWindow.webContents) ||
    (commerceWindow !== null && event.sender === commerceWindow.webContents)
  );
}

function isHomeSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return homeWindow !== null && event.sender === homeWindow.webContents;
}

function isCharactersSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return charactersWindow !== null && event.sender === charactersWindow.webContents;
}

function isIntegrationsSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return integrationsWindow !== null && event.sender === integrationsWindow.webContents;
}

function publishPatch(patch: PetPatch): void {
  if (petWindow !== null && !petWindow.isDestroyed()) {
    petWindow.webContents.send(IPC_CHANNELS.patch, patch);
  }

  if (managementWindow !== null && !managementWindow.isDestroyed()) {
    managementWindow.webContents.send(IPC_CHANNELS.patch, patch);
  }

  if (homeWindow !== null && !homeWindow.isDestroyed()) {
    homeWindow.webContents.send(IPC_CHANNELS.patch, patch);
  }
  if (commerceWindow !== null && !commerceWindow.isDestroyed()) {
    commerceWindow.webContents.send(IPC_CHANNELS.patch, patch);
  }
}

function publishToPetSurfaces(channel: string, payload: unknown): void {
  for (const window of [petWindow, homeWindow]) {
    if (window !== null && !window.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
  }
}

function publishActivityEvent(event: MeaningfulEvent): void {
  publishToPetSurfaces(IPC_CHANNELS.activityEvent, event);
}

function publishSettings(settings: AppSettings): void {
  publishToPetSurfaces(IPC_CHANNELS.settingsChanged, settings);
  if (settingsWindow !== null && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send(IPC_CHANNELS.settingsChanged, settings);
  }
  if (onboardingWindow !== null && !onboardingWindow.isDestroyed()) {
    onboardingWindow.webContents.send(IPC_CHANNELS.settingsChanged, settings);
  }
}

function updateSettingFromMain(update: Parameters<SettingsController["update"]>[0]["update"]): void {
  try {
    const settings = requireSettingsController().getSnapshot();
    requireSettingsController().update({
      baseVersion: settings.settingsVersion,
      update,
    }, Date.now());
  } catch (error: unknown) {
    if (error instanceof PersistenceError) handlePersistenceFailure(error);
    else diagnosticLogger?.write("warning", "settings.tray_update_failed", "A tray setting could not be applied.", {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
}

function showPetSurface(): void {
  if (homeWindow !== null && !homeWindow.isDestroyed()) {
    homeWindow.show();
    homeWindow.focus();
    return;
  }
  if (petWindow === null || petWindow.isDestroyed()) {
    if (requireSettingsController().getSnapshot().onboardingComplete) petWindow = createPetWindow();
    return;
  }
  petWindow.show();
  petWindow.focus();
}

function refreshTrayMenu(): void {
  if (tray === null || settingsController === null) return;
  const settings = settingsController.getSnapshot();
  const petVisible = petWindow !== null && !petWindow.isDestroyed() && petWindow.isVisible();
  tray.setToolTip(settings.petName.length > 0 ? `${settings.petName} - Desktop Pet` : "Desktop Pet");
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      click: () => {
        if (petVisible) petWindow?.hide();
        else showPetSurface();
        refreshTrayMenu();
      },
      label: petVisible ? "Hide Pet" : "Show Pet",
    },
    { type: "separator" },
    {
      checked: settings.clickThrough,
      click: () => updateSettingFromMain({ clickThrough: !settings.clickThrough, type: "setClickThrough" }),
      label: "Click-through",
      type: "checkbox",
    },
    {
      checked: settings.quietMode,
      click: () => updateSettingFromMain({ quietMode: !settings.quietMode, type: "setQuietMode" }),
      label: "Quiet Mode",
      type: "checkbox",
    },
    {
      checked: settings.alwaysOnTop,
      click: () => updateSettingFromMain({ alwaysOnTop: !settings.alwaysOnTop, type: "setAlwaysOnTop" }),
      label: "Always on Top",
      type: "checkbox",
    },
    { type: "separator" },
    { click: openSettingsWindow, label: "Settings" },
    { click: () => app.quit(), label: "Exit" },
  ]));
}

function createTray(): void {
  if (tray !== null) return;
  const icon = nativeImage.createFromPath(join(
    app.getAppPath(),
    "content/core/characters/prototype-cat/idle.png",
  )).resize({ height: 16, width: 16 });
  tray = new Tray(icon);
  tray.on("double-click", showPetSurface);
  refreshTrayMenu();
}

function publishCharacterChange(change: {
  library: CharacterLibrarySnapshot;
  visual: CharacterVisual;
}): void {
  publishToPetSurfaces(IPC_CHANNELS.characterChanged, change.visual);
  if (charactersWindow !== null && !charactersWindow.isDestroyed()) {
    charactersWindow.webContents.send(
      IPC_CHANNELS.characterLibraryChanged,
      change.library,
    );
  }
}

function publishIntegration(snapshot: IntegrationSnapshot): void {
  if (integrationsWindow !== null && !integrationsWindow.isDestroyed()) {
    integrationsWindow.webContents.send(IPC_CHANNELS.integrationChanged, snapshot);
  }
}

function publishMailNotifications(notifications: MailNotification[]): void {
  publishToPetSurfaces(IPC_CHANNELS.mailNotificationsChanged, notifications);
}

function registerPetIpc(): void {
  ipcMain.on(IPC_CHANNELS.exitApplication, (event) => {
    if (
      managementWindow === null ||
      event.sender !== managementWindow.webContents
    ) {
      return;
    }
    app.quit();
  });

  ipcMain.handle(IPC_CHANNELS.getSettings, (event) => {
    if (
      (settingsWindow === null || event.sender !== settingsWindow.webContents) &&
      (onboardingWindow === null || event.sender !== onboardingWindow.webContents) &&
      !isPetSender(event) && !isHomeSender(event)
    ) {
      throw new Error("Unauthorized settings request.");
    }
    return requireSettingsController().getSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.completeOnboarding, (event, input: unknown) => {
    if (onboardingWindow === null || event.sender !== onboardingWindow.webContents) {
      throw new Error("Unauthorized onboarding update.");
    }
    try {
      return requireSettingsController().completeOnboarding(
        CompleteOnboardingCommandSchema.parse(input),
        Date.now(),
      );
    } catch (error: unknown) {
      if (error instanceof PersistenceError) handlePersistenceFailure(error);
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.getActivityPage, (event, input: unknown) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized activity-history request.");
    }
    try {
      const request = ActivityPageRequestSchema.parse(input);
      return settingsRepository?.loadActivityPage(
        request.before,
        request.limit ?? 100,
      );
    } catch (error: unknown) {
      if (error instanceof PersistenceError) handlePersistenceFailure(error);
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.updateSettings, (event, input: unknown) => {
    if (
      (settingsWindow === null || event.sender !== settingsWindow.webContents)
    ) {
      throw new Error("Unauthorized settings update.");
    }
    try {
      return requireSettingsController().update(
        UpdateSettingsCommandSchema.parse(input),
        Date.now(),
      );
    } catch (error: unknown) {
      if (error instanceof PersistenceError) handlePersistenceFailure(error);
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.getSnapshot, (event) => {
    if (!isPetStateSender(event)) {
      throw new Error("Unauthorized snapshot request.");
    }

    return requirePetController().getSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.getMemoryPage, (event, input: unknown) => {
    if (managementWindow === null || event.sender !== managementWindow.webContents) {
      throw new Error("Unauthorized memory-history request.");
    }
    try {
      const request = MemoryPageRequestSchema.parse(input ?? {});
      return settingsRepository?.loadMemoryPage(
        request.before,
        request.limit ?? 50,
      );
    } catch (error: unknown) {
      if (error instanceof PersistenceError) handlePersistenceFailure(error);
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.command, async (event, input: unknown) => {
    if (!isPetStateSender(event)) {
      throw new Error("Unauthorized pet command.");
    }

    try {
      return await requirePetController().dispatch(
        PetCommandSchema.parse(input),
        Date.now(),
      );
    } catch (error: unknown) {
      if (error instanceof PersistenceError) {
        handlePersistenceFailure(error);
      }
      throw error;
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.openCommerce,
    (event, input: unknown) => {
      if (!isPetSender(event) && !isHomeSender(event)) {
        throw new Error("Unauthorized Commerce-window request.");
      }
      openCommerceWindow(CommerceTabSchema.parse(input));
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.openManagement,
    (event, input: unknown) => {
      if (!isPetSender(event) && !isHomeSender(event)) {
        throw new Error("Unauthorized management-window request.");
      }

      openManagementWindow(ManagementTabSchema.parse(input));
    },
  );

  ipcMain.handle(IPC_CHANNELS.openSettings, (event) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized Settings-window request.");
    }
    openSettingsWindow();
  });

  ipcMain.handle(IPC_CHANNELS.openCharacters, (event) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized Characters-window request.");
    }
    openCharactersWindow();
  });

  ipcMain.handle(IPC_CHANNELS.openIntegrations, (event) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized Integrations-window request.");
    }
    openIntegrationsWindow();
  });

  ipcMain.handle(IPC_CHANNELS.integrationGetSnapshot, (event) => {
    if (!isIntegrationsSender(event)) {
      throw new Error("Unauthorized integration snapshot request.");
    }
    return requireIntegrationController().getSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.integrationCommand, async (event, input: unknown) => {
    if (!isIntegrationsSender(event)) {
      throw new Error("Unauthorized integration command.");
    }
    try {
      return await requireIntegrationController().execute(
        IntegrationCommandSchema.parse(input),
      );
    } catch (error: unknown) {
      if (error instanceof PersistenceError) handlePersistenceFailure(error);
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.mailNotificationsGet, (event) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized mail-notification request.");
    }
    return requireIntegrationController().getNotifications();
  });

  ipcMain.handle(IPC_CHANNELS.mailNotificationDismiss, (event, input: unknown) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized mail-notification dismissal.");
    }
    requireIntegrationController().dismissNotification(
      MailNotificationIdSchema.parse(input),
    );
  });

  ipcMain.handle(IPC_CHANNELS.mailNotificationOpen, async (event, input: unknown) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized mail-notification open request.");
    }
    const target = requireIntegrationController().takeNotificationTarget(
      MailNotificationIdSchema.parse(input),
    );
    if (target !== null && isSafeGmailTarget(target)) {
      await shell.openExternal(target);
    }
  });

  ipcMain.handle(IPC_CHANNELS.characterGetLibrary, (event) => {
    if (!isCharactersSender(event)) {
      throw new Error("Unauthorized character-library request.");
    }
    return requireCharacterController().getLibrary();
  });

  ipcMain.handle(IPC_CHANNELS.characterGetVisual, (event) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized character-visual request.");
    }
    return requireCharacterController().getActiveVisual();
  });

  ipcMain.handle(IPC_CHANNELS.characterSelectImport, async (event) => {
    if (!isCharactersSender(event) || charactersWindow === null) {
      throw new Error("Unauthorized character-import request.");
    }
    const selected = await dialog.showOpenDialog(charactersWindow, {
      filters: [{ extensions: ["zip"], name: "Character pack ZIP" }],
      properties: ["openFile"],
      title: "Choose a character pack",
    });
    if (selected.canceled || selected.filePaths[0] === undefined) return null;
    const archivePath = selected.filePaths[0];
    if (extname(archivePath).toLowerCase() !== ".zip") {
      throw new Error("Character packs must be ZIP files.");
    }
    return requireCharacterController().preview(archivePath);
  });

  ipcMain.handle(IPC_CHANNELS.characterCommand, async (event, input: unknown) => {
    if (!isCharactersSender(event)) {
      throw new Error("Unauthorized character command.");
    }
    const command = CharacterCommandSchema.parse(input);
    try {
      switch (command.type) {
        case "apply":
          return await requireCharacterController().apply(command.packId, Date.now());
        case "install":
          return await requireCharacterController().install(command.previewToken, Date.now());
        case "remove":
          return await requireCharacterController().remove(command.packId, Date.now());
      }
    } catch (error: unknown) {
      if (error instanceof PersistenceError) handlePersistenceFailure(error);
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.getReturnSummary, (event) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized return-summary request.");
    }
    return pendingReturnSummary === null
      ? null
      : structuredClone(pendingReturnSummary);
  });

  ipcMain.handle(IPC_CHANNELS.dismissReturnSummary, (event) => {
    if (!isPetSender(event) && !isHomeSender(event)) {
      throw new Error("Unauthorized return-summary dismissal.");
    }
    pendingReturnSummary = null;
    publishToPetSurfaces(IPC_CHANNELS.returnSummaryChanged, null);
  });

  ipcMain.handle(IPC_CHANNELS.openHome, (event) => {
    if (!isPetSender(event)) {
      throw new Error("Unauthorized Home-window request.");
    }
    openHomeWindow();
  });

  ipcMain.handle(IPC_CHANNELS.getHomeLayout, (event) => {
    if (!isHomeSender(event)) {
      throw new Error("Unauthorized Home-layout request.");
    }
    return requireHomeLayoutController().getSnapshot();
  });

  ipcMain.handle(
    IPC_CHANNELS.saveHomeLayout,
    (event, input: unknown) => {
      if (!isHomeSender(event)) {
        throw new Error("Unauthorized Home-layout save.");
      }
      try {
        const command = SaveHomeLayoutCommandSchema.parse(input);
        const state = requirePetController().getSnapshot().state;
        const locked = command.furniture.find(
          ({ id }) => !isHomeFurnitureUnlocked(state, id),
        );
        if (locked !== undefined) {
          throw new Error("That furniture has not been unlocked by career progress.");
        }
        const snapshot = requireHomeLayoutController().save(
          command,
        );
        requirePetController().setActivityBonuses(
          resolveFurnitureBonuses(snapshot.layout),
        );
        return snapshot;
      } catch (error: unknown) {
        if (
          error instanceof PersistenceError &&
          error.eventCode !== "home.layout_conflict"
        ) {
          handlePersistenceFailure(error);
        }
        throw error;
      }
    },
  );

  ipcMain.on(IPC_CHANNELS.homeDirty, (event, input: unknown) => {
    if (isHomeSender(event) && typeof input === "boolean") {
      homeIsDirty = input;
    }
  });

  ipcMain.on(IPC_CHANNELS.homeReady, (event) => {
    if (!isHomeSender(event) || homeWindow === null) {
      return;
    }
    if (homeReadyTimeout !== null) {
      clearTimeout(homeReadyTimeout);
      homeReadyTimeout = null;
    }
    homeWindow.show();
    homeWindow.focus();
    releaseDesktopPet();
  });

  ipcMain.on(IPC_CHANNELS.requestDesktop, (event) => {
    if (isHomeSender(event)) {
      homeWindow?.close();
    }
  });

  ipcMain.on(IPC_CHANNELS.beginDrag, (event, input: unknown) => {
    if (!isPetSender(event) || petWindow === null) {
      return;
    }

    const point = WindowPointSchema.parse(input);
    const bounds = petWindow.getBounds();
    dragOffset = {
      x: point.x - bounds.x,
      y: point.y - bounds.y,
    };
  });

  ipcMain.on(IPC_CHANNELS.drag, (event, input: unknown) => {
    if (!isPetSender(event) || petWindow === null || dragOffset === null) {
      return;
    }

    const point = WindowPointSchema.parse(input);
    const currentBounds = petWindow.getBounds();
    const nextBounds = clampPetBoundsToWorkAreas(
      {
        ...currentBounds,
        x: Math.round(point.x - dragOffset.x),
        y: Math.round(point.y - dragOffset.y),
      },
      screen.getAllDisplays().map((display) => display.workArea),
    );

    petWindow.setBounds(nextBounds, false);
  });

  ipcMain.on(IPC_CHANNELS.endDrag, (event) => {
    if (isPetSender(event)) {
      dragOffset = null;
      if (petWindow !== null && persistenceSession !== null) {
        const bounds = petWindow.getBounds();
        try {
          persistenceSession.savePosition(
            { x: bounds.x, y: bounds.y },
            requirePetController().getSnapshot().state,
            Date.now(),
          );
        } catch (error: unknown) {
          handlePersistenceFailure(error);
        }
      }
    }
  });
}

function restoreDesktopPet(): void {
  if (isQuitting) return;
  if (petWindow === null || petWindow.isDestroyed()) {
    petWindow = createPetWindow();
  } else {
    petWindow.show();
  }
}

function releaseDesktopPet(): void {
  if (petWindow === null || petWindow.isDestroyed()) return;
  petWindow.destroy();
}

function handleHomeUnavailable(eventCode: string, cause: unknown): void {
  diagnosticLogger?.write(
    "error",
    eventCode,
    "Home became unavailable; the desktop pet was restored.",
    { cause: cause instanceof Error ? cause.message : String(cause) },
  );
  restoreDesktopPet();
}

function secureWindow(
  window: BrowserWindow,
  allowedInitialNavigation?: string,
): void {
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, targetUrl) => {
    const currentUrl = window.webContents.getURL();
    if (
      allowedInitialNavigation !== undefined &&
      targetUrl === allowedInitialNavigation &&
      (currentUrl === "" || currentUrl === "about:blank")
    ) {
      return;
    }
    event.preventDefault();
  });
}

function startScheduler(): void {
  lastTickAt = performance.now();
  scheduler = setInterval(() => {
    const currentTickAt = performance.now();
    const elapsedMs = simulationPaused ? 0 : currentTickAt - lastTickAt;
    lastTickAt = currentTickAt;

    if (elapsedMs > 0) {
      const now = Date.now();
      try {
        const snapshot = requirePetController().tick(elapsedMs, now);
        persistenceSession?.maybeCheckpoint(snapshot.state, now);
      } catch (error: unknown) {
        handlePersistenceFailure(error);
      }
    }
  }, 1000);
}

function settlementEvent(
  state: PetState,
  type: "activity.shutdown_settled" | "activity.sleep_settled",
): MeaningfulEventDraft | undefined {
  if (state.activity === null) return undefined;
  return {
    details: {
      accumulatedMs: state.activity.accumulatedMs,
      activityType: state.activity.type,
      definitionId: state.activity.definitionId,
    },
    petId: state.petId,
    summary:
      type === "activity.shutdown_settled"
        ? `${state.activity.type} settled at shutdown; partial progress kept.`
        : `${state.activity.type} settled for sleep; partial progress kept.`,
    type,
  };
}

function saveCleanShutdown(): void {
  if (
    cleanShutdownSaved ||
    petController === null ||
    persistenceSession === null
  ) {
    return;
  }

  const currentTickAt = performance.now();
  const elapsedMs =
    simulationPaused || persistenceFailed
      ? 0
      : Math.max(0, currentTickAt - lastTickAt);
  const now = Date.now();
  const before = petController.getSnapshot().state;
  const event = settlementEvent(
    before,
    "activity.shutdown_settled",
  );
  const snapshot = petController.settleForCleanShutdown(elapsedMs, now);
  const events = careerEventDrafts(before, snapshot.state);
  if (event !== undefined) events.unshift(event);
  persistenceSession.saveClean(snapshot.state, now, events);
  persistenceSession.close();
  cleanShutdownSaved = true;
  if (scheduler !== null) {
    clearInterval(scheduler);
    scheduler = null;
  }
}

function createPetWindow(): BrowserWindow {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const preloadPath = join(currentDirectory, "../preload/pet.cjs");
  const rendererPath = join(currentDirectory, "../renderer/pet/index.html");
  const initialPosition = persistenceSession?.getPosition();
  const initialBounds =
    initialPosition === undefined
      ? calculateInitialPetBounds(screen.getPrimaryDisplay().workArea)
      : clampPetBoundsToWorkAreas(
          { ...PET_WINDOW_SIZE, ...initialPosition },
          screen.getAllDisplays().map((display) => display.workArea),
        );
  const window = new BrowserWindow(
    createPetWindowOptions(preloadPath, initialBounds),
  );

  window.setAlwaysOnTop(
    requireSettingsController().getSnapshot().alwaysOnTop,
    "floating",
  );
  window.setIgnoreMouseEvents(
    requireSettingsController().getSnapshot().clickThrough,
    { forward: true },
  );
  window.setMenuBarVisibility(false);

  secureWindow(window);
  configureIntegrationChildHost(window);

  window.once("ready-to-show", () => {
    window.show();
    refreshTrayMenu();
  });

  window.on("hide", refreshTrayMenu);

  window.on("closed", () => {
    if (homeReadyTimeout !== null) {
      clearTimeout(homeReadyTimeout);
      homeReadyTimeout = null;
    }
    if (petWindow === window) {
      petWindow = null;
    }
    refreshTrayMenu();
  });

  window.on("session-end", () => {
    try {
      saveCleanShutdown();
    } catch (error: unknown) {
      diagnosticLogger?.write(
        "error",
        "shutdown.session_save_failed",
        "Pet state could not be saved during Windows session shutdown.",
        { cause: error instanceof Error ? error.message : String(error) },
      );
    }
  });

  void window.loadFile(rendererPath);
  return window;
}

function createManagementWindow(initialTab: ManagementTab): BrowserWindow {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const preloadPath = join(
    currentDirectory,
    "../preload/management.cjs",
  );
  const rendererPath = join(
    currentDirectory,
    "../renderer/manage/index.html",
  );
  const window = new BrowserWindow({
    backgroundColor: "#f4f1e8",
    height: 560,
    minHeight: 460,
    minWidth: 620,
    show: false,
    title: "Desktop Pet Management",
    width: 760,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: preloadPath,
      sandbox: true,
      webSecurity: true,
    },
  });

  window.setMenuBarVisibility(false);
  secureWindow(window);

  window.webContents.once("did-finish-load", () => {
    window.webContents.send(IPC_CHANNELS.managementTab, initialTab);
  });

  window.once("ready-to-show", () => {
    window.show();
  });

  window.on("closed", () => {
    if (managementWindow === window) {
      managementWindow = null;
    }
  });

  void window.loadFile(rendererPath);
  return window;
}

function createCommerceWindow(initialTab: CommerceTab): BrowserWindow {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const window = new BrowserWindow({
    backgroundColor: "#f4f1e8",
    height: 590,
    minHeight: 460,
    minWidth: 560,
    show: false,
    title: "Desktop Pet Shop & Inventory",
    width: 680,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(currentDirectory, "../preload/commerce.cjs"),
      sandbox: true,
      webSecurity: true,
    },
  });

  window.setMenuBarVisibility(false);
  secureWindow(window);
  window.webContents.once("did-finish-load", () => {
    window.webContents.send(IPC_CHANNELS.commerceTab, initialTab);
  });
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    if (commerceWindow === window) commerceWindow = null;
  });
  void window.loadFile(
    join(currentDirectory, "../renderer/commerce/index.html"),
  );
  return window;
}

function createSettingsWindow(): BrowserWindow {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const window = new BrowserWindow({
    backgroundColor: "#f4f1e8",
    height: 510,
    minHeight: 430,
    minWidth: 500,
    show: false,
    title: "Desktop Pet Settings",
    width: 600,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(currentDirectory, "../preload/settings.cjs"),
      sandbox: true,
      webSecurity: true,
    },
  });

  window.setMenuBarVisibility(false);
  secureWindow(window);
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    if (settingsWindow === window) settingsWindow = null;
  });
  void window.loadFile(
    join(currentDirectory, "../renderer/settings/index.html"),
  );
  return window;
}

function createOnboardingWindow(): BrowserWindow {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const window = new BrowserWindow({
    backgroundColor: "#f4f1e8",
    closable: false,
    height: 650,
    maximizable: false,
    minHeight: 650,
    minWidth: 700,
    resizable: false,
    show: false,
    title: "Welcome to Desktop Pet",
    width: 700,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(currentDirectory, "../preload/settings.cjs"),
      sandbox: true,
      webSecurity: true,
    },
  });
  window.setMenuBarVisibility(false);
  secureWindow(window);
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    if (onboardingWindow === window) onboardingWindow = null;
  });
  void window.loadFile(join(currentDirectory, "../renderer/onboarding/index.html"));
  return window;
}

function createCharactersWindow(): BrowserWindow {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const window = new BrowserWindow({
    backgroundColor: "#f4f1e8",
    height: 620,
    minHeight: 500,
    minWidth: 620,
    show: false,
    title: "Desktop Pet Characters",
    width: 780,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(currentDirectory, "../preload/characters.cjs"),
      sandbox: true,
      webSecurity: true,
    },
  });

  window.setMenuBarVisibility(false);
  secureWindow(window);
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    if (charactersWindow === window) charactersWindow = null;
  });
  void window.loadFile(
    join(currentDirectory, "../renderer/characters/index.html"),
  );
  return window;
}

function configureIntegrationChildHost(host: BrowserWindow): void {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const rendererPath = join(currentDirectory, "../renderer/integrations/index.html");
  const rendererUrl = pathToFileURL(rendererPath).toString();
  host.webContents.setWindowOpenHandler(({ frameName, url }) => {
    if (frameName !== "desktop-pet-integrations" || url !== rendererUrl) {
      return { action: "deny" };
    }
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        backgroundColor: "#f4f1e8",
        height: 600,
        minHeight: 480,
        minWidth: 560,
        title: "Desktop Pet Integrations",
        width: 700,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          preload: join(currentDirectory, "../preload/integrations.cjs"),
          sandbox: true,
          webSecurity: true,
        },
      },
    };
  });
  host.webContents.on("did-create-window", (child, details) => {
    if (
      details.frameName !== "desktop-pet-integrations" ||
      details.url !== rendererUrl
    ) {
      child.destroy();
      return;
    }
    integrationsWindow = child;
    child.setMenuBarVisibility(false);
    secureWindow(child, rendererUrl);
    child.on("closed", () => {
      if (integrationsWindow === child) integrationsWindow = null;
    });
  });
}

function createHomeWindow(): BrowserWindow {
  const currentDirectory = dirname(fileURLToPath(import.meta.url));
  const preloadPath = join(currentDirectory, "../preload/home.cjs");
  const rendererPath = join(currentDirectory, "../renderer/home/index.html");
  const window = new BrowserWindow({
    backgroundColor: "#241f2e",
    height: 720,
    minHeight: 620,
    minWidth: 820,
    show: false,
    title: "Desktop Pet Home",
    width: 980,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: preloadPath,
      sandbox: true,
      webSecurity: true,
    },
  });

  homeIsDirty = false;
  homeCloseConfirmed = false;
  window.setMenuBarVisibility(false);
  secureWindow(window);
  configureIntegrationChildHost(window);

  window.on("close", (event) => {
    if (isQuitting || homeCloseConfirmed || !homeIsDirty) {
      return;
    }
    event.preventDefault();
    void dialog
      .showMessageBox(window, {
        buttons: ["Discard Changes and Close", "Return to Home"],
        cancelId: 1,
        defaultId: 1,
        detail: "Your unsaved furniture changes will be discarded.",
        message: "Close Home without saving?",
        noLink: true,
        type: "warning",
      })
      .then(({ response }) => {
        if (response === 0 && !window.isDestroyed()) {
          homeCloseConfirmed = true;
          window.close();
        }
      });
  });

  window.on("closed", () => {
    if (homeWindow === window) {
      homeWindow = null;
    }
    homeIsDirty = false;
    homeCloseConfirmed = false;
    restoreDesktopPet();
  });

  window.webContents.on("did-fail-load", (_event, code, description) => {
    handleHomeUnavailable("home.load_failed", `${code}: ${description}`);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    handleHomeUnavailable("home.renderer_gone", details.reason);
    if (!window.isDestroyed()) {
      window.destroy();
    }
  });

  void window.loadFile(rendererPath).catch((error: unknown) => {
    handleHomeUnavailable("home.load_failed", error);
    if (!window.isDestroyed()) {
      window.destroy();
    }
  });
  homeReadyTimeout = setTimeout(() => {
    if (!window.isDestroyed() && !window.isVisible()) {
      handleHomeUnavailable(
        "home.ready_timeout",
        "Home did not become ready within 10 seconds.",
      );
      window.destroy();
    }
  }, 10_000);
  return window;
}

function openManagementWindow(tab: ManagementTab): void {
  if (managementWindow === null || managementWindow.isDestroyed()) {
    managementWindow = createManagementWindow(tab);
    return;
  }

  if (managementWindow.isMinimized()) {
    managementWindow.restore();
  }

  managementWindow.show();
  managementWindow.focus();
  managementWindow.webContents.send(IPC_CHANNELS.managementTab, tab);
}

function openCommerceWindow(tab: CommerceTab): void {
  if (commerceWindow === null || commerceWindow.isDestroyed()) {
    commerceWindow = createCommerceWindow(tab);
    return;
  }
  if (commerceWindow.isMinimized()) commerceWindow.restore();
  commerceWindow.show();
  commerceWindow.focus();
  commerceWindow.webContents.send(IPC_CHANNELS.commerceTab, tab);
}

function openSettingsWindow(): void {
  if (settingsWindow === null || settingsWindow.isDestroyed()) {
    settingsWindow = createSettingsWindow();
    return;
  }
  if (settingsWindow.isMinimized()) settingsWindow.restore();
  settingsWindow.show();
  settingsWindow.focus();
}

function openCharactersWindow(): void {
  if (charactersWindow === null || charactersWindow.isDestroyed()) {
    charactersWindow = createCharactersWindow();
    return;
  }
  if (charactersWindow.isMinimized()) charactersWindow.restore();
  charactersWindow.show();
  charactersWindow.focus();
}

function openIntegrationsWindow(): void {
  if (integrationsWindow === null || integrationsWindow.isDestroyed()) {
    const host = homeWindow !== null && !homeWindow.isDestroyed()
      ? homeWindow
      : petWindow;
    if (host === null || host.isDestroyed()) {
      throw new Error("A pet surface is required to open Integrations.");
    }
    const currentDirectory = dirname(fileURLToPath(import.meta.url));
    const rendererUrl = pathToFileURL(
      join(currentDirectory, "../renderer/integrations/index.html"),
    ).toString();
    void host.webContents.executeJavaScript(
      `window.open(${JSON.stringify(rendererUrl)}, "desktop-pet-integrations"); undefined`,
    ).catch((error: unknown) => {
      diagnosticLogger?.write(
        "warning",
        "integration.window_open_failed",
        "The Integrations window could not be opened.",
        { cause: error instanceof Error ? error.message : String(error) },
      );
    });
    return;
  }
  if (integrationsWindow.isMinimized()) integrationsWindow.restore();
  integrationsWindow.show();
  integrationsWindow.focus();
}

function openHomeWindow(): void {
  if (homeWindow === null || homeWindow.isDestroyed()) {
    homeWindow = createHomeWindow();
    return;
  }
  if (homeWindow.isMinimized()) {
    homeWindow.restore();
  }
  if (homeWindow.isVisible()) {
    homeWindow.focus();
  }
}

app.whenReady().then(async () => {
  const now = Date.now();

  try {
    const userDataPath = app.getPath("userData");
    diagnosticLogger = new DiagnosticLogger(
      join(userDataPath, "diagnostics", "diagnostics.jsonl"),
      { userDataPath },
    );
    const repository = SqlitePetRepository.open(
      {
        backupPath: join(userDataPath, "data", "pet.sqlite.backup"),
        databasePath: join(userDataPath, "data", "pet.sqlite"),
      },
      diagnosticLogger,
    );
    settingsRepository = repository;
    const initialSettings = repository.loadSettings();
    if (initialSettings.activityRetention === "thirtyDays") {
      repository.pruneActivity(now - ACTIVITY_RETENTION_MS);
    }
    settingsController = new SettingsController(
      initialSettings,
      repository,
      publishActivityEvent,
    );
    characterController = new CharacterController(
      repository,
      new CharacterPackStore(join(userDataPath, "characters")),
      publishActivityEvent,
      (code, message, context) => {
        diagnosticLogger?.write("warning", code, message, context);
      },
    );
    await characterController.initialize();
    characterController.subscribe(publishCharacterChange);
    const googleClientId = await loadGoogleClientId(app.getAppPath());
    const googleOAuth = googleClientId === null
      ? null
      : new GoogleOAuthClient(googleClientId, {
          openExternal: async (target) => {
            const url = new URL(target);
            if (url.protocol !== "https:" || url.hostname !== "accounts.google.com") {
              throw new Error("Blocked an unexpected OAuth destination.");
            }
            await shell.openExternal(url.toString());
          },
        });
    integrationController = new IntegrationController(
      repository,
      new EncryptedGoogleCredentialVault(
        join(userDataPath, "credentials", "google.bin"),
        new ElectronStringProtector(),
        diagnosticLogger,
      ),
      googleOAuth,
      new GmailProvider(),
      diagnosticLogger,
      new CalendarProvider(),
      new GoogleTasksProvider(),
    );
    integrationController.subscribe(publishIntegration);
    integrationController.subscribeNotifications(publishMailNotifications);
    void integrationController.initialize().catch((error: unknown) => {
      if (error instanceof PersistenceError) handlePersistenceFailure(error);
    });
    integrationPoller = setInterval(() => {
      void integrationController?.tick().catch((error: unknown) => {
        if (error instanceof PersistenceError) handlePersistenceFailure(error);
      });
    }, 60_000);
    const persisted = repository.load();
    const persistedHomeLayout = repository.loadHomeLayout();
    const initialHomeLayout = persistedHomeLayout ?? createInitialHomeLayout();
    if (persistedHomeLayout === null) {
      repository.saveHomeLayout(initialHomeLayout, null);
    }
    homeLayoutController = new HomeLayoutController(
      initialHomeLayout,
      repository,
      publishActivityEvent,
    );
    const defaultBounds = calculateInitialPetBounds(
      screen.getPrimaryDisplay().workArea,
    );
    let initialState: PetState;
    let initialPosition = { x: defaultBounds.x, y: defaultBounds.y };
    let startupEvents: MeaningfulEventDraft[];
    let startupMemories: MemoryEntryDraft[] = [];
    let startupReturnSummary: OfflineReturnSummary | null = null;

    if (persisted === null) {
      initialState = createInitialPetState(now);
      startupEvents = [{
        details: { newProfile: true },
        petId: initialState.petId,
        summary: "New pet profile started.",
        type: "startup.recovered",
      }];
      diagnosticLogger.write(
        "info",
        "database.profile_created",
        "A new local pet profile was created.",
      );
    } else {
      const recovery = recoverPetState(
        persisted.state,
        persisted.savedAt,
        now,
        persisted.cleanExit,
        CARE_INTENSITY_MULTIPLIERS[initialSettings.careIntensity],
        {
          activityBonuses: resolveFurnitureBonuses(initialHomeLayout),
          enabled: initialSettings.offlineAutonomyEnabled,
          mode: initialSettings.autonomyMode,
          reserveCoins: initialSettings.autonomyReserve,
          rewardMultiplier: initialSettings.offlineRewardMultiplier,
        },
      );
      initialState = recovery.state;
      initialPosition = persisted.position;
      startupEvents = [
        !persisted.cleanExit && persisted.state.activity !== null
          ? {
              details: {
                accumulatedMs: persisted.state.activity.accumulatedMs,
                activityType: persisted.state.activity.type,
                definitionId: persisted.state.activity.definitionId,
              },
              petId: persisted.state.petId,
              summary: `${persisted.state.activity.type} recovered from its last durable checkpoint.`,
              type: "activity.crash_recovered",
            }
          : {
              details: { offlineElapsedMs: recovery.offlineElapsedMs },
              petId: persisted.state.petId,
              summary: "Pet state recovered at startup.",
              type: "startup.recovered",
            },
      ];
      startupEvents.push(...recovery.offlineEvents);
      startupReturnSummary = recovery.returnSummary.shouldShow
        ? recovery.returnSummary
        : null;
      if (recovery.illnessRecovered) {
        startupEvents.push({
          details: { health: recovery.state.care.health },
          petId: recovery.state.petId,
          summary: "Recovered from Serious Illness while away.",
          type: "care.recovered",
        });
        startupMemories = [{
          category: "illness",
          description: "Recovered from a Serious Illness while the application was closed.",
          petId: recovery.state.petId,
          title: "Recovered from Serious Illness",
        }];
      }
      if (recovery.burnoutRecovered) {
        startupEvents.push({
          details: { protectedUntil: recovery.state.care.burnoutProtectedUntil },
          petId: recovery.state.petId,
          summary: "Recovered from Burnout while away.",
          type: "care.burnout_recovered",
        });
        diagnosticLogger.write(
          "info",
          "care.burnout_recovered",
          "Burnout recovered while the application was closed.",
          { protectedUntil: recovery.state.care.burnoutProtectedUntil },
        );
      }
      for (const diagnostic of recovery.diagnostics) {
        diagnosticLogger.write(
          diagnostic.code === "recovery.clean_start" ? "info" : "warning",
          diagnostic.code,
          "Persisted pet state was reconciled during startup.",
          diagnostic.context,
        );
      }
      for (const diagnostic of recovery.offlineDiagnostics) {
        diagnosticLogger.write(
          diagnostic.code.includes("blocked") ? "warning" : "info",
          diagnostic.code,
          "Offline autonomy evaluated a deterministic decision.",
          diagnostic.context,
        );
      }
    }

    const clampedBounds = clampPetBoundsToWorkAreas(
      { ...PET_WINDOW_SIZE, ...initialPosition },
      screen.getAllDisplays().map((display) => display.workArea),
    );
    persistenceSession = new PersistenceSession(
      repository,
      { x: clampedBounds.x, y: clampedBounds.y },
      initialState,
      publishActivityEvent,
    );
    persistenceSession.saveCommand(
      initialState,
      now,
      startupEvents,
      startupMemories,
    );
    pendingReturnSummary = startupReturnSummary;
    petController = new PetController(
      initialState,
      (state, committedAt, events, memories) => {
        persistenceSession?.saveCommand(state, committedAt, events, memories);
        for (const event of events ?? []) {
          if (
            event.type === "care.burnout_started" ||
            event.type === "care.burnout_recovered" ||
            event.type === "autonomy.action" ||
            event.type === "autonomy.blocked" ||
            event.type === "progression.level_up"
          ) {
            diagnosticLogger?.write(
              event.type === "autonomy.blocked" ? "warning" : "info",
              event.type,
              event.summary,
              event.details,
            );
          }
        }
      },
      resolveFurnitureBonuses(initialHomeLayout),
    );
    petController.setPassiveNeedMultiplier(
      CARE_INTENSITY_MULTIPLIERS[initialSettings.careIntensity],
    );
    petController.setAutonomyPolicy({
      mode: initialSettings.autonomyMode,
      reserveCoins: initialSettings.autonomyReserve,
    });
    settingsController.subscribe((settings) => {
      petController?.setPassiveNeedMultiplier(
        CARE_INTENSITY_MULTIPLIERS[settings.careIntensity],
      );
      petController?.setAutonomyPolicy({
        mode: settings.autonomyMode,
        reserveCoins: settings.autonomyReserve,
      });
      if (petWindow !== null && !petWindow.isDestroyed()) {
        petWindow.setAlwaysOnTop(settings.alwaysOnTop, "floating");
        petWindow.setIgnoreMouseEvents(settings.clickThrough, { forward: true });
      }
      publishSettings(settings);
      refreshTrayMenu();
      if (
        settings.onboardingComplete &&
        onboardingWindow !== null &&
        !onboardingWindow.isDestroyed()
      ) {
        onboardingWindow.setClosable(true);
        onboardingWindow.close();
        if (petWindow === null) petWindow = createPetWindow();
      }
    });

    registerPetIpc();
    petController.subscribe(publishPatch);
    startScheduler();
    createTray();
  } catch (error: unknown) {
    diagnosticLogger?.write(
      "error",
      error instanceof PersistenceError
        ? error.eventCode
        : "startup.persistence_failed",
      "Desktop Pet stopped before opening a window because persistence was not safe.",
      { cause: error instanceof Error ? error.message : String(error) },
    );
    dialog.showErrorBox(
      "Desktop Pet could not start",
      "The local pet database could not be opened safely. No profile was reset. Review diagnostics under the application user-data directory.",
    );
    app.quit();
    return;
  }

  powerMonitor.on("suspend", () => {
    const currentTickAt = performance.now();
    const elapsedMs = simulationPaused
      ? 0
      : Math.max(0, currentTickAt - lastTickAt);
    const now = Date.now();
    try {
      const before = requirePetController().getSnapshot().state;
      const event = settlementEvent(
        before,
        "activity.sleep_settled",
      );
      const snapshot = requirePetController().settleForInterruption(
        elapsedMs,
        now,
      );
      const events = careerEventDrafts(before, snapshot.state);
      if (event !== undefined) events.unshift(event);
      persistenceSession?.saveCommand(snapshot.state, now, events);
    } catch (error: unknown) {
      handlePersistenceFailure(error);
    }
    lastTickAt = currentTickAt;
    simulationPaused = true;
  });

  powerMonitor.on("resume", () => {
    lastTickAt = performance.now();
    simulationPaused = false;
  });

  if (requireSettingsController().getSnapshot().onboardingComplete) {
    petWindow = createPetWindow();
  } else {
    onboardingWindow = createOnboardingWindow();
  }

  app.on("activate", () => {
    if (!requireSettingsController().getSnapshot().onboardingComplete) {
      if (onboardingWindow === null) onboardingWindow = createOnboardingWindow();
    } else if (petWindow === null) {
      petWindow = createPetWindow();
    }
  });
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", (event) => {
  isQuitting = true;
  if (integrationPoller !== null) {
    clearInterval(integrationPoller);
    integrationPoller = null;
  }
  try {
    saveCleanShutdown();
  } catch (error: unknown) {
    event.preventDefault();
    isQuitting = false;
    handlePersistenceFailure(error);
  }
});
