import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostCookieName, roomCookieName } from "@/lib/auth";
import { hashSecret, signAccessToken } from "@/lib/crypto";
import type { SheetsAdapter } from "@/lib/sheets/client";
import { LunchOrderRepository } from "@/lib/sheets/repository";
import { SHEET_TABS } from "@/lib/sheets/schema";
import type { OrderItemRecord, RoomRecord } from "@/lib/types";

class FakeSheetsAdapter implements SheetsAdapter {
  private readonly sheets = new Map<string, string[][]>();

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
    return Array.from(this.sheets.keys());
  }

  async createSheets(titles: string[]): Promise<void> {
    for (const title of titles) {
      if (!this.sheets.has(title)) {
        this.sheets.set(title, []);
      }
    }
  }

  async getValues(range: string): Promise<string[][]> {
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

  async appendValues(range: string, values: string[][]): Promise<void> {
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
    const rows = this.sheets.get(sheetTitle);
    if (!rows) {
      throw new Error(`找不到試算表分頁：${sheetTitle}`);
    }
    if (
      !Number.isInteger(rowNumber) ||
      rowNumber < 1 ||
      rowNumber > rows.length
    ) {
      throw new Error(`無效的試算表列號：${rowNumber}`);
    }
    rows.splice(rowNumber - 1, 1);
  }
}

let currentAdapter: FakeSheetsAdapter;
let currentRepo: LunchOrderRepository;

vi.mock("@/lib/sheets/repository", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/sheets/repository")>();
  return {
    ...actual,
    getRepository: () => currentRepo,
  };
});

import {
  DELETE as deleteOrderItem,
  PATCH as patchOrderItem,
} from "@/app/api/rooms/[roomId]/items/[itemId]/route";
import { POST as createOrderItem } from "@/app/api/rooms/[roomId]/items/route";

