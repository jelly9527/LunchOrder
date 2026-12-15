import { afterEach, describe, expect, it } from "vitest";
import {
  createGoogleSheetsAdapter,
  normalizePrivateKey,
  type SheetsAdapter,
} from "@/lib/sheets/client";
import { LunchOrderRepository } from "@/lib/sheets/repository";
import {
  MENU_CATALOG_HEADERS,
  ORDER_ITEM_HEADERS,
  ROOM_HEADERS,
  SHEET_TABS,
  safeJsonParse,
} from "@/lib/sheets/schema";
import type { OrderItemRecord, RoomRecord } from "@/lib/types";

class FakeSheetsAdapter implements SheetsAdapter {
  private readonly sheets = new Map<string, string[][]>();
  public getSheetTitlesCalls = 0;
  public createSheetsCalls = 0;
  public getValuesCalls = 0;
  public batchGetValuesCalls = 0;
  public appendValuesCalls = 0;
  public updateValuesCalls = 0;
  public deleteRowCalls = 0;

  seedSheet(title: string, rows: string[][]): void {
    this.sheets.set(
      title,
      rows.map((row) => [...row]),
    );
  }

  getRawRows(title: string): string[][] {
    return (this.sheets.get(title) ?? []).map((row) => [...row]);
  }

  private parseRange(range: string): {
    title: string;
    startRow: number | null;
    endRow: number | null;
  } {
    const bangIndex = range.indexOf("!");
    if (bangIndex === -1) {
      return { title: range, startRow: null, endRow: null };
    }

    const title = range.slice(0, bangIndex).replace(/^'|'$/g, "");
    const a1 = range.slice(bangIndex + 1);
    const rowOnlyMatch = a1.match(/^(\d+):(\d+)$/);
    if (rowOnlyMatch) {
      return {
        title,
        startRow: Number(rowOnlyMatch[1]),
        endRow: Number(rowOnlyMatch[2]),
      };
    }

    const cellRangeMatch = a1.match(/^[A-Z]+(\d+):[A-Z]+(\d+)$/);
    if (cellRangeMatch) {
      return {
        title,
        startRow: Number(cellRangeMatch[1]),
        endRow: Number(cellRangeMatch[2]),
      };
    }

    return { title, startRow: null, endRow: null };
  }

  private trimTrailingEmptyCells(row: string[]): string[] {
    const copy = [...row];
    while (copy.length > 0 && copy[copy.length - 1] === "") {
      copy.pop();
    }
    return copy;
  }

  async getSheetTitles(): Promise<string[]> {
    this.getSheetTitlesCalls += 1;
    return Array.from(this.sheets.keys());
  }

  async createSheets(titles: string[]): Promise<void> {
    this.createSheetsCalls += 1;
    for (const title of titles) {
      if (!this.sheets.has(title)) {
        this.sheets.set(title, []);
      }
    }
  }

  private readRangeRows(range: string): string[][] {
    const { title, startRow, endRow } = this.parseRange(range);
    const rows = this.sheets.get(title);
    if (!rows) {
      throw new Error(`找不到試算表分頁：${title}`);
    }

    const sliced =
      startRow !== null && endRow !== null
        ? rows.slice(startRow - 1, endRow)
        : rows;

    return sliced.map((row) => this.trimTrailingEmptyCells(row));
  }

  async getValues(range: string): Promise<string[][]> {
    this.getValuesCalls += 1;
    return this.readRangeRows(range);
  }

  async batchGetValues(ranges: string[]): Promise<Record<string, string[][]>> {
    this.batchGetValuesCalls += 1;
    const out: Record<string, string[][]> = {};
    for (const range of ranges) {
      out[range] = this.readRangeRows(range);
    }
    return out;
  }

  async appendValues(range: string, values: string[][]): Promise<void> {
    this.appendValuesCalls += 1;
    const { title } = this.parseRange(range);
    const rows = this.sheets.get(title);
    if (!rows) {
      throw new Error(`找不到試算表分頁：${title}`);
    }
    for (const row of values) {
      rows.push([...row]);
    }
  }

