import type { SheetsAdapter } from "@/lib/sheets/client";
import type {
  CustomFieldDef,
  MenuCatalogItem,
  OrderItemRecord,
  RoomRecord,
  RoomStatus,
} from "@/lib/types";

export const SHEET_TABS = {
  ROOMS: "Rooms",
  ORDER_ITEMS: "OrderItems",
  MENU_CATALOG: "MenuCatalog",
} as const;

export const ROOM_HEADERS = [
  "room_id",
  "host_nickname",
  "order_date",
  "restaurant_name",
  "payment_method",
  "menu_note",
  "custom_fields_json",
  "room_password_hash",
  "host_code_hash",
  "status",
  "host_notes",
  "ordered_groups_json",
  "created_at",
  "closed_at",
  "archived_at",
];

export const ORDER_ITEM_HEADERS = [
  "item_id",
  "room_id",
  "nickname",
  "item_name",
  "unit_price",
  "quantity",
  "custom_values_json",
  "custom_values_readable",
  "paid_by_joiner",
  "confirmed_by_host",
  "created_at",
  "updated_at",
  "paid_method",
];

export const MENU_CATALOG_HEADERS = [
  "restaurant_name",
  "item_name",
  "unit_price",
  "last_ordered_at",
];

const TAB_SCHEMA: ReadonlyArray<{ title: string; headers: string[] }> = [
  { title: SHEET_TABS.ROOMS, headers: ROOM_HEADERS },
  { title: SHEET_TABS.ORDER_ITEMS, headers: ORDER_ITEM_HEADERS },
  { title: SHEET_TABS.MENU_CATALOG, headers: MENU_CATALOG_HEADERS },
];

function columnIndexToLetter(columnNumber: number): string {
  let num = columnNumber;
  let result = "";
  while (num > 0) {
    const remainder = (num - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    num = Math.floor((num - 1) / 26);
  }
  return result || "A";
}

/**
 * Builds an A1 range for a single 1-based row spanning columns A through `columnCount`.
 */
export function buildRowRange(
  sheetTitle: string,
  rowNumber: number,
  columnCount: number,
): string {
  return `${sheetTitle}!A${rowNumber}:${columnIndexToLetter(columnCount)}${rowNumber}`;
}

/**
 * Builds an A1 range covering all rows from column A through `columnCount`.
 */
export function buildAppendRange(
  sheetTitle: string,
  columnCount: number,
): string {
  return `${sheetTitle}!A:${columnIndexToLetter(columnCount)}`;
}

/**
 * Safely parses JSON from a Google Sheet cell, returning `fallback` if the input is
 * empty, malformed, or does not match the container shape (array vs plain object) of `fallback`.
 */
export function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw || !raw.trim()) {
    return fallback;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (Array.isArray(fallback)) {
      return Array.isArray(parsed) ? (parsed as T) : fallback;
    }

    if (typeof fallback === "object" && fallback !== null) {
      return typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed)
        ? (parsed as T)
        : fallback;
    }

    return parsed as T;
  } catch {
    return fallback;
  }
}

function parseRoomStatus(raw: string | undefined): RoomStatus {
  const normalized = (raw ?? "").trim();
  if (
    normalized === "open" ||
    normalized === "closed" ||
    normalized === "archived"
  ) {
    return normalized;
  }
  return "open";
}

function parseCustomFields(raw: string | undefined): CustomFieldDef[] {
  const parsed = safeJsonParse<unknown[]>(raw, []);
  const fields: CustomFieldDef[] = [];

  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id : String(obj.id ?? "");
    const label =
      typeof obj.label === "string" ? obj.label : String(obj.label ?? "");
    if (!id.trim() && !label.trim()) {
      continue;
    }
    const type = obj.type === "select" ? "select" : "text";
    const options = Array.isArray(obj.options)
      ? obj.options.map((opt) => String(opt ?? ""))
      : [];
    const required = Boolean(obj.required);

    fields.push({
      id: id || label,
      label: label || id,
      type,
      options,
      required,
    });
  }

  return fields;
}

function parseOrderedGroups(raw: string | undefined): Record<string, boolean> {
  const parsed = safeJsonParse<Record<string, unknown>>(raw, {});
  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(parsed)) {
    result[key] = Boolean(value);
  }
  return result;
}

function parseCustomValues(raw: string | undefined): Record<string, string> {
  const parsed = safeJsonParse<Record<string, unknown>>(raw, {});
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== null && value !== undefined) {
      result[key] = String(value);
    }
  }
  return result;
}

