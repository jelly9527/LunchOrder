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

  private async findLiveRow(
    sheetTitle: string,
    predicate: (row: string[]) => boolean,
  ): Promise<{ rowNumber: number; row: string[] } | null> {
    const rows = await this.adapter.getValues(sheetTitle);
    for (let index = 1; index < rows.length; index += 1) {
      const row = rows[index];
      if (row && predicate(row)) {
        return { rowNumber: index + 1, row };
      }
    }
    return null;
  }

  /**
   * Returns all `open` and `closed` rooms sorted newest-first alongside aggregated
   * item quantities and unique participant counts, excluding `archived` rooms.
   */
  async listActiveRooms(): Promise<ActiveRoomSummary[]> {
    await this.ensureInitialized();

    const [roomRows, itemRows] = await Promise.all([
      this.readDataRows(SHEET_TABS.ROOMS),
      this.readDataRows(SHEET_TABS.ORDER_ITEMS),
    ]);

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
   * Appends a new order item and upserts `(restaurantName, itemName)` into `MenuCatalog`.
   */
  async addOrderItem(
    item: OrderItemRecord,
    restaurantName: string,
  ): Promise<OrderItemRecord> {
    await this.ensureInitialized();
    await this.adapter.appendValues(
      buildAppendRange(SHEET_TABS.ORDER_ITEMS, ORDER_ITEM_HEADERS.length),
      [serializeOrderItemRow(item)],
    );

    if (restaurantName.trim() && item.itemName.trim()) {
      await this.upsertMenuCatalogItem(
        restaurantName,
        item.itemName,
        item.unitPrice,
        item.updatedAt || item.createdAt,
      );
    }

    return item;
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

let repositoryInstance: LunchOrderRepository | null = null;

/**
 * Returns the singleton `LunchOrderRepository` backed by the live Google Sheets adapter.
 */
export function getRepository(): LunchOrderRepository {
  if (!repositoryInstance) {
    repositoryInstance = new LunchOrderRepository(createGoogleSheetsAdapter());
  }
  return repositoryInstance;
}