  async updateValues(range: string, values: string[][]): Promise<void> {
    this.updateValuesCalls += 1;
    const { title, startRow } = this.parseRange(range);
    const rows = this.sheets.get(title);
    if (!rows) {
      throw new Error(`找不到試算表分頁：${title}`);
    }
    const startIndex = (startRow ?? 1) - 1;
    values.forEach((row, offset) => {
      const targetIndex = startIndex + offset;
      while (rows.length <= targetIndex) {
        rows.push([]);
      }
      rows[targetIndex] = [...row];
    });
  }

  async deleteRow(sheetTitle: string, rowNumber: number): Promise<void> {
    this.deleteRowCalls += 1;
    const rows = this.sheets.get(sheetTitle);
    if (!rows) {
      throw new Error(`找不到試算表分頁：${sheetTitle}`);
    }
    if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > rows.length) {
      throw new Error(`無效的試算表列號：${rowNumber}`);
    }
    rows.splice(rowNumber - 1, 1);
  }
}

function makeRoom(overrides: Partial<RoomRecord> = {}): RoomRecord {
  return {
    roomId: "room-1",
    hostNickname: "小明",
    orderDate: "2026-12-14",
    restaurantName: "八方雲集",
    paymentMethod: "LINE Pay",
    menuNote: "https://example.com/menu",
    customFields: [
      {
        id: "f1",
        label: "辣度",
        type: "select",
        options: ["不辣", "小辣"],
        required: true,
      },
    ],
    roomPasswordHash: "",
    hostCodeHash: "salt:hash",
    status: "open",
    hostNotes: "",
    orderedGroups: {},
    createdAt: "2026-12-14T02:00:00.000Z",
    closedAt: "",
    archivedAt: "",
    ...overrides,
  };
}

function makeOrderItem(overrides: Partial<OrderItemRecord> = {}): OrderItemRecord {
  return {
    itemId: "item-1",
    roomId: "room-1",
    nickname: "Alice",
    itemName: "招牌鍋貼",
    unitPrice: 65,
    quantity: 1,
    customValues: { 辣度: "不辣" },
    customValuesReadable: "辣度: 不辣",
    paidByJoiner: false,
    confirmedByHost: false,
    paidMethod: "",
    createdAt: "2026-12-14T03:00:00.000Z",
    updatedAt: "2026-12-14T03:00:00.000Z",
    ...overrides,
  };
}

describe("LunchOrderRepository - ensureInitialized", () => {
  it("creates missing tabs and writes exact headers on an empty spreadsheet, and is idempotent", async () => {
    const adapter = new FakeSheetsAdapter();
    const repo = new LunchOrderRepository(adapter);

    await repo.ensureInitialized();

    expect(await adapter.getSheetTitles()).toEqual([
      SHEET_TABS.ROOMS,
      SHEET_TABS.ORDER_ITEMS,
      SHEET_TABS.MENU_CATALOG,
    ]);
    expect(adapter.getRawRows(SHEET_TABS.ROOMS)[0]).toEqual(ROOM_HEADERS);
    expect(adapter.getRawRows(SHEET_TABS.ORDER_ITEMS)[0]).toEqual(
      ORDER_ITEM_HEADERS,
    );
    expect(adapter.getRawRows(SHEET_TABS.MENU_CATALOG)[0]).toEqual(
      MENU_CATALOG_HEADERS,
    );

    const callsAfterFirst = {
      titles: adapter.getSheetTitlesCalls,
      creates: adapter.createSheetsCalls,
      updates: adapter.updateValuesCalls,
    };

    // Repeated call on same instance uses cached initialized flag
    await repo.ensureInitialized();
    expect(adapter.getSheetTitlesCalls).toBe(callsAfterFirst.titles);
    expect(adapter.createSheetsCalls).toBe(callsAfterFirst.creates);
    expect(adapter.updateValuesCalls).toBe(callsAfterFirst.updates);

    // Fresh repository instance against already-initialized sheet does not create or overwrite
    const repo2 = new LunchOrderRepository(adapter);
    await repo2.ensureInitialized();
    expect(adapter.createSheetsCalls).toBe(callsAfterFirst.creates);
    expect(adapter.updateValuesCalls).toBe(callsAfterFirst.updates);
  });

  it("retries initialization on the next call if an earlier initialization attempt fails", async () => {
    const adapter = new FakeSheetsAdapter();
    let failOnce = true;
    const flakyAdapter: SheetsAdapter = {
      getSheetTitles: async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error("transient failure");
        }
        return adapter.getSheetTitles();
      },
      createSheets: (titles) => adapter.createSheets(titles),
      getValues: (range) => adapter.getValues(range),
      appendValues: (range, values) => adapter.appendValues(range, values),
      updateValues: (range, values) => adapter.updateValues(range, values),
      deleteRow: (title, rowNum) => adapter.deleteRow(title, rowNum),
    };

    const repo = new LunchOrderRepository(flakyAdapter);
    await expect(repo.ensureInitialized()).rejects.toThrow("transient failure");
    await repo.ensureInitialized();
    expect(await adapter.getSheetTitles()).toEqual([
      SHEET_TABS.ROOMS,
      SHEET_TABS.ORDER_ITEMS,
      SHEET_TABS.MENU_CATALOG,
    ]);
  });

  it("writes header rows when tabs already exist with empty row 1", async () => {
    const adapter = new FakeSheetsAdapter();
    adapter.seedSheet(SHEET_TABS.ROOMS, []);
    adapter.seedSheet(SHEET_TABS.ORDER_ITEMS, [[]]);
    adapter.seedSheet(SHEET_TABS.MENU_CATALOG, []);

    const repo = new LunchOrderRepository(adapter);
    await repo.ensureInitialized();

    expect(adapter.createSheetsCalls).toBe(0);
    expect(adapter.getRawRows(SHEET_TABS.ROOMS)[0]).toEqual(ROOM_HEADERS);
    expect(adapter.getRawRows(SHEET_TABS.ORDER_ITEMS)[0]).toEqual(
      ORDER_ITEM_HEADERS,
    );
    expect(adapter.getRawRows(SHEET_TABS.MENU_CATALOG)[0]).toEqual(
      MENU_CATALOG_HEADERS,
    );
  });
});

