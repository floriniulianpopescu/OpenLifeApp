import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fmtNum, unitLabel, type BaseUnit } from "@/lib/api/nutrition";
import { isTauri } from "@/lib/tauri";

/* Mirrors src-tauri/src/storage.rs */

export type SectionKind = "food" | "general";
export type MoveReason = "purchase" | "used" | "expired" | "adjust";

export interface Section {
  id: string;
  parentId: string | null;
  kind: SectionKind;
  name: string;
  isPrivate: boolean;
  sortOrder: number;
}

export interface Item {
  id: string;
  sectionId: string;
  name: string;
  foodId: string | null;
  quantity: number; // total, in `unit`
  unit: BaseUnit;
  packageSize: number | null; // one package, in `unit`
  minQuantity: number | null; // low-stock level, in `unit`
  expiresOn: string | null;
  photoPath: string | null;
  notes: string | null;
  updatedAt: number;
}

export type ItemInput = Omit<Item, "id" | "updatedAt">;

export interface StockBatch {
  itemId: string;
  name: string;
  sectionPath: string;
  quantity: number;
  unit: BaseUnit;
  packageSize: number | null;
  expiresOn: string | null;
}

export const storageApi = {
  inventory: () => invoke<{ sections: Section[]; items: Item[] }>("inventory_get"),
  saveSection: (id: string | null, input: { parentId: string | null; kind: SectionKind; name: string; isPrivate: boolean }) =>
    invoke<string>("section_save", { id, input }),
  moveSection: (id: string, parentId: string | null) => invoke<void>("section_move", { id, parentId }),
  deleteSection: (id: string) => invoke<void>("section_delete", { id }),
  saveItem: (id: string | null, input: ItemInput) => invoke<string>("item_save", { id, input }),
  moveItem: (id: string, sectionId: string) => invoke<void>("item_move", { id, sectionId }),
  adjustItem: (id: string, delta: number, reason: MoveReason) => invoke<void>("item_adjust", { id, delta, reason }),
  deleteItem: (id: string) => invoke<void>("item_delete", { id }),
  foodStock: (foodId: string) => invoke<StockBatch[]>("food_stock", { foodId }),
  /** JSON array of bytes: fine for the resized (~200–400 KB) JPEGs we send. */
  savePhoto: (bytes: Uint8Array) => invoke<string>("photo_save", { bytes: Array.from(bytes) }),
};

/* ---------- hooks ---------- */

export function useInventory() {
  return useQuery({ queryKey: ["storage", "inventory"], queryFn: storageApi.inventory, enabled: isTauri() });
}

export function useFoodStock(foodId: string | null | undefined) {
  return useQuery({
    queryKey: ["storage", "stock", foodId],
    queryFn: () => storageApi.foodStock(foodId!),
    enabled: isTauri() && !!foodId,
  });
}

export function useStorageMutation<A, R>(fn: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: ["storage"] }) });
}

/* ---------- photos ---------- */

let dataDir: Promise<string> | null = null;

/** Displayable URL for a photo path stored relative to the app data dir. */
export function usePhotoUrl(path: string | null) {
  return useQuery({
    queryKey: ["photo-url", path],
    queryFn: async () => {
      dataDir ??= appDataDir();
      return convertFileSrc(await join(await dataDir, path!));
    },
    enabled: isTauri() && !!path,
  });
}

/** Downscales a picked image to max 1600 px and re-encodes it as JPEG. */
export async function prepareImage(file: File): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode image"))), "image/jpeg", 0.85),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

/* ---------- display helpers ---------- */

/** "3 × 500 g", "1.5 × 1 l"… or "750 g" / "4 pc" without packages. */
export function formatStock(item: Pick<Item, "quantity" | "unit" | "packageSize">): string {
  if (item.packageSize) {
    return `${fmtNum(item.quantity / item.packageSize)} × ${fmtNum(item.packageSize)} ${unitLabel(item.unit)}`;
  }
  return `${fmtNum(item.quantity)} ${unitLabel(item.unit)}`;
}

export type ExpiryState = "expired" | "soon" | "ok" | null;

/** expired: before today · soon: within `soonDays` · ok: later · null: no date. */
export function expiryState(expiresOn: string | null, today: string, soonDays = 3): ExpiryState {
  if (!expiresOn) return null;
  if (expiresOn < today) return "expired";
  const days = (new Date(expiresOn).getTime() - new Date(today).getTime()) / 86_400_000;
  return days <= soonDays ? "soon" : "ok";
}

export const isLow = (i: Pick<Item, "quantity" | "minQuantity">) => i.minQuantity !== null && i.quantity <= i.minQuantity;
