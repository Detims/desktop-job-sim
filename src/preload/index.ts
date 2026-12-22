import { contextBridge, ipcRenderer } from "electron";

import {
  type PetPatch,
  type PetSnapshot,
  type WindowPoint,
} from "../shared/pet-types.js";
import { IPC_CHANNELS } from "../shared/ipc-channels.js";
import type { PetMenuCommand, PetMenuSnapshot } from "../shared/pet-menu.js";
import type {
  AppSettings,
} from "../shared/settings-activity-types.js";
import type { CharacterVisual } from "../shared/character-types.js";
import type { MailNotification } from "../shared/integration-types.js";

export interface DesktopPetBridge {
  beginDrag(point: WindowPoint): void;
  pet(): Promise<PetSnapshot>;
  drag(point: WindowPoint): void;
  endDrag(): void;
  getSnapshot(): Promise<PetSnapshot>;
  getMenuSnapshot(): Promise<PetMenuSnapshot>;
  executeMenuCommand(command: PetMenuCommand): Promise<PetMenuSnapshot>;
  getSettings(): Promise<AppSettings>;
  getCharacterVisual(): Promise<CharacterVisual>;
  getMailNotifications(): Promise<MailNotification[]>;
  openIntegrations(): Promise<void>;
  openSettings(): Promise<void>;
  quitApplication(): Promise<void>;
  onPatch(listener: (patch: PetPatch) => void): () => void;
  onCharacterChanged(listener: (visual: CharacterVisual) => void): () => void;
  onMailNotificationsChanged(listener: (notifications: MailNotification[]) => void): () => void;
  dismissMailNotification(notificationId: string): Promise<void>;
  openMailNotification(notificationId: string): Promise<void>;
  onSettingsChanged(listener: (settings: AppSettings) => void): () => void;
  readonly runtime: {
    readonly bridgeVersion: 1;
    readonly platform: NodeJS.Platform;
  };
}

const bridge: DesktopPetBridge = Object.freeze({
  beginDrag(point: WindowPoint) {
    ipcRenderer.send(IPC_CHANNELS.beginDrag, point);
  },
  pet() {
    return ipcRenderer.invoke(IPC_CHANNELS.pet);
  },
  drag(point: WindowPoint) {
    ipcRenderer.send(IPC_CHANNELS.drag, point);
  },
  endDrag() {
    ipcRenderer.send(IPC_CHANNELS.endDrag);
  },
  getSnapshot() {
    return ipcRenderer.invoke(IPC_CHANNELS.getSnapshot);
  },
  getMenuSnapshot() {
    return ipcRenderer.invoke(IPC_CHANNELS.petMenuSnapshot);
  },
  executeMenuCommand(command: PetMenuCommand) {
    return ipcRenderer.invoke(IPC_CHANNELS.petMenuCommand, command);
  },
  getSettings() {
    return ipcRenderer.invoke(IPC_CHANNELS.getSettings);
  },
  getCharacterVisual() {
    return ipcRenderer.invoke(IPC_CHANNELS.characterGetVisual);
  },
  getMailNotifications() {
    return ipcRenderer.invoke(IPC_CHANNELS.mailNotificationsGet);
  },
  openIntegrations() {
    return ipcRenderer.invoke(IPC_CHANNELS.openIntegrations);
  },
  openSettings() {
    return ipcRenderer.invoke(IPC_CHANNELS.openSettings);
  },
  quitApplication() {
    return ipcRenderer.invoke(IPC_CHANNELS.quitApplication);
  },
  onPatch(listener: (patch: PetPatch) => void) {
    const handler = (_event: Electron.IpcRendererEvent, patch: PetPatch) => {
      listener(patch);
    };

    ipcRenderer.on(IPC_CHANNELS.patch, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.patch, handler);
    };
  },
  onCharacterChanged(listener: (visual: CharacterVisual) => void) {
    const handler = (_event: Electron.IpcRendererEvent, visual: CharacterVisual) => {
      listener(visual);
    };
    ipcRenderer.on(IPC_CHANNELS.characterChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.characterChanged, handler);
  },
  onMailNotificationsChanged(listener: (notifications: MailNotification[]) => void) {
    const handler = (_event: Electron.IpcRendererEvent, notifications: MailNotification[]) => listener(notifications);
    ipcRenderer.on(IPC_CHANNELS.mailNotificationsChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.mailNotificationsChanged, handler);
  },
  dismissMailNotification(notificationId: string) {
    return ipcRenderer.invoke(IPC_CHANNELS.mailNotificationDismiss, notificationId);
  },
  openMailNotification(notificationId: string) {
    return ipcRenderer.invoke(IPC_CHANNELS.mailNotificationOpen, notificationId);
  },
  onSettingsChanged(listener: (settings: AppSettings) => void) {
    const handler = (_event: Electron.IpcRendererEvent, settings: AppSettings) => listener(settings);
    ipcRenderer.on(IPC_CHANNELS.settingsChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.settingsChanged, handler);
  },
  runtime: Object.freeze({
    bridgeVersion: 1,
    platform: process.platform,
  }),
});

contextBridge.exposeInMainWorld("desktopPet", bridge);
