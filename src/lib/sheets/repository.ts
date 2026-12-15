import { normalizeLookupKey } from "@/lib/catalog";
import {
  createGoogleSheetsAdapter,
  type SheetsAdapter,
} from "@/lib/sheets/client";
import {
  buildAppendRange,
  buildRowRange,
  ensureSheetStructure,
  MENU_CATALOG_HEADERS,
  ORDER_ITEM_HEADERS,
  parseMenuCatalogRow,
  parseOrderItemRow,
  parseRoomRow,
  readBatchRanges,
  ROOM_HEADERS,
  serializeMenuCatalogRow,
  serializeOrderItemRow,
  serializeRoomRow,
  SHEET_TABS,
} from "@/lib/sheets/schema";
import type {
  MenuCatalogItem,
  OrderItemRecord,
  RoomRecord,
} from "@/lib/types";

export interface ActiveRoomSummary {
  room: RoomRecord;
  itemCount: number;
  participantCount: number;
}

function compareDescIso(a: string, b: string): number {
  const timeA = Date.parse(a);
  const timeB = Date.parse(b);
  if (Number.isFinite(timeA) && Number.isFinite(timeB)) {
    return timeB - timeA;
  }
  return b.localeCompare(a);
}

/**
 * Repository managing Rooms, OrderItems, and MenuCatalog persistence in Google Sheets.
 * Always resolves live 1-based row numbers by record ID before mutating or deleting rows.
 */
export class LunchOrderRepository {
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  constructor(private readonly adapter: SheetsAdapter) {}

