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

/**
 * Builds deduplicated item autocomplete suggestions with current room items first
 * followed by non-overlapping historical MenuCatalog items.
 */
export function buildItemSuggestions(
  currentItems: OrderItemRecord[],
  catalogItems: MenuCatalogItem[],
): ItemSuggestion[] {
  const seen = new Set<string>();
  const suggestions: ItemSuggestion[] = [];

  const appendIfUnique = (
    rawName: string,
    unitPrice: number,
    source: ItemSuggestion["source"],
  ) => {
    const itemName = rawName.trim();
    if (!itemName) return;

    const dedupeKey = `${normalizeLookupKey(itemName)}\0${unitPrice}`;
    if (seen.has(dedupeKey)) return;

    seen.add(dedupeKey);
    suggestions.push({ itemName, unitPrice, source });
  };

  for (const item of currentItems) {
    appendIfUnique(item.itemName, item.unitPrice, "current");
  }

  for (const item of catalogItems) {
    appendIfUnique(item.itemName, item.unitPrice, "history");
  }

  return suggestions;
}