describe("LunchOrderRepository - Rooms & listActiveRooms", () => {
  it("lists open and closed rooms newest-first with itemCount and unique trimmed participantCount, excluding archived", async () => {
    const adapter = new FakeSheetsAdapter();
    const repo = new LunchOrderRepository(adapter);

    await repo.createRoom(
      makeRoom({
        roomId: "room-old-open",
        restaurantName: "老張牛肉麵",
        status: "open",
        createdAt: "2026-12-14T01:00:00.000Z",
      }),
    );
    await repo.createRoom(
      makeRoom({
        roomId: "room-new-closed",
        restaurantName: "八方雲集",
        status: "closed",
        createdAt: "2026-12-14T03:00:00.000Z",
        closedAt: "2026-12-14T04:00:00.000Z",
      }),
    );
    await repo.createRoom(
      makeRoom({
        roomId: "room-archived",
        restaurantName: "五十嵐",
        status: "archived",
        createdAt: "2026-12-14T05:00:00.000Z",
        closedAt: "2026-12-14T05:30:00.000Z",
        archivedAt: "2026-12-14T06:00:00.000Z",
      }),
    );

    await repo.addOrderItem(
      makeOrderItem({
        itemId: "i1",
        roomId: "room-old-open",
        nickname: "Alice",
        quantity: 2,
      }),
      "老張牛肉麵",
    );
    await repo.addOrderItem(
      makeOrderItem({
        itemId: "i2",
        roomId: "room-old-open",
        nickname: " Alice ",
        quantity: 3,
      }),
      "老張牛肉麵",
    );
    await repo.addOrderItem(
      makeOrderItem({
        itemId: "i3",
        roomId: "room-old-open",
        nickname: "Bob",
        quantity: 1,
      }),
      "老張牛肉麵",
    );
    await repo.addOrderItem(
      makeOrderItem({
        itemId: "i4",
        roomId: "room-new-closed",
        nickname: "Carol",
        quantity: 4,
      }),
      "八方雲集",
    );
    await repo.addOrderItem(
      makeOrderItem({
        itemId: "i5",
        roomId: "room-archived",
        nickname: "Dave",
        quantity: 2,
      }),
      "五十嵐",
    );

    const active = await repo.listActiveRooms();

    expect(active.map((entry) => entry.room.roomId)).toEqual([
      "room-new-closed",
      "room-old-open",
    ]);
    expect(active[0].itemCount).toBe(4);
    expect(active[0].participantCount).toBe(1);
    expect(active[1].itemCount).toBe(6);
    expect(active[1].participantCount).toBe(2);

    // Archived room still exists in the sheet (soft delete only)
    const archivedRoom = await repo.getRoomById("room-archived");
    expect(archivedRoom?.status).toBe("archived");
  });

  it("updates a room by roomId even after an earlier room row was removed", async () => {
    const adapter = new FakeSheetsAdapter();
    const repo = new LunchOrderRepository(adapter);

    await repo.createRoom(makeRoom({ roomId: "r1", restaurantName: "店家一" }));
    await repo.createRoom(makeRoom({ roomId: "r2", restaurantName: "店家二" }));

    // Simulate earlier row deletion directly in sheet
    await adapter.deleteRow(SHEET_TABS.ROOMS, 2);

    const updated = await repo.updateRoom("r2", (current) => ({
      ...current,
      status: "closed",
      hostNotes: "12:00 準時取餐",
      orderedGroups: { '["招牌鍋貼",65,[]]': true },
      closedAt: "2026-12-14T04:10:00.000Z",
    }));

    expect(updated?.status).toBe("closed");
    expect(updated?.hostNotes).toBe("12:00 準時取餐");
    expect(updated?.orderedGroups).toEqual({ '["招牌鍋貼",65,[]]': true });

    const fetched = await repo.getRoomById("r2");
    expect(fetched?.status).toBe("closed");
    expect(fetched?.hostNotes).toBe("12:00 準時取餐");
    expect(await repo.updateRoom("non-existent", (r) => r)).toBeNull();
  });
});

