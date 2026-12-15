import type {
  ItemSuggestion,
  MenuCatalogItem,
  OrderItemRecord,
} from "@/lib/types";

/**
 * Normalizes a restaurant or menu item name for case-insensitive, whitespace-trimmed lookup.
 */
export function normalizeLookupKey(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Returns today's calendar date (YYYY-MM-DD) in the Asia/Taipei timezone.
 */
export function todayInTaipei(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function parseTimestamp(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/**
 * Builds deduplicated item autocomplete suggestions keyed by normalized item name,
 * keeping only the latest price per item (current room items first, then non-overlapping
 * historical MenuCatalog items).
 */
export function buildItemSuggestions(
  currentItems: OrderItemRecord[],
  catalogItems: MenuCatalogItem[],
): ItemSuggestion[] {
  const currentByKey = new Map<
    string,
    { itemName: string; unitPrice: number; ts: number }
  >();

  for (const item of currentItems) {
    const itemName = item.itemName.trim();
    if (!itemName) continue;

    const key = normalizeLookupKey(itemName);
    const ts = parseTimestamp(item.updatedAt || item.createdAt);
    const existing = currentByKey.get(key);
    if (!existing || ts >= existing.ts) {
      currentByKey.set(key, {
        itemName,
        unitPrice: item.unitPrice,
        ts,
      });
    }
  }

  const historyByKey = new Map<
    string,
    { itemName: string; unitPrice: number; ts: number }
  >();

  for (const item of catalogItems) {
    const itemName = item.itemName.trim();
    if (!itemName) continue;

    const key = normalizeLookupKey(itemName);
    if (currentByKey.has(key)) continue;

    const ts = parseTimestamp(item.lastOrderedAt);
    const existing = historyByKey.get(key);
    if (!existing || ts >= existing.ts) {
      historyByKey.set(key, {
        itemName,
        unitPrice: item.unitPrice,
        ts,
      });
    }
  }

  const suggestions: ItemSuggestion[] = [];
  for (const entry of currentByKey.values()) {
    suggestions.push({
      itemName: entry.itemName,
      unitPrice: entry.unitPrice,
      source: "current",
    });
  }
  for (const entry of historyByKey.values()) {
    suggestions.push({
      itemName: entry.itemName,
      unitPrice: entry.unitPrice,
      source: "history",
    });
  }

  return suggestions;
}
