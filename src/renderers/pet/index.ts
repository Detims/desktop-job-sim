import { Application, Graphics } from "pixi.js";
import { createElement } from "react";
import { createRoot } from "react-dom/client";

import spriteSheetUrl from "../../../content/core/characters/prototype-cat/idle.png";
import {
  type PetState,
  type Presentation,
} from "../../shared/contracts.js";
import { applyPatch, readSnapshot } from "../shared/pet-store.js";
import { CharacterVisualRenderer } from "../shared/character-visual.js";
import { initializeMailNotifications } from "../shared/mail-notifications.js";
import { ShopWorkMenu } from "./shop-work-menu.js";
import "./styles.css";

const DRAG_HOLD_MS = 220;
const CLICK_MOVEMENT_TOLERANCE = 6;

function requiredElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Required element was not found: ${selector}`);
  }
  return element;
}

const root = requiredElement<HTMLElement>("#pet-root");
const shell = requiredElement<HTMLElement>("#pet-shell");
const statsOverlay = requiredElement<HTMLElement>("#pet-stats-overlay");
const statusText = requiredElement<HTMLOutputElement>("#status-text");
const settingsWindowButton = requiredElement<HTMLButtonElement>("#settings-window-button");
const integrationsWindowButton = requiredElement<HTMLButtonElement>("#integrations-window-button");
const moodMeter = requiredElement<HTMLMeterElement>("#mood");
const energyMeter = requiredElement<HTMLMeterElement>("#energy");
const moodLabel = requiredElement<HTMLOutputElement>("#mood-label");
const shopWorkMenu = createRoot(requiredElement("#shop-work-menu"));

const pixi = new Application();
await pixi.init({
  antialias: true,
  backgroundAlpha: 0,
  height: window.innerHeight,
  preference: "webgl",
  resolution: window.devicePixelRatio,
  width: window.innerWidth,
});
// The sprite sheet is intentionally low-frame-rate pixel art. Capping the
// renderer avoids paying for 60 GPU redraws per second while the pet is idle.
pixi.ticker.maxFPS = 12;

pixi.canvas.setAttribute("role", "button");
pixi.canvas.setAttribute("aria-label", "Pet the cat");
pixi.canvas.setAttribute("aria-controls", statsOverlay.id);
pixi.canvas.setAttribute("aria-expanded", "false");
pixi.canvas.tabIndex = 0;
root.appendChild(pixi.canvas);

let currentState: PetState = readSnapshot(await window.desktopPet.getSnapshot());
let resyncInFlight: Promise<void> | null = null;

const characterVisual = new CharacterVisualRenderer(pixi, {
  builtInAssetUrl: spriteSheetUrl,
  fallback: () => new Graphics()
    .circle(0, 0, 72)
    .fill({ color: 0xf59e0b })
    .circle(-26, -12, 8)
    .circle(26, -12, 8)
    .fill({ color: 0x3f2618 }),
  maxHeight: pixi.screen.height - 82,
  maxWidth: pixi.screen.width - 32,
  x: pixi.screen.width / 2,
  y: pixi.screen.height - 76,
});
function setPresentation(presentation: Presentation): void {
  shell.dataset.presentation = presentation;
  shell.dataset.animation = presentation;
  characterVisual.setPresentation(presentation);

  const display = characterVisual.display;
  if (display === null) {
    return;
  }

  display.tint = presentation === "petted" ? 0xffd6e7 : 0xffffff;
  display.scale.y = Math.abs(display.scale.x) * (presentation === "petted" ? 0.95 : 1);
}

function renderState(state: PetState): void {
  // Keep mood presentation derived from the authoritative pet snapshot so
  // renderer timing cannot drift from the actual mood stat.
  shell.dataset.mood = state.needs.mood >= 70
    ? "positive"
    : state.needs.mood <= 35
      ? "low"
      : "neutral";
  moodMeter.value = state.needs.mood;
  energyMeter.value = state.needs.energy;
  moodLabel.value = `Mood: ${shell.dataset.mood}`;
  setPresentation(state.presentation === "petted" ? "petted" : "idle");
}

async function resync(): Promise<void> {
  if (resyncInFlight !== null) {
    return resyncInFlight;
  }

  resyncInFlight = window.desktopPet
    .getSnapshot()
    .then((snapshot) => {
      currentState = readSnapshot(snapshot);
      renderState(currentState);
    })
    .finally(() => {
      resyncInFlight = null;
    });

  return resyncInFlight;
}

async function pet(): Promise<void> {
  try {
    await window.desktopPet.pet();
  } catch (error: unknown) {
    console.error("Pet command failed.", error);
    await resync();
  }
}

async function openSettings(): Promise<void> {
  try {
    await window.desktopPet.openSettings();
  } catch (error: unknown) {
    console.error("Unable to open Settings.", error);
  }
}

async function openIntegrations(): Promise<void> {
  try {
    await window.desktopPet.openIntegrations();
  } catch (error: unknown) {
    statusText.value = error instanceof Error ? error.message : "Integrations could not be opened.";
  }
}

window.desktopPet.onPatch((patch) => {
  const nextState = applyPatch(currentState, patch);
  if (nextState === null) {
    void resync();
    return;
  }

  currentState = nextState;
  renderState(currentState);
});

try {
  await characterVisual.replace(await window.desktopPet.getCharacterVisual());
} catch (error: unknown) {
  console.error("Unable to load the selected pet sprite.", error);
}

window.desktopPet.onCharacterChanged((visual) => {
  void characterVisual.replace(visual).then(
    () => renderState(currentState),
    (error: unknown) => console.error("Unable to apply the selected character.", error),
  );
});

renderState(currentState);

let activePointerId: number | null = null;
let dragTimer: ReturnType<typeof setTimeout> | null = null;
let dragging = false;
let pointerStart = { x: 0, y: 0 };
let latestScreenPoint = { x: 0, y: 0 };

function clearDragTimer(): void {
  if (dragTimer !== null) {
    clearTimeout(dragTimer);
    dragTimer = null;
  }
}

function finishPointerInteraction(event: PointerEvent): void {
  if (activePointerId !== event.pointerId) {
    return;
  }

  clearDragTimer();
  const movement = Math.hypot(
    event.clientX - pointerStart.x,
    event.clientY - pointerStart.y,
  );

  if (dragging) {
    window.desktopPet.endDrag();
    shell.classList.remove("is-dragging");
  } else if (movement <= CLICK_MOVEMENT_TOLERANCE) {
    void pet();
  }

  activePointerId = null;
  dragging = false;
}

pixi.canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || activePointerId !== null) {
    return;
  }

  activePointerId = event.pointerId;
  pointerStart = { x: event.clientX, y: event.clientY };
  latestScreenPoint = { x: event.screenX, y: event.screenY };
  pixi.canvas.setPointerCapture(event.pointerId);
  dragTimer = setTimeout(() => {
    dragging = true;
    shell.classList.add("is-dragging");
    window.desktopPet.beginDrag(latestScreenPoint);
  }, DRAG_HOLD_MS);
});

pixi.canvas.addEventListener("pointermove", (event) => {
  if (activePointerId !== event.pointerId) {
    return;
  }

  latestScreenPoint = { x: event.screenX, y: event.screenY };
  if (dragging) {
    window.desktopPet.drag(latestScreenPoint);
  }
});

pixi.canvas.addEventListener("pointerup", finishPointerInteraction);
pixi.canvas.addEventListener("pointercancel", finishPointerInteraction);

let statsOverlayOpen = false;

function setStatsOverlayOpen(open: boolean): void {
  statsOverlayOpen = open;
  statsOverlay.hidden = !open;
  shopWorkMenu.render(open ? createElement(ShopWorkMenu) : null);
  pixi.canvas.setAttribute("aria-expanded", String(open));
  shell.classList.toggle("has-stats-overlay", open);
}

// Hover opens the compact stats surface; keeping the overlay itself inside
// this region lets pointer movement from the pet into the controls stay open.
shell.addEventListener("pointerenter", () => setStatsOverlayOpen(true));
shell.addEventListener("pointerleave", () => {
  if (!statsOverlayPinned) setStatsOverlayOpen(false);
});

let statsOverlayPinned = false;
pixi.canvas.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  statsOverlayPinned = !statsOverlayPinned;
  setStatsOverlayOpen(statsOverlayPinned || shell.matches(":hover"));
});

pixi.canvas.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    void pet();
  }
});

document.addEventListener("pointerdown", (event) => {
  if (
    statsOverlayOpen &&
    event.button === 0 &&
    !statsOverlay.contains(event.target as Node)
  ) {
    statsOverlayPinned = false;
    setStatsOverlayOpen(false);
  }
});

document.addEventListener("keydown", (event) => {
  if (
    event.key === "ContextMenu" ||
    (event.shiftKey && event.key === "F10")
  ) {
    event.preventDefault();
    statsOverlayPinned = !statsOverlayPinned;
    setStatsOverlayOpen(statsOverlayPinned || shell.matches(":hover"));
    return;
  }

  if (event.key === "Escape" && statsOverlayOpen) {
    statsOverlayPinned = false;
    setStatsOverlayOpen(false);
    pixi.canvas.focus();
  }
});

settingsWindowButton.addEventListener("click", () => void openSettings());
integrationsWindowButton.addEventListener("click", () => void openIntegrations());
requiredElement<HTMLButtonElement>("#quit-button").addEventListener("click", () => {
  void window.desktopPet.quitApplication().catch(() => {
    statusText.value = "Desktop Pet could not quit.";
  });
});
console.info("Desktop pet renderer ready.", window.desktopPet.runtime);
function applyDisplaySettings(settings: Awaited<ReturnType<typeof window.desktopPet.getSettings>>) {
  document.body.classList.toggle("quiet-mode", settings.quietMode);
  document.body.classList.toggle("reduced-motion", settings.reducedMotion);
  characterVisual.setReducedMotion(settings.reducedMotion);
  pixi.ticker.maxFPS = settings.reducedMotion ? 2 : 12;
}
applyDisplaySettings(await window.desktopPet.getSettings());
window.desktopPet.onSettingsChanged(applyDisplaySettings);
void initializeMailNotifications(shell, window.desktopPet).catch((error: unknown) => {
  console.error("Mail notifications could not be initialized.", error);
});