describe("LunchOrderRepository - OrderItems shifted row resolution", () => {
  it("resolves live row indices by item_id when updating and deleting after earlier rows were deleted", async () => {
    const adapter = new FakeSheetsAdapter();
    const repo = new LunchOrderRepository(adapter);

    await repo.addOrderItem(
      makeOrderItem({
        itemId: "item-a",
        roomId: "room-1",
        nickname: "Alice",
        itemName: "招牌鍋貼",
        unitPrice: 65,
        quantity: 1,
      }),
      "八方雲集",
    );
    await repo.addOrderItem(
      makeOrderItem({
        itemId: "item-b",
        roomId: "room-1",
        nickname: "Bob",
        itemName: "玉米濃湯",
        unitPrice: 35,
        quantity: 1,
      }),
      "八方雲集",
    );
    await repo.addOrderItem(
      makeOrderItem({
        itemId: "item-c",
        roomId: "room-1",
        nickname: "Carol",
        itemName: "酸辣湯",
        unitPrice: 35,
        quantity: 2,
      }),
      "八方雲集",
    );

    // Delete item-a -> item-b shifts from row 3 to row 2, item-c shifts from row 4 to row 3
    expect(await repo.deleteOrderItem("room-1", "item-a")).toBe(true);
    expect(await repo.deleteOrderItem("room-1", "item-a")).toBe(false);

    // Update item-c -> must update row 3 (item-c), leaving item-b untouched
    const updatedC = await repo.updateOrderItem(
      "room-1",
      "item-c",
      "八方雲集",
      (current) => ({
        ...current,
        itemName: "酸辣湯",
        unitPrice: 40,
        quantity: 3,
        paidByJoiner: true,
        updatedAt: "2026-12-14T04:30:00.000Z",
      }),
    );

    expect(updatedC?.unitPrice).toBe(40);
    expect(updatedC?.quantity).toBe(3);
    expect(updatedC?.paidByJoiner).toBe(true);

    const itemB = await repo.getOrderItemById("room-1", "item-b");
    expect(itemB?.itemName).toBe("玉米濃湯");
    expect(itemB?.unitPrice).toBe(35);

    // Delete item-b -> shifts item-c to row 2
    expect(await repo.deleteOrderItem("room-1", "item-b")).toBe(true);

    const remaining = await repo.listOrderItemsByRoom("room-1");
    expect(remaining).toHaveLength(1);
    expect(remaining[0].itemId).toBe("item-c");
    expect(remaining[0].unitPrice).toBe(40);
  });

  it("ignores blank rows when computing live 1-based row numbers for updateOrderItem", async () => {
    const adapter = new FakeSheetsAdapter();
    adapter.seedSheet(SHEET_TABS.ROOMS, [ROOM_HEADERS]);
    adapter.seedSheet(SHEET_TABS.ORDER_ITEMS, [
      ORDER_ITEM_HEADERS,
      ["item-1", "room-1", "Alice", "鍋貼", "65", "1", "{}", "", "FALSE", "FALSE", "2026-12-14T01:00:00.000Z", "2026-12-14T01:00:00.000Z"],
      [],
      ["item-2", "room-1", "Bob", "水餃", "70", "1", "{}", "", "FALSE", "FALSE", "2026-12-14T02:00:00.000Z", "2026-12-14T02:00:00.000Z"],
    ]);
    adapter.seedSheet(SHEET_TABS.MENU_CATALOG, [MENU_CATALOG_HEADERS]);

    const repo = new LunchOrderRepository(adapter);
    const updated = await repo.updateOrderItem(
      "room-1",
      "item-2",
      "八方雲集",
      (current) => ({ ...current, quantity: 2 }),
    );
    expect(updated?.quantity).toBe(2);

    const items = await repo.listOrderItemsByRoom("room-1");
    expect(items).toHaveLength(2);
    expect(items[1].itemId).toBe("item-2");
    expect(items[1].quantity).toBe(2);
  });
});