  /**
   * Ensures required tabs and headers exist, caching completion per repository instance.
   */
  async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return;
    }

    if (!this.initPromise) {
      this.initPromise = ensureSheetStructure(this.adapter)
        .then(() => {
          this.initialized = true;
        })
        .finally(() => {
          this.initPromise = null;
        });
    }

    return this.initPromise;
  }

  private async readDataRows(sheetTitle: string): Promise<string[][]> {
    const rows = await this.adapter.getValues(sheetTitle);
    return rows
      .slice(1)
      .filter((row) => row.some((cell) => cell.trim() !== ""));
  }

  private async findLiveRowInValues(
    rows: string[][],
    predicate: (row: string[]) => boolean,
  ): Promise<{ rowNumber: number; row: string[] } | null> {
    for (let index = 1; index < rows.length; index += 1) {
      const row = rows[index];
      if (row && predicate(row)) {
        return { rowNumber: index + 1, row };
      }
    }
    return null;
  }

  private async findLiveRow(
    sheetTitle: string,
    predicate: (row: string[]) => boolean,
  ): Promise<{ rowNumber: number; row: string[] } | null> {
    const rows = await this.adapter.getValues(sheetTitle);
    return this.findLiveRowInValues(rows, predicate);
  }

  private extractDataRows(rows: string[][]): string[][] {
    return rows
      .slice(1)
      .filter((row) => row.some((cell) => cell.trim() !== ""));
  }

  /**
   * Returns all `open` and `closed` rooms sorted newest-first alongside aggregated
   * item quantities and unique participant counts, excluding `archived` rooms.
   */
  async listActiveRooms(): Promise<ActiveRoomSummary[]> {
    await this.ensureInitialized();

    const batch = await readBatchRanges(this.adapter, [
      SHEET_TABS.ROOMS,
      SHEET_TABS.ORDER_ITEMS,
    ]);
    const roomRows = this.extractDataRows(batch[SHEET_TABS.ROOMS] ?? []);
    const itemRows = this.extractDataRows(batch[SHEET_TABS.ORDER_ITEMS] ?? []);

    const statsByRoom = new Map<
      string,
      { itemCount: number; participants: Set<string> }
    >();

    for (const row of itemRows) {
      const item = parseOrderItemRow(row);
      const roomKey = item.roomId.trim();
      if (!roomKey || !item.itemId.trim()) continue;

      let stats = statsByRoom.get(roomKey);
      if (!stats) {
        stats = { itemCount: 0, participants: new Set<string>() };
        statsByRoom.set(roomKey, stats);
      }

      stats.itemCount += item.quantity;
      const trimmedNickname = item.nickname.trim();
      if (trimmedNickname) {
        stats.participants.add(trimmedNickname);
      }
    }

    const activeRooms: ActiveRoomSummary[] = [];
    for (const row of roomRows) {
      const room = parseRoomRow(row);
      const roomKey = room.roomId.trim();
      if (!roomKey || room.status === "archived") {
        continue;
      }

      const stats = statsByRoom.get(roomKey);
      activeRooms.push({
        room,
        itemCount: stats?.itemCount ?? 0,
        participantCount: stats?.participants.size ?? 0,
      });
    }

    activeRooms.sort((a, b) => {
      const createdDiff = compareDescIso(a.room.createdAt, b.room.createdAt);
      if (createdDiff !== 0) {
        return createdDiff;
      }
      return b.room.orderDate.localeCompare(a.room.orderDate);
    });

    return activeRooms;
  }

  /**
   * Fetches a single room by `roomId`, or `null` if not found.
   */
  async getRoomById(roomId: string): Promise<RoomRecord | null> {
    await this.ensureInitialized();
    const targetId = roomId.trim();
    if (!targetId) return null;

    const match = await this.findLiveRow(
      SHEET_TABS.ROOMS,
      (row) => (row[0] ?? "").trim() === targetId,
    );
    return match ? parseRoomRow(match.row) : null;
  }

  /**
   * Fetches room metadata, room items, and matching restaurant catalog items in a single batch read.
   */
  async getRoomBundle(
    roomId: string,
    shouldIncludeDetails: (room: RoomRecord) => boolean,
  ): Promise<{
    room: RoomRecord;
    items: OrderItemRecord[];
    catalogItems: MenuCatalogItem[];
  } | null> {
    await this.ensureInitialized();
    const targetId = roomId.trim();
    if (!targetId) return null;

    const batch = await readBatchRanges(this.adapter, [
      SHEET_TABS.ROOMS,
      SHEET_TABS.ORDER_ITEMS,
      SHEET_TABS.MENU_CATALOG,
    ]);
    const match = await this.findLiveRowInValues(
      batch[SHEET_TABS.ROOMS] ?? [],
      (row) => (row[0] ?? "").trim() === targetId,
    );
    if (!match) {
      return null;
    }

    const room = parseRoomRow(match.row);
    if (room.status === "archived" || !shouldIncludeDetails(room)) {
      return { room, items: [], catalogItems: [] };
    }

    const items: OrderItemRecord[] = [];
    for (const row of this.extractDataRows(batch[SHEET_TABS.ORDER_ITEMS] ?? [])) {
      const item = parseOrderItemRow(row);
      if (item.itemId.trim() && item.roomId.trim() === room.roomId.trim()) {
        items.push(item);
      }
    }

    const targetRestaurantKey = normalizeLookupKey(room.restaurantName);
    const catalogItems: MenuCatalogItem[] = [];
    if (targetRestaurantKey) {
      for (const row of this.extractDataRows(
        batch[SHEET_TABS.MENU_CATALOG] ?? [],
      )) {
        const catalogItem = parseMenuCatalogRow(row);
        if (
          catalogItem.itemName.trim() &&
          normalizeLookupKey(catalogItem.restaurantName) === targetRestaurantKey
        ) {
          catalogItems.push(catalogItem);
        }
      }
      catalogItems.sort((a, b) =>
        compareDescIso(a.lastOrderedAt, b.lastOrderedAt),
      );
    }

    return { room, items, catalogItems };
  }

  /**
   * Appends a new room row to the `Rooms` tab.
   */
  async createRoom(room: RoomRecord): Promise<RoomRecord> {
    await this.ensureInitialized();
    await this.adapter.appendValues(
      buildAppendRange(SHEET_TABS.ROOMS, ROOM_HEADERS.length),
      [serializeRoomRow(room)],
    );
    return room;
  }

  /**
   * Reads `Rooms` once, resolves `roomId`'s live 1-based row index, invokes `planUpdate`
   * (skipping writes when rejected or unchanged), and writes the updated row in place.
   */
  async mutateActiveRoom<TFailure>(
    roomId: string,
    planUpdate: (
      current: RoomRecord,
    ) =>
      | { ok: true; updated: RoomRecord; skipWrite?: boolean }
      | { ok: false; failure: TFailure },
  ): Promise<
    | { status: "not_found" }
    | { status: "rejected"; failure: TFailure }
    | { status: "updated"; room: RoomRecord }
  > {
    await this.ensureInitialized();
    const targetId = roomId.trim();
    if (!targetId) return { status: "not_found" };

    const match = await this.findLiveRow(
      SHEET_TABS.ROOMS,
      (row) => (row[0] ?? "").trim() === targetId,
    );
    if (!match) {
      return { status: "not_found" };
    }

    const current = parseRoomRow(match.row);
    if (current.status === "archived") {
      return { status: "not_found" };
    }

    const plan = planUpdate(current);
    if (!plan.ok) {
      return { status: "rejected", failure: plan.failure };
    }

    if (!plan.skipWrite) {
      await this.adapter.updateValues(
        buildRowRange(SHEET_TABS.ROOMS, match.rowNumber, ROOM_HEADERS.length),
        [serializeRoomRow(plan.updated)],
      );
    }

    return { status: "updated", room: plan.updated };
  }

  /**
   * Re-reads the `Rooms` sheet, locates `roomId`'s live 1-based row index,
   * applies `updater`, and writes the updated row back in place.
   */
  async updateRoom(
    roomId: string,
    updater: (current: RoomRecord) => RoomRecord,
  ): Promise<RoomRecord | null> {
    await this.ensureInitialized();
    const targetId = roomId.trim();
    if (!targetId) return null;

    const match = await this.findLiveRow(
      SHEET_TABS.ROOMS,
      (row) => (row[0] ?? "").trim() === targetId,
    );
    if (!match) {
      return null;
    }

    const current = parseRoomRow(match.row);
    const updated = updater(current);
    await this.adapter.updateValues(
      buildRowRange(SHEET_TABS.ROOMS, match.rowNumber, ROOM_HEADERS.length),
      [serializeRoomRow(updated)],
    );
    return updated;
  }

  /**
   * Lists all order items belonging to `roomId`.
   */
  async listOrderItemsByRoom(roomId: string): Promise<OrderItemRecord[]> {
    await this.ensureInitialized();
    const targetRoomId = roomId.trim();
    if (!targetRoomId) return [];

    const rows = await this.readDataRows(SHEET_TABS.ORDER_ITEMS);
    const items: OrderItemRecord[] = [];
    for (const row of rows) {
      const item = parseOrderItemRow(row);
      if (item.itemId.trim() && item.roomId.trim() === targetRoomId) {
        items.push(item);
      }
    }
    return items;
  }

  /**
   * Fetches a single order item matching `(roomId, itemId)`, or `null` if not found.
   */
  async getOrderItemById(
    roomId: string,
    itemId: string,
  ): Promise<OrderItemRecord | null> {
    await this.ensureInitialized();
    const targetRoomId = roomId.trim();
    const targetItemId = itemId.trim();
    if (!targetRoomId || !targetItemId) return null;

    const match = await this.findLiveRow(
      SHEET_TABS.ORDER_ITEMS,
      (row) =>
        (row[0] ?? "").trim() === targetItemId &&
        (row[1] ?? "").trim() === targetRoomId,
    );
    return match ? parseOrderItemRow(match.row) : null;
  }

  /**
   * Appends a new order item and upserts `(restaurantName, itemName)` into `MenuCatalog` in parallel.
   */
  async addOrderItem(
    item: OrderItemRecord,
    restaurantName: string,
  ): Promise<OrderItemRecord> {
    await this.ensureInitialized();
    const writes: Promise<void>[] = [
      this.adapter.appendValues(
        buildAppendRange(SHEET_TABS.ORDER_ITEMS, ORDER_ITEM_HEADERS.length),
        [serializeOrderItemRow(item)],
      ),
    ];

    if (restaurantName.trim() && item.itemName.trim()) {
      writes.push(
        this.upsertMenuCatalogItem(
          restaurantName,
          item.itemName,
          item.unitPrice,
          item.updatedAt || item.createdAt,
        ),
      );
    }

    await Promise.all(writes);
    return item;
  }

  /**
   * Reads `Rooms` and `OrderItems` in one batch, resolves live rows, validates via
   * `authorizeAndPlan`, and writes the updated `OrderItem` (plus `MenuCatalog` if changed) in parallel.
   */
  async mutateOrderItemWithRoom<TFailure>(
    roomId: string,
    itemId: string,
    authorizeRoom: (
      room: RoomRecord,
    ) => { ok: true } | { ok: false; failure: TFailure },
    authorizeAndPlan: (
      room: RoomRecord,
      current: OrderItemRecord,
    ) =>
      | { ok: true; updated: OrderItemRecord }
      | { ok: false; failure: TFailure },
  ): Promise<
    | { status: "not_found"; reason: "room" | "item" }
    | { status: "rejected"; failure: TFailure }
    | { status: "updated"; item: OrderItemRecord }
  > {
    await this.ensureInitialized();
    const targetRoomId = roomId.trim();
    const targetItemId = itemId.trim();
    if (!targetRoomId || !targetItemId) {
      return { status: "not_found", reason: "room" };
    }

    const batch = await readBatchRanges(this.adapter, [
      SHEET_TABS.ROOMS,
      SHEET_TABS.ORDER_ITEMS,
    ]);
    const roomMatch = await this.findLiveRowInValues(
      batch[SHEET_TABS.ROOMS] ?? [],
      (row) => (row[0] ?? "").trim() === targetRoomId,
    );
    if (!roomMatch) {
      return { status: "not_found", reason: "room" };
    }

    const room = parseRoomRow(roomMatch.row);
    if (room.status === "archived") {
      return { status: "not_found", reason: "room" };
    }

    const roomAuth = authorizeRoom(room);
    if (!roomAuth.ok) {
      return { status: "rejected", failure: roomAuth.failure };
    }

    const itemMatch = await this.findLiveRowInValues(
      batch[SHEET_TABS.ORDER_ITEMS] ?? [],
      (row) =>
        (row[0] ?? "").trim() === targetItemId &&
        (row[1] ?? "").trim() === room.roomId.trim(),
    );
    if (!itemMatch) {
      return { status: "not_found", reason: "item" };
    }

    const current = parseOrderItemRow(itemMatch.row);
    const plan = authorizeAndPlan(room, current);
    if (!plan.ok) {
      return { status: "rejected", failure: plan.failure };
    }

    const { updated } = plan;
    const writes: Promise<void>[] = [
      this.adapter.updateValues(
        buildRowRange(
          SHEET_TABS.ORDER_ITEMS,
          itemMatch.rowNumber,
          ORDER_ITEM_HEADERS.length,
        ),
        [serializeOrderItemRow(updated)],
      ),
    ];

    const catalogChanged =
      updated.itemName.trim() !== current.itemName.trim() ||
      updated.unitPrice !== current.unitPrice;
    if (
      catalogChanged &&
      room.restaurantName.trim() &&
      updated.itemName.trim()
    ) {
      writes.push(
        this.upsertMenuCatalogItem(
          room.restaurantName,
          updated.itemName,
          updated.unitPrice,
          updated.updatedAt || new Date().toISOString(),
        ),
      );
    }

    await Promise.all(writes);
    return { status: "updated", item: updated };
  }

  /**
   * Reads `Rooms` and `OrderItems` in one batch, resolves live rows, validates via
   * `authorize`, and deletes the `OrderItem` row.
   */
  async deleteOrderItemWithRoom<TFailure>(
    roomId: string,
    itemId: string,
    authorizeRoom: (
      room: RoomRecord,
    ) => { ok: true } | { ok: false; failure: TFailure },
    authorizeItem: (
      room: RoomRecord,
      current: OrderItemRecord,
    ) => { ok: true } | { ok: false; failure: TFailure },
  ): Promise<
    | { status: "not_found"; reason: "room" | "item" }
    | { status: "rejected"; failure: TFailure }
    | { status: "deleted" }
  > {
    await this.ensureInitialized();
    const targetRoomId = roomId.trim();
    const targetItemId = itemId.trim();
    if (!targetRoomId || !targetItemId) {
      return { status: "not_found", reason: "room" };
    }

    const batch = await readBatchRanges(this.adapter, [
      SHEET_TABS.ROOMS,
      SHEET_TABS.ORDER_ITEMS,
    ]);
    const roomMatch = await this.findLiveRowInValues(
      batch[SHEET_TABS.ROOMS] ?? [],
      (row) => (row[0] ?? "").trim() === targetRoomId,
    );
    if (!roomMatch) {
      return { status: "not_found", reason: "room" };
    }

    const room = parseRoomRow(roomMatch.row);
    if (room.status === "archived") {
      return { status: "not_found", reason: "room" };
    }

    const roomAuth = authorizeRoom(room);
    if (!roomAuth.ok) {
      return { status: "rejected", failure: roomAuth.failure };
    }

    const itemMatch = await this.findLiveRowInValues(
      batch[SHEET_TABS.ORDER_ITEMS] ?? [],
      (row) =>
        (row[0] ?? "").trim() === targetItemId &&
        (row[1] ?? "").trim() === room.roomId.trim(),
    );
    if (!itemMatch) {
      return { status: "not_found", reason: "item" };
    }

    const current = parseOrderItemRow(itemMatch.row);
    const decision = authorizeItem(room, current);
    if (!decision.ok) {
      return { status: "rejected", failure: decision.failure };
    }

    await this.adapter.deleteRow(SHEET_TABS.ORDER_ITEMS, itemMatch.rowNumber);
    return { status: "deleted" };
  }

  /**
   * Re-reads `OrderItems`, resolves the live 1-based row index by `(roomId, itemId)`,
   * updates the row, and syncs `MenuCatalog` when `itemName` or `unitPrice` changes.
   */
  async updateOrderItem(
    roomId: string,
    itemId: string,
    restaurantName: string,
    updater: (current: OrderItemRecord) => OrderItemRecord,
  ): Promise<OrderItemRecord | null> {
    await this.ensureInitialized();
    const targetRoomId = roomId.trim();
    const targetItemId = itemId.trim();
    if (!targetRoomId || !targetItemId) return null;

    const match = await this.findLiveRow(
      SHEET_TABS.ORDER_ITEMS,
      (row) =>
        (row[0] ?? "").trim() === targetItemId &&
        (row[1] ?? "").trim() === targetRoomId,
    );
    if (!match) {
      return null;
    }

    const current = parseOrderItemRow(match.row);
    const updated = updater(current);
    await this.adapter.updateValues(
      buildRowRange(
        SHEET_TABS.ORDER_ITEMS,
        match.rowNumber,
        ORDER_ITEM_HEADERS.length,
      ),
      [serializeOrderItemRow(updated)],
    );

    const catalogChanged =
      updated.itemName.trim() !== current.itemName.trim() ||
      updated.unitPrice !== current.unitPrice;
    if (catalogChanged && restaurantName.trim() && updated.itemName.trim()) {
      await this.upsertMenuCatalogItem(
        restaurantName,
        updated.itemName,
        updated.unitPrice,
        updated.updatedAt || new Date().toISOString(),
      );
    }

    return updated;
  }

  /**
   * Re-reads `OrderItems`, resolves the live 1-based row index by `(roomId, itemId)`,
   * and deletes that row from the sheet.
   */
  async deleteOrderItem(roomId: string, itemId: string): Promise<boolean> {
    await this.ensureInitialized();
    const targetRoomId = roomId.trim();
    const targetItemId = itemId.trim();
    if (!targetRoomId || !targetItemId) return false;

    const match = await this.findLiveRow(
      SHEET_TABS.ORDER_ITEMS,
      (row) =>
        (row[0] ?? "").trim() === targetItemId &&
        (row[1] ?? "").trim() === targetRoomId,
    );
    if (!match) {
      return false;
    }

    await this.adapter.deleteRow(SHEET_TABS.ORDER_ITEMS, match.rowNumber);
    return true;
  }

  /**
   * Lists historical menu catalog items for `restaurantName` (case-insensitive, trimmed).
   */
  async listMenuCatalogByRestaurant(
    restaurantName: string,
  ): Promise<MenuCatalogItem[]> {
    await this.ensureInitialized();
    const targetKey = normalizeLookupKey(restaurantName);
    if (!targetKey) return [];

    const rows = await this.readDataRows(SHEET_TABS.MENU_CATALOG);
    const items: MenuCatalogItem[] = [];
    for (const row of rows) {
      const item = parseMenuCatalogRow(row);
      if (
        item.itemName.trim() &&
        normalizeLookupKey(item.restaurantName) === targetKey
      ) {
        items.push(item);
      }
    }

    items.sort((a, b) => compareDescIso(a.lastOrderedAt, b.lastOrderedAt));
    return items;
  }

  /**
   * Lists unique historical restaurant names across `MenuCatalog` and `Rooms`
   * in a single batch read, ordered by most recently used.
   */
  async listKnownRestaurants(): Promise<string[]> {
    await this.ensureInitialized();

    const batch = await readBatchRanges(this.adapter, [
      SHEET_TABS.MENU_CATALOG,
      SHEET_TABS.ROOMS,
    ]);

    const byKey = new Map<string, { name: string; lastUsedAt: string }>();

    const recordRestaurant = (rawName: string, timestamp: string) => {
      const trimmed = rawName.trim();
      const key = normalizeLookupKey(trimmed);
      if (!key) return;

      const existing = byKey.get(key);
      if (!existing || compareDescIso(timestamp, existing.lastUsedAt) < 0) {
        byKey.set(key, { name: trimmed, lastUsedAt: timestamp });
      }
    };

    for (const row of this.extractDataRows(
      batch[SHEET_TABS.MENU_CATALOG] ?? [],
    )) {
      const item = parseMenuCatalogRow(row);
      recordRestaurant(item.restaurantName, item.lastOrderedAt);
    }

    for (const row of this.extractDataRows(batch[SHEET_TABS.ROOMS] ?? [])) {
      const room = parseRoomRow(row);
      recordRestaurant(room.restaurantName, room.createdAt);
    }

    return Array.from(byKey.values())
      .sort((a, b) => compareDescIso(a.lastUsedAt, b.lastUsedAt))
      .map((entry) => entry.name);
  }

  /**
   * Upserts an item into `MenuCatalog` matched by normalized `(restaurantName, itemName)`.
   */
  async upsertMenuCatalogItem(
    restaurantName: string,
    itemName: string,
    unitPrice: number,
    timestamp: string,
  ): Promise<void> {
    await this.ensureInitialized();
    const trimmedRestaurant = restaurantName.trim();
    const trimmedItem = itemName.trim();
    const targetRestaurantKey = normalizeLookupKey(trimmedRestaurant);
    const targetItemKey = normalizeLookupKey(trimmedItem);
    if (!targetRestaurantKey || !targetItemKey) {
      return;
    }

    const match = await this.findLiveRow(
      SHEET_TABS.MENU_CATALOG,
      (row) =>
        normalizeLookupKey(row[0] ?? "") === targetRestaurantKey &&
        normalizeLookupKey(row[1] ?? "") === targetItemKey,
    );

    if (match) {
      const existing = parseMenuCatalogRow(match.row);
      const updated: MenuCatalogItem = {
        restaurantName: existing.restaurantName.trim() || trimmedRestaurant,
        itemName: existing.itemName.trim() || trimmedItem,
        unitPrice,
        lastOrderedAt: timestamp,
      };
      await this.adapter.updateValues(
        buildRowRange(
          SHEET_TABS.MENU_CATALOG,
          match.rowNumber,
          MENU_CATALOG_HEADERS.length,
        ),
        [serializeMenuCatalogRow(updated)],
      );
      return;
    }

    await this.adapter.appendValues(
      buildAppendRange(SHEET_TABS.MENU_CATALOG, MENU_CATALOG_HEADERS.length),
      [
        serializeMenuCatalogRow({
          restaurantName: trimmedRestaurant,
          itemName: trimmedItem,
          unitPrice,
          lastOrderedAt: timestamp,
        }),
      ],
    );
  }
}

const globalForRepo = globalThis as typeof globalThis & {
  __lunchOrderRepo?: LunchOrderRepository;
};

/**
 * Returns the singleton `LunchOrderRepository` backed by the live Google Sheets adapter.
 * Stored on `globalThis` so initialized schema state persists across Next.js route chunks/HMR.
 */
export function getRepository(): LunchOrderRepository {
  if (!globalForRepo.__lunchOrderRepo) {
    globalForRepo.__lunchOrderRepo = new LunchOrderRepository(
      createGoogleSheetsAdapter(),
    );
  }
  return globalForRepo.__lunchOrderRepo;
}
