export const SHOP_ITEMS = [
  { id: "apple", name: "Apple", category: "Food", price: 10, stat: "energy", restore: 8 },
  { id: "water-bottle", name: "Water Bottle", category: "Drink", price: 8, stat: "energy", restore: 10 },
  { id: "ball", name: "Bouncy Ball", category: "Toy", price: 25, stat: "mood", restore: 12 },
  { id: "blanket", name: "Soft Blanket", category: "Care", price: 30, stat: "energy", restore: 10 },
] as const;

export const WORK_OPTIONS = [
  { id: "organize-desk", name: "Organize Desk", durationSeconds: 30, xp: 15, coins: 10, level: 1 },
  { id: "sort-emails", name: "Sort Emails", durationSeconds: 60, xp: 35, coins: 25, level: 2 },
  { id: "calendar-planning", name: "Calendar Planning", durationSeconds: 120, xp: 70, coins: 50, level: 3 },
] as const;

export type WorkOption = typeof WORK_OPTIONS[number];

export type PetMenuCommand =
  | { type: "buy"; id: typeof SHOP_ITEMS[number]["id"] }
  | { type: "start"; id: WorkOption["id"] }
  | { type: "cancel" };

export interface PetMenuSnapshot {
  coins: number;
  level: number;
  xp: number;
  xpToNextLevel: number;
  work: { name: string; endsAt: number } | null;
  busy: boolean;
  message: string;
}

export function workProgress(totalXp: number) {
  let level = 1;
  let xp = totalXp;
  const threshold = (atLevel: number) => 100 + (atLevel - 1) * 50 + (atLevel - 1) ** 2 * 10;
  while (xp >= threshold(level)) {
    xp -= threshold(level);
    level += 1;
  }
  return { level, xp, xpToNextLevel: threshold(level) };
}