describe("LunchOrderRepository - MenuCatalog upsert & lookup", () => {
  it("matches (restaurantName, itemName) case-insensitively and trimmed without creating duplicate rows", async () => {
    const adapter = new FakeSheetsAdapter();
    const repo = new LunchOrderRepository(adapter);

    await repo.upsertMenuCatalogItem(
      "八方雲集",
      "招牌鍋貼",
      65,
      "2026-12-14T03:00:00.000Z",
    );
    await repo.upsertMenuCatalogItem(
      " 八方雲集 ",
      " 招牌鍋貼 ",
      70,
      "2026-12-14T05:00:00.000Z",
    );

    await repo.upsertMenuCatalogItem(
      "McDonald's",
      "Big Mac",
      75,
      "2026-12-14T03:00:00.000Z",
    );
    await repo.upsertMenuCatalogItem(
      " mcdonald's ",
      " BIG MAC ",
      80,
      "2026-12-14T06:00:00.000Z",
    );

    const catalogRows = adapter.getRawRows(SHEET_TABS.MENU_CATALOG);
    // 1 header row + 2 deduplicated catalog items
    expect(catalogRows).toHaveLength(3);

    const bafangItems = await repo.listMenuCatalogByRestaurant("  八方雲集  ");
    expect(bafangItems).toEqual([
      {
        restaurantName: "八方雲集",
        itemName: "招牌鍋貼",
        unitPrice: 70,
        lastOrderedAt: "2026-12-14T05:00:00.000Z",
      },
    ]);

    const mcdItems = await repo.listMenuCatalogByRestaurant("MCDONALD'S");
    expect(mcdItems).toEqual([
      {
        restaurantName: "McDonald's",
        itemName: "Big Mac",
        unitPrice: 80,
        lastOrderedAt: "2026-12-14T06:00:00.000Z",
      },
    ]);
  });
});

describe("Schema safe JSON parsing & truncated row tolerance", () => {
  it("recovers cleanly from corrupt or mismatched JSON in custom_fields_json, ordered_groups_json, and custom_values_json", async () => {
    const adapter = new FakeSheetsAdapter();
    adapter.seedSheet(SHEET_TABS.ROOMS, [
      ROOM_HEADERS,
      [
        "room-corrupt",
        "小明",
        "2026-12-14",
        "八方雲集",
        "現金",
        "",
        "{corrupt-json",
        "",
        "host-hash",
        "open",
        "",
        "[invalid-object",
        "2026-12-14T02:00:00.000Z",
      ],
    ]);
    adapter.seedSheet(SHEET_TABS.ORDER_ITEMS, [
      ORDER_ITEM_HEADERS,
      [
        "item-corrupt",
        "room-corrupt",
        "Alice",
        "鍋貼",
        "65",
        "2",
        "not-valid-json",
        "辣度: 小辣",
        "TRUE",
        "FALSE",
        "2026-12-14T02:30:00.000Z",
      ],
    ]);
    adapter.seedSheet(SHEET_TABS.MENU_CATALOG, [MENU_CATALOG_HEADERS]);

    const repo = new LunchOrderRepository(adapter);
    const room = await repo.getRoomById("room-corrupt");
    expect(room).not.toBeNull();
    expect(room?.customFields).toEqual([]);
    expect(room?.orderedGroups).toEqual({});
    expect(room?.closedAt).toBe("");
    expect(room?.archivedAt).toBe("");

    const items = await repo.listOrderItemsByRoom("room-corrupt");
    expect(items).toHaveLength(1);
    expect(items[0].customValues).toEqual({});
    expect(items[0].paidByJoiner).toBe(true);
    expect(items[0].confirmedByHost).toBe(false);
    expect(items[0].updatedAt).toBe("");

    expect(safeJsonParse('{"a": 1}', {})).toEqual({ a: 1 });
    expect(safeJsonParse("null", [])).toEqual([]);
    expect(safeJsonParse("[1, 2]", {})).toEqual({});
    expect(safeJsonParse("{bad", [])).toEqual([]);
  });
});

