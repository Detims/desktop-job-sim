import { z } from "zod";
import { SHOP_ITEMS, WORK_OPTIONS } from "./pet-menu.js";

export const PetMenuCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("buy"), id: z.enum(SHOP_ITEMS.map(item => item.id)) }),
  z.object({ type: z.literal("start"), id: z.enum(WORK_OPTIONS.map(work => work.id)) }),
  z.object({ type: z.literal("cancel") }),
]);