function makeJsonRequest(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
): NextRequest {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (cookie) {
    headers.cookie = cookie;
  }

  return new NextRequest(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function makeRoomParams(roomId: string) {
  return { params: Promise.resolve({ roomId }) };
}

function makeItemParams(roomId: string, itemId: string) {
  return { params: Promise.resolve({ roomId, itemId }) };
}

function makeCookieHeader(roomId: string, role: "room" | "host"): string {
  const token = signAccessToken({
    roomId,
    role,
    exp: Date.now() + 60 * 60 * 1000,
  });
  const name = role === "host" ? hostCookieName(roomId) : roomCookieName(roomId);
  return `${name}=${token}`;
}

function makeRoom(overrides: Partial<RoomRecord> = {}): RoomRecord {
  return {
    roomId: "room-1",
    hostNickname: "小明",
    orderDate: "2026-12-14",
    restaurantName: "八方雲集",
    paymentMethod: "LINE Pay",
    menuNote: "",
    customFields: [
      {
        id: "f1",
        label: "辣度",
        type: "select",
        options: ["不辣", "小辣", "大辣"],
        required: true,
      },
      {
        id: "f2",
        label: "備註",
        type: "text",
        options: [],
        required: false,
      },
    ],
    roomPasswordHash: "",
    hostCodeHash: hashSecret("HOST12", "salt-host"),
    status: "open",
    hostNotes: "",
    orderedGroups: {},
    createdAt: "2026-12-14T02:00:00.000Z",
    closedAt: "",
    archivedAt: "",
    ...overrides,
  };
}

function makeOrderItem(
  overrides: Partial<OrderItemRecord> = {},
): OrderItemRecord {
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

describe("OrderItems API Route Handlers", () => {
  beforeEach(() => {
    currentAdapter = new FakeSheetsAdapter();
    currentRepo = new LunchOrderRepository(currentAdapter);
  });

  describe("POST /api/rooms/[roomId]/items", () => {
    it("requires room access on password-locked rooms and returns 404 for missing or archived rooms", async () => {
      const missingRes = await createOrderItem(
        makeJsonRequest("http://localhost/api/rooms/missing/items", "POST", {
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 1,
        }),
        makeRoomParams("missing"),
      );
      expect(missingRes.status).toBe(404);

      await currentRepo.createRoom(
        makeRoom({ roomId: "archived-room", status: "archived" }),
      );
      const archivedRes = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/archived-room/items",
          "POST",
          {
            nickname: "Alice",
            itemName: "招牌鍋貼",
            unitPrice: 65,
            quantity: 1,
          },
          makeCookieHeader("archived-room", "host"),
        ),
        makeRoomParams("archived-room"),
      );
      expect(archivedRes.status).toBe(404);

      await currentRepo.createRoom(
        makeRoom({
          roomId: "locked-room",
          roomPasswordHash: hashSecret("secret", "salt-room"),
        }),
      );

      const noCookieRes = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/locked-room/items",
          "POST",
          {
            nickname: "Alice",
            itemName: "招牌鍋貼",
            unitPrice: 65,
            quantity: 1,
            customValues: { 辣度: "不辣" },
          },
        ),
        makeRoomParams("locked-room"),
      );
      expect(noCookieRes.status).toBe(403);

      const wrongRoomCookieRes = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/locked-room/items",
          "POST",
          {
            nickname: "Alice",
            itemName: "招牌鍋貼",
            unitPrice: 65,
            quantity: 1,
            customValues: { 辣度: "不辣" },
          },
          makeCookieHeader("other-room", "room"),
        ),
        makeRoomParams("locked-room"),
      );
      expect(wrongRoomCookieRes.status).toBe(403);

      const verifiedRes = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/locked-room/items",
          "POST",
          {
            nickname: "Alice",
            itemName: "招牌鍋貼",
            unitPrice: 65,
            quantity: 1,
            customValues: { 辣度: "不辣" },
          },
          makeCookieHeader("locked-room", "room"),
        ),
        makeRoomParams("locked-room"),
      );
      expect(verifiedRes.status).toBe(201);
    });

    it("validates nickname, itemName, unitPrice >= 0, integer quantity >= 1, and customFields", async () => {
      await currentRepo.createRoom(makeRoom({ roomId: "room-open" }));

      const invalidPayloads = [
        {
          nickname: "   ",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 1,
          customValues: { 辣度: "不辣" },
        },
        {
          nickname: "Alice",
          itemName: "",
          unitPrice: 65,
          quantity: 1,
          customValues: { 辣度: "不辣" },
        },
        {
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: -10,
          quantity: 1,
          customValues: { 辣度: "不辣" },
        },
        {
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: "65",
          quantity: 1,
          customValues: { 辣度: "不辣" },
        },
        {
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 0,
          customValues: { 辣度: "不辣" },
        },
        {
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 1.5,
          customValues: { 辣度: "不辣" },
        },
        {
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 1,
          customValues: {},
        },
        {
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 1,
          customValues: { 辣度: "特辣" },
        },
        {
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 1,
          customValues: ["不辣"],
        },
      ];

      for (const payload of invalidPayloads) {
        const res = await createOrderItem(
          makeJsonRequest(
            "http://localhost/api/rooms/room-open/items",
            "POST",
            payload,
          ),
          makeRoomParams("room-open"),
        );
        expect(res.status).toBe(400);
      }

      // Free item (unitPrice = 0) and field-id keyed customValues should succeed
      const zeroPriceRes = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-open/items",
          "POST",
          {
            nickname: "  Alice ",
            itemName: " 免費清湯 ",
            unitPrice: 0,
            quantity: 2,
            customValues: { f1: "小辣", f2: "加香菜" },
          },
        ),
        makeRoomParams("room-open"),
      );
      expect(zeroPriceRes.status).toBe(201);
      const body = await zeroPriceRes.json();
      expect(body.item.nickname).toBe("Alice");
      expect(body.item.itemName).toBe("免費清湯");
      expect(body.item.unitPrice).toBe(0);
      expect(body.item.quantity).toBe(2);
      expect(body.item.customValues).toEqual({
        辣度: "小辣",
        備註: "加香菜",
      });
      expect(body.item.customValuesReadable).toBe("辣度: 小辣 / 備註: 加香菜");
      expect(body.item.paidByJoiner).toBe(false);
      expect(body.item.confirmedByHost).toBe(false);
    });

    it("creates order item in OrderItems and upserts MenuCatalog", async () => {
      await currentRepo.createRoom(
        makeRoom({ roomId: "room-catalog", restaurantName: "八方雲集" }),
      );

      const res = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-catalog/items",
          "POST",
          {
            nickname: "Bob",
            itemName: "韓式辣味鍋貼",
            unitPrice: 70,
            quantity: 2,
            customValues: { 辣度: "小辣" },
          },
        ),
        makeRoomParams("room-catalog"),
      );
      expect(res.status).toBe(201);
      const { item } = await res.json();
      expect(item.itemId).toBeTruthy();
      expect(item.roomId).toBe("room-catalog");

      const storedItems = await currentRepo.listOrderItemsByRoom("room-catalog");
      expect(storedItems).toHaveLength(1);
      expect(storedItems[0]).toMatchObject({
        itemId: item.itemId,
        nickname: "Bob",
        itemName: "韓式辣味鍋貼",
        unitPrice: 70,
        quantity: 2,
      });

      const catalog = await currentRepo.listMenuCatalogByRestaurant("八方雲集");
      expect(catalog).toHaveLength(1);
      expect(catalog[0]).toMatchObject({
        restaurantName: "八方雲集",
        itemName: "韓式辣味鍋貼",
        unitPrice: 70,
      });
    });
  });

  describe("Closed room and role boundaries", () => {
    it("blocks non-host POST, detail PATCH, and DELETE when closed (403), while verified host succeeds on all three", async () => {
      await currentRepo.createRoom(
        makeRoom({
          roomId: "room-closed",
          roomPasswordHash: hashSecret("pw", "salt-pw"),
          status: "closed",
          closedAt: "2026-12-14T04:00:00.000Z",
        }),
      );
      await currentRepo.addOrderItem(
        makeOrderItem({
          itemId: "item-existing",
          roomId: "room-closed",
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 1,
        }),
        "八方雲集",
      );

      const roomCookie = makeCookieHeader("room-closed", "room");
      const hostCookie = makeCookieHeader("room-closed", "host");

      // Non-host POST on unlocked closed room -> 403
      await currentRepo.createRoom(
        makeRoom({
          roomId: "room-closed-unlocked",
          status: "closed",
          closedAt: "2026-12-14T04:00:00.000Z",
        }),
      );
      const unlockedClosedPost = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-closed-unlocked/items",
          "POST",
          {
            nickname: "Alice",
            itemName: "酸辣湯",
            unitPrice: 35,
            quantity: 1,
            customValues: { 辣度: "不辣" },
          },
        ),
        makeRoomParams("room-closed-unlocked"),
      );
      expect(unlockedClosedPost.status).toBe(403);

      // Non-host POST on closed room -> 403
      const nonHostPost = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-closed/items",
          "POST",
          {
            nickname: "Alice",
            itemName: "酸辣湯",
            unitPrice: 35,
            quantity: 1,
            customValues: { 辣度: "不辣" },
          },
          roomCookie,
        ),
        makeRoomParams("room-closed"),
      );
      expect(nonHostPost.status).toBe(403);

      // Non-host detail PATCH (even with matching actorNickname) on closed room -> 403
      const nonHostDetailPatch = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-closed/items/item-existing",
          "PATCH",
          {
            actorNickname: "Alice",
            nickname: "Alice2",
            quantity: 3,
          },
          roomCookie,
        ),
        makeItemParams("room-closed", "item-existing"),
      );
      expect(nonHostDetailPatch.status).toBe(403);

      // Non-host DELETE (even with matching actorNickname) on closed room -> 403
      const nonHostDelete = await deleteOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-closed/items/item-existing?actorNickname=Alice",
          "DELETE",
          undefined,
          roomCookie,
        ),
        makeItemParams("room-closed", "item-existing"),
      );
      expect(nonHostDelete.status).toBe(403);

      // Host POST on closed room -> 201
      const hostPost = await createOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-closed/items",
          "POST",
          {
            nickname: "Charlie",
            itemName: "玉米濃湯",
            unitPrice: 40,
            quantity: 1,
            customValues: { 辣度: "不辣" },
          },
          hostCookie,
        ),
        makeRoomParams("room-closed"),
      );
      expect(hostPost.status).toBe(201);
      const { item: addedByHost } = await hostPost.json();

      // Host detail PATCH on closed room -> 200 and syncs MenuCatalog
      const hostPatch = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-closed/items/item-existing",
          "PATCH",
          {
            itemName: "韭菜鍋貼",
            unitPrice: 70,
            quantity: 2,
            customValues: { 辣度: "小辣" },
          },
          hostCookie,
        ),
        makeItemParams("room-closed", "item-existing"),
      );
      expect(hostPatch.status).toBe(200);
      const { item: patchedByHost } = await hostPatch.json();
      expect(patchedByHost.itemName).toBe("韭菜鍋貼");
      expect(patchedByHost.unitPrice).toBe(70);
      expect(patchedByHost.quantity).toBe(2);
      expect(patchedByHost.customValuesReadable).toBe("辣度: 小辣");

      const catalog = await currentRepo.listMenuCatalogByRestaurant("八方雲集");
      expect(catalog.some((c) => c.itemName === "韭菜鍋貼" && c.unitPrice === 70)).toBe(true);
      expect(catalog.some((c) => c.itemName === "玉米濃湯" && c.unitPrice === 40)).toBe(true);

      // Host DELETE on closed room -> 200
      const hostDelete = await deleteOrderItem(
        makeJsonRequest(
          `http://localhost/api/rooms/room-closed/items/${addedByHost.itemId}`,
          "DELETE",
          undefined,
          hostCookie,
        ),
        makeItemParams("room-closed", addedByHost.itemId),
      );
      expect(hostDelete.status).toBe(200);

      const remaining = await currentRepo.listOrderItemsByRoom("room-closed");
      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.itemId).toBe("item-existing");
    });
  });

  describe("PATCH /api/rooms/[roomId]/items/[itemId]", () => {
    it("allows owner to toggle paidByJoiner in closed room, rejects mismatched actorNickname and confirmedByHost, and allows host confirmedByHost", async () => {
      await currentRepo.createRoom(
        makeRoom({
          roomId: "room-pay",
          status: "closed",
          closedAt: "2026-12-14T04:00:00.000Z",
        }),
      );
      await currentRepo.addOrderItem(
        makeOrderItem({
          itemId: "item-pay",
          roomId: "room-pay",
          nickname: "Alice",
        }),
        "八方雲集",
      );

      // Joiner with matching actorNickname CAN toggle paidByJoiner in closed room
      // Single-method room auto-populates paidMethod when omitted
      const ownerPaidRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-pay/items/item-pay",
          "PATCH",
          { actorNickname: " Alice ", paidByJoiner: true },
        ),
        makeItemParams("room-pay", "item-pay"),
      );
      expect(ownerPaidRes.status).toBe(200);
      const ownerPaidBody = await ownerPaidRes.json();
      expect(ownerPaidBody.item.paidByJoiner).toBe(true);
      expect(ownerPaidBody.item.paidMethod).toBe("LINE Pay");
      expect(ownerPaidBody.item.confirmedByHost).toBe(false);

      // Explicit paidMethod can be saved by owner and cleared when unmarking paidByJoiner
      const customMethodRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-pay/items/item-pay",
          "PATCH",
          {
            actorNickname: "Alice",
            paidByJoiner: true,
            paidMethod: "銀行轉帳",
          },
        ),
        makeItemParams("room-pay", "item-pay"),
      );
      expect(customMethodRes.status).toBe(200);
      const customMethodBody = await customMethodRes.json();
      expect(customMethodBody.item.paidMethod).toBe("銀行轉帳");

      // Mismatched actorNickname cannot update paidMethod -> 403
      const mismatchMethodRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-pay/items/item-pay",
          "PATCH",
          { actorNickname: "Bob", paidMethod: "現金" },
        ),
        makeItemParams("room-pay", "item-pay"),
      );
      expect(mismatchMethodRes.status).toBe(403);

      // Mismatched actorNickname -> 403
      const mismatchRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-pay/items/item-pay",
          "PATCH",
          { actorNickname: "Bob", paidByJoiner: false },
        ),
        makeItemParams("room-pay", "item-pay"),
      );
      expect(mismatchRes.status).toBe(403);

      // Joiner attempting confirmedByHost -> 403 (even with matching actorNickname)
      const joinerConfirmRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-pay/items/item-pay",
          "PATCH",
          { actorNickname: "Alice", confirmedByHost: true },
        ),
        makeItemParams("room-pay", "item-pay"),
      );
      expect(joinerConfirmRes.status).toBe(403);

      // Mixed unauthorized payload must check ALL permissions before mutating paidByJoiner
      const mixedUnauthorizedRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-pay/items/item-pay",
          "PATCH",
          {
            actorNickname: "Alice",
            paidByJoiner: false,
            confirmedByHost: true,
          },
        ),
        makeItemParams("room-pay", "item-pay"),
      );
      expect(mixedUnauthorizedRes.status).toBe(403);
      const afterMixed = await currentRepo.getOrderItemById(
        "room-pay",
        "item-pay",
      );
      expect(afterMixed?.paidByJoiner).toBe(true);
      expect(afterMixed?.confirmedByHost).toBe(false);

      // Verified host CAN toggle confirmedByHost
      const hostConfirmRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-pay/items/item-pay",
          "PATCH",
          { confirmedByHost: true },
          makeCookieHeader("room-pay", "host"),
        ),
        makeItemParams("room-pay", "item-pay"),
      );
      expect(hostConfirmRes.status).toBe(200);
      const hostConfirmBody = await hostConfirmRes.json();
      expect(hostConfirmBody.item.confirmedByHost).toBe(true);

      // Unmarking paidByJoiner clears paidMethod
      const unmarkPaidRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-pay/items/item-pay",
          "PATCH",
          { actorNickname: "Alice", paidByJoiner: false },
        ),
        makeItemParams("room-pay", "item-pay"),
      );
      expect(unmarkPaidRes.status).toBe(200);
      const unmarkPaidBody = await unmarkPaidRes.json();
      expect(unmarkPaidBody.item.paidByJoiner).toBe(false);
      expect(unmarkPaidBody.item.paidMethod).toBe("");
    });

    it("allows owner to edit item details in open room, syncs MenuCatalog, rejects empty/invalid patches, and returns 404 for unknown items", async () => {
      await currentRepo.createRoom(makeRoom({ roomId: "room-edit" }));
      await currentRepo.createRoom(makeRoom({ roomId: "room-other" }));
      await currentRepo.addOrderItem(
        makeOrderItem({
          itemId: "item-edit",
          roomId: "room-edit",
          nickname: "Alice",
          itemName: "招牌鍋貼",
          unitPrice: 65,
        }),
        "八方雲集",
      );
      await currentRepo.addOrderItem(
        makeOrderItem({
          itemId: "item-in-other",
          roomId: "room-other",
          nickname: "Bob",
        }),
        "八方雲集",
      );

      // Cross-room item lookup returns 404
      const crossRoomRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-edit/items/item-in-other",
          "PATCH",
          { actorNickname: "Bob", quantity: 2 },
        ),
        makeItemParams("room-edit", "item-in-other"),
      );
      expect(crossRoomRes.status).toBe(404);

      // Empty patch payload -> 400
      const emptyPatchRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-edit/items/item-edit",
          "PATCH",
          { actorNickname: "Alice" },
        ),
        makeItemParams("room-edit", "item-edit"),
      );
      expect(emptyPatchRes.status).toBe(400);

      // Non-owner edit in open room -> 403
      const nonOwnerRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-edit/items/item-edit",
          "PATCH",
          { actorNickname: "Bob", quantity: 3 },
        ),
        makeItemParams("room-edit", "item-edit"),
      );
      expect(nonOwnerRes.status).toBe(403);

      // Invalid customValues in PATCH (bad option or null) -> 400
      const invalidCustomRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-edit/items/item-edit",
          "PATCH",
          { actorNickname: "Alice", customValues: { 辣度: "超辣" } },
        ),
        makeItemParams("room-edit", "item-edit"),
      );
      expect(invalidCustomRes.status).toBe(400);

      const nullCustomRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-edit/items/item-edit",
          "PATCH",
          { actorNickname: "Alice", customValues: null },
        ),
        makeItemParams("room-edit", "item-edit"),
      );
      expect(nullCustomRes.status).toBe(400);

      // Joiner cannot toggle confirmedByHost in open room -> 403
      const openJoinerConfirm = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-edit/items/item-edit",
          "PATCH",
          { actorNickname: "Alice", confirmedByHost: true },
        ),
        makeItemParams("room-edit", "item-edit"),
      );
      expect(openJoinerConfirm.status).toBe(403);

      // Non-boolean payment flag -> 400
      const invalidBoolRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-edit/items/item-edit",
          "PATCH",
          { actorNickname: "Alice", paidByJoiner: "true" },
        ),
        makeItemParams("room-edit", "item-edit"),
      );
      expect(invalidBoolRes.status).toBe(400);

      // Valid owner edit in open room updates nickname, item details, paidByJoiner, and MenuCatalog price
      const validEditRes = await patchOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-edit/items/item-edit",
          "PATCH",
          {
            actorNickname: "Alice",
            nickname: "Alice2",
            unitPrice: 75,
            quantity: 3,
            customValues: { 辣度: "大辣", 備註: "多醋" },
            paidByJoiner: true,
          },
        ),
        makeItemParams("room-edit", "item-edit"),
      );
      expect(validEditRes.status).toBe(200);
      const validEditBody = await validEditRes.json();
      expect(validEditBody.item.nickname).toBe("Alice2");
      expect(validEditBody.item.unitPrice).toBe(75);
      expect(validEditBody.item.quantity).toBe(3);
      expect(validEditBody.item.paidByJoiner).toBe(true);
      expect(validEditBody.item.customValues).toEqual({
        辣度: "大辣",
        備註: "多醋",
      });
      expect(validEditBody.item.customValuesReadable).toBe(
        "辣度: 大辣 / 備註: 多醋",
      );

      const catalog = await currentRepo.listMenuCatalogByRestaurant("八方雲集");
      const itemCatalog = catalog.find((c) => c.itemName === "招牌鍋貼");
      expect(itemCatalog?.unitPrice).toBe(75);
    });
  });

  describe("DELETE /api/rooms/[roomId]/items/[itemId]", () => {
    it("allows owner via query param or JSON body in open room, rejects non-owner, and preserves MenuCatalog", async () => {
      await currentRepo.createRoom(makeRoom({ roomId: "room-del" }));
      await currentRepo.addOrderItem(
        makeOrderItem({
          itemId: "item-q",
          roomId: "room-del",
          nickname: "Alice",
          itemName: "招牌鍋貼",
        }),
        "八方雲集",
      );
      await currentRepo.addOrderItem(
        makeOrderItem({
          itemId: "item-b",
          roomId: "room-del",
          nickname: "Bob",
          itemName: "韓式鍋貼",
        }),
        "八方雲集",
      );

      // Non-owner rejected -> 403
      const wrongActor = await deleteOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-del/items/item-q?actorNickname=Bob",
          "DELETE",
        ),
        makeItemParams("room-del", "item-q"),
      );
      expect(wrongActor.status).toBe(403);

      // Missing actorNickname without host cookie -> 403
      const missingActor = await deleteOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-del/items/item-q",
          "DELETE",
        ),
        makeItemParams("room-del", "item-q"),
      );
      expect(missingActor.status).toBe(403);

      // Malformed JSON fallback body -> 400
      const malformedDelete = await deleteOrderItem(
        new NextRequest("http://localhost/api/rooms/room-del/items/item-q", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        }),
        makeItemParams("room-del", "item-q"),
      );
      expect(malformedDelete.status).toBe(400);

      // Owner deletes via query param -> 200
      const queryDelete = await deleteOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-del/items/item-q?actorNickname=Alice",
          "DELETE",
        ),
        makeItemParams("room-del", "item-q"),
      );
      expect(queryDelete.status).toBe(200);

      // Owner deletes via fallback JSON body -> 200
      const bodyDelete = await deleteOrderItem(
        makeJsonRequest(
          "http://localhost/api/rooms/room-del/items/item-b",
          "DELETE",
          { actorNickname: "Bob" },
        ),
        makeItemParams("room-del", "item-b"),
      );
      expect(bodyDelete.status).toBe(200);

      const remaining = await currentRepo.listOrderItemsByRoom("room-del");
      expect(remaining).toEqual([]);

      // MenuCatalog still retains historical items
      expect(
        currentAdapter.getRawRows(SHEET_TABS.MENU_CATALOG).length,
      ).toBeGreaterThanOrEqual(3);
    });
  });
});