describe("createGoogleSheetsAdapter & private key normalization", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("normalizes literal \\n escapes and optional surrounding quotes in GOOGLE_PRIVATE_KEY", () => {
    expect(
      normalizePrivateKey(
        '"-----BEGIN PRIVATE KEY-----\\nLINE1\\nLINE2\\n-----END PRIVATE KEY-----\\n"',
      ),
    ).toBe(
      "-----BEGIN PRIVATE KEY-----\nLINE1\nLINE2\n-----END PRIVATE KEY-----\n",
    );
  });

  it("throws a clear Traditional Chinese error when required Google Sheets env vars are missing", () => {
    delete process.env.GOOGLE_SHEET_ID;
    delete process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    delete process.env.GOOGLE_PRIVATE_KEY;

    expect(() => createGoogleSheetsAdapter()).toThrow(/GOOGLE_SHEET_ID/);
    expect(() => createGoogleSheetsAdapter()).toThrow(/缺少 Google Sheets 環境變數/);

    process.env.GOOGLE_SHEET_ID = "sheet-123";
    expect(() => createGoogleSheetsAdapter()).toThrow(
      /GOOGLE_SERVICE_ACCOUNT_EMAIL.*GOOGLE_PRIVATE_KEY/,
    );
  });

  it("creates an adapter cleanly when all required env vars are configured", () => {
    process.env.GOOGLE_SHEET_ID = "sheet-123";
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "svc@example.iam.gserviceaccount.com";
    process.env.GOOGLE_PRIVATE_KEY =
      '"-----BEGIN PRIVATE KEY-----\\nFAKEKEY\\n-----END PRIVATE KEY-----\\n"';

    const adapter = createGoogleSheetsAdapter();
    expect(typeof adapter.getSheetTitles).toBe("function");
    expect(typeof adapter.createSheets).toBe("function");
    expect(typeof adapter.getValues).toBe("function");
    expect(typeof adapter.batchGetValues).toBe("function");
    expect(typeof adapter.appendValues).toBe("function");
    expect(typeof adapter.updateValues).toBe("function");
    expect(typeof adapter.deleteRow).toBe("function");
  });
});