function parseNonNegativeNumber(raw: string | undefined, fallback = 0): number {
  const cleaned = (raw ?? "").trim().replace(/,/g, "");
  if (!cleaned) return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function parsePositiveInt(raw: string | undefined, fallback = 1): number {
  const cleaned = (raw ?? "").trim().replace(/,/g, "");
  if (!cleaned) return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed >= 1
    ? Math.floor(parsed)
    : fallback;
}

function parseSheetBoolean(raw: string | undefined): boolean {
  const normalized = (raw ?? "").trim().toUpperCase();
  return normalized === "TRUE" || normalized === "1" || normalized === "YES";
}

/**
 * Serializes a `RoomRecord` into a 15-column `Rooms` sheet row.
 */
export function serializeRoomRow(room: RoomRecord): string[] {
  return [
    room.roomId,
    room.hostNickname,
    room.orderDate,
    room.restaurantName,
    room.paymentMethod,
    room.menuNote,
    JSON.stringify(room.customFields ?? []),
    room.roomPasswordHash,
    room.hostCodeHash,
    room.status,
    room.hostNotes,
    JSON.stringify(room.orderedGroups ?? {}),
    room.createdAt,
    room.closedAt,
    room.archivedAt,
  ];
}

/**
 * Parses a `Rooms` sheet row into a `RoomRecord`, tolerating trailing omitted cells and corrupt JSON.
 */
export function parseRoomRow(row: string[]): RoomRecord {
  return {
    roomId: row[0] ?? "",
    hostNickname: row[1] ?? "",
    orderDate: row[2] ?? "",
    restaurantName: row[3] ?? "",
    paymentMethod: row[4] ?? "",
    menuNote: row[5] ?? "",
    customFields: parseCustomFields(row[6]),
    roomPasswordHash: row[7] ?? "",
    hostCodeHash: row[8] ?? "",
    status: parseRoomStatus(row[9]),
    hostNotes: row[10] ?? "",
    orderedGroups: parseOrderedGroups(row[11]),
    createdAt: row[12] ?? "",
    closedAt: row[13] ?? "",
    archivedAt: row[14] ?? "",
  };
}

/**
 * Serializes an `OrderItemRecord` into a 13-column `OrderItems` sheet row.
 */
export function serializeOrderItemRow(item: OrderItemRecord): string[] {
  return [
    item.itemId,
    item.roomId,
    item.nickname,
    item.itemName,
    String(item.unitPrice),
    String(item.quantity),
    JSON.stringify(item.customValues ?? {}),
    item.customValuesReadable,
    item.paidByJoiner ? "TRUE" : "FALSE",
    item.confirmedByHost ? "TRUE" : "FALSE",
    item.createdAt,
    item.updatedAt,
    item.paidMethod ?? "",
  ];
}

/**
 * Parses an `OrderItems` sheet row into an `OrderItemRecord`, tolerating trailing omitted cells and corrupt JSON.
 */
export function parseOrderItemRow(row: string[]): OrderItemRecord {
  return {
    itemId: row[0] ?? "",
    roomId: row[1] ?? "",
    nickname: row[2] ?? "",
    itemName: row[3] ?? "",
    unitPrice: parseNonNegativeNumber(row[4], 0),
    quantity: parsePositiveInt(row[5], 1),
    customValues: parseCustomValues(row[6]),
    customValuesReadable: row[7] ?? "",
    paidByJoiner: parseSheetBoolean(row[8]),
    confirmedByHost: parseSheetBoolean(row[9]),
    createdAt: row[10] ?? "",
    updatedAt: row[11] ?? "",
    paidMethod: row[12] ?? "",
  };
}

/**
 * Serializes a `MenuCatalogItem` into a 4-column `MenuCatalog` sheet row.
 */
export function serializeMenuCatalogRow(item: MenuCatalogItem): string[] {
  return [
    item.restaurantName,
    item.itemName,
    String(item.unitPrice),
    item.lastOrderedAt,
  ];
}

/**
 * Parses a `MenuCatalog` sheet row into a `MenuCatalogItem`.
 */
export function parseMenuCatalogRow(row: string[]): MenuCatalogItem {
  return {
    restaurantName: row[0] ?? "",
    itemName: row[1] ?? "",
    unitPrice: parseNonNegativeNumber(row[2], 0),
    lastOrderedAt: row[3] ?? "",
  };
}

export async function readBatchRanges(
  adapter: SheetsAdapter,
  ranges: string[],
): Promise<Record<string, string[][]>> {
  if (ranges.length === 0) return {};
  if (adapter.batchGetValues) {
    return adapter.batchGetValues(ranges);
  }

  const entries = await Promise.all(
    ranges.map(async (range) => [range, await adapter.getValues(range)] as const),
  );
  return Object.fromEntries(entries);
}

/**
 * Ensures all required sheet tabs (`Rooms`, `OrderItems`, `MenuCatalog`) exist
 * and populates row 1 headers on any tab whose first row is empty.
 */
export async function ensureSheetStructure(
  adapter: SheetsAdapter,
): Promise<void> {
  const existingTitles = await adapter.getSheetTitles();
  const existingSet = new Set(existingTitles);

  const missingTitles = TAB_SCHEMA.map((tab) => tab.title).filter(
    (title) => !existingSet.has(title),
  );
  if (missingTitles.length > 0) {
    await adapter.createSheets(missingTitles);
  }

  const headerRangesToCheck = TAB_SCHEMA.filter(({ title }) =>
    existingSet.has(title),
  ).map(({ title }) => `${title}!1:1`);
  const existingHeaderMap = await readBatchRanges(adapter, headerRangesToCheck);

  const headerWrites: Promise<void>[] = [];
  for (const { title, headers } of TAB_SCHEMA) {
    let needsHeaderWrite = !existingSet.has(title);
    if (!needsHeaderWrite) {
      const headerRows = existingHeaderMap[`${title}!1:1`] ?? [];
      const firstRow = headerRows[0];
      needsHeaderWrite =
        !firstRow ||
        firstRow.every((cell) => cell.trim() === "") ||
        firstRow.length < headers.length;
    }

    if (needsHeaderWrite) {
      headerWrites.push(
        adapter.updateValues(buildRowRange(title, 1, headers.length), [
          headers,
        ]),
      );
    }
  }

  if (headerWrites.length > 0) {
    await Promise.all(headerWrites);
  }
}