describe("batchGetValues & single-round-trip operations", () => {
  it("batches header checks during ensureInitialized and reads room bundles in one batchGet", async () => {
    const adapter = new FakeSheetsAdapter();
    adapter.seedSheet(SHEET_TABS.ROOMS, [ROOM_HEADERS]);
    adapter.seedSheet(SHEET_TABS.ORDER_ITEMS, [ORDER_ITEM_HEADERS]);
    adapter.seedSheet(SHEET_TABS.MENU_CATALOG, [MENU_CATALOG_HEADERS]);

    const repo = new LunchOrderRepository(adapter);
    await repo.createRoom(makeRoom({ roomId: "room-fast", restaurantName: "八方雲集" }));
    await repo.addOrderItem(
      makeOrderItem({ itemId: "item-fast", roomId: "room-fast", itemName: "鍋貼", unitPrice: 65 }),
      "八方雲集",
    );

    adapter.getValuesCalls = 0;
    adapter.batchGetValuesCalls = 0;

    const active = await repo.listActiveRooms();
    expect(active).toHaveLength(1);
    expect(adapter.getValuesCalls).toBe(0);
    expect(adapter.batchGetValuesCalls).toBe(1);

    adapter.batchGetValuesCalls = 0;
    const bundle = await repo.getRoomBundle("room-fast", () => true);
    expect(bundle?.items).toHaveLength(1);
    expect(bundle?.catalogItems).toHaveLength(1);
    expect(adapter.getValuesCalls).toBe(0);
    expect(adapter.batchGetValuesCalls).toBe(1);
  });

  it("checks room authorization before item existence in mutateOrderItemWithRoom and deleteOrderItemWithRoom", async () => {
    const adapter = new FakeSheetsAdapter();
    const repo = new LunchOrderRepository(adapter);
    await repo.createRoom(makeRoom({ roomId: "room-1" }));

    adapter.getValuesCalls = 0;
    adapter.batchGetValuesCalls = 0;

    const rejected = await repo.mutateOrderItemWithRoom(
      "room-1",
      "missing-item",
      () => ({ ok: false, failure: 403 }),
      (_room, current) => ({ ok: true, updated: current }),
    );
    expect(rejected).toEqual({ status: "rejected", failure: 403 });
    expect(adapter.getValuesCalls).toBe(0);
    expect(adapter.batchGetValuesCalls).toBe(1);

    const deletedMissing = await repo.deleteOrderItemWithRoom(
      "room-1",
      "missing-item",
      () => ({ ok: true }),
      () => ({ ok: true }),
    );
    expect(deletedMissing).toEqual({ status: "not_found", reason: "item" });
  });

  it("upgrades a legacy 12-column OrderItems header row to include paid_method and persists paidMethod", async () => {
    const adapter = new FakeSheetsAdapter();
    adapter.seedSheet(SHEET_TABS.ROOMS, [ROOM_HEADERS]);
    adapter.seedSheet(SHEET_TABS.ORDER_ITEMS, [ORDER_ITEM_HEADERS.slice(0, 12)]);
    adapter.seedSheet(SHEET_TABS.MENU_CATALOG, [MENU_CATALOG_HEADERS]);

    const repo = new LunchOrderRepository(adapter);
    await repo.ensureInitialized();

    expect(adapter.getRawRows(SHEET_TABS.ORDER_ITEMS)[0]).toEqual(
      ORDER_ITEM_HEADERS,
    );

    await repo.createRoom(makeRoom({ roomId: "room-legacy" }));
    await repo.addOrderItem(
      makeOrderItem({
        itemId: "item-pm",
        roomId: "room-legacy",
        paidByJoiner: true,
        paidMethod: "銀行轉帳",
      }),
      "八方雲集",
    );

    const saved = await repo.getOrderItemById("room-legacy", "item-pm");
    expect(saved?.paidMethod).toBe("銀行轉帳");
  });

  it("listKnownRestaurants deduplicates case/whitespace variants across MenuCatalog and Rooms sorted newest first in one batchGet", async () => {
    const adapter = new FakeSheetsAdapter();
    adapter.seedSheet(SHEET_TABS.ROOMS, [ROOM_HEADERS]);
    adapter.seedSheet(SHEET_TABS.ORDER_ITEMS, [ORDER_ITEM_HEADERS]);
    adapter.seedSheet(SHEET_TABS.MENU_CATALOG, [MENU_CATALOG_HEADERS]);

    const repo = new LunchOrderRepository(adapter);
    await repo.createRoom(
      makeRoom({
        roomId: "room-old",
        restaurantName: "迷客夏",
        createdAt: "2026-12-10T01:00:00.000Z",
      }),
    );
    await repo.createRoom(
      makeRoom({
        roomId: "room-new",
        restaurantName: " 八方雲集 ",
        createdAt: "2026-12-14T02:00:00.000Z",
      }),
    );
    await repo.upsertMenuCatalogItem(
      "八方雲集",
      "鍋貼",
      65,
      "2026-12-13T04:00:00.000Z",
    );
    await repo.upsertMenuCatalogItem(
      "50嵐",
      "波霸奶茶",
      55,
      "2026-12-15T04:00:00.000Z",
    );

    adapter.getValuesCalls = 0;
    adapter.batchGetValuesCalls = 0;

    const restaurants = await repo.listKnownRestaurants();
    expect(restaurants).toEqual(["50嵐", "八方雲集", "迷客夏"]);
    expect(adapter.getValuesCalls).toBe(0);
    expect(adapter.batchGetValuesCalls).toBe(1);
  });
});
