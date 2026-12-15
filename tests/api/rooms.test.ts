import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostCookieName, roomCookieName } from "@/lib/auth";
import type { SheetsAdapter } from "@/lib/sheets/client";
import { LunchOrderRepository } from "@/lib/sheets/repository";
import { SHEET_TABS } from "@/lib/sheets/schema";
import type { OrderItemRecord } from "@/lib/types";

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
    if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > rows.length) {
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
  DELETE as deleteRoom,
  GET as getRoomDetail,
  PATCH as patchRoom,
} from "@/app/api/rooms/[roomId]/route";
import { POST as verifyHost } from "@/app/api/rooms/[roomId]/verify-host/route";
import { POST as verifyRoom } from "@/app/api/rooms/[roomId]/verify-room/route";
import { GET as listRooms, POST as createRoom } from "@/app/api/rooms/route";
import { GET as listRestaurants } from "@/app/api/restaurants/route";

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

function expectNoSecretHashes(payload: unknown): void {
  const serialized = JSON.stringify(payload);
  expect(serialized).not.toContain("roomPasswordHash");
  expect(serialized).not.toContain("hostCodeHash");
}

describe("Rooms API Route Handlers", () => {
  beforeEach(() => {
    currentAdapter = new FakeSheetsAdapter();
    currentRepo = new LunchOrderRepository(currentAdapter);
  });

  describe("POST /api/rooms & GET /api/rooms", () => {
    it("validates required fields and customFields, returning 400 on invalid payloads", async () => {
      const missingHost = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          orderDate: "2026-12-14",
          restaurantName: "八方雲集",
          paymentMethod: "LINE Pay",
        }),
      );
      expect(missingHost.status).toBe(400);

      const missingRestaurant = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "   ",
          paymentMethod: "LINE Pay",
        }),
      );
      expect(missingRestaurant.status).toBe(400);

      const missingDate = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          restaurantName: "八方雲集",
          paymentMethod: "LINE Pay",
        }),
      );
      expect(missingDate.status).toBe(400);

      const missingPayment = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "八方雲集",
          paymentMethod: "",
        }),
      );
      expect(missingPayment.status).toBe(400);

      const emptySelectOptions = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "八方雲集",
          paymentMethod: "現金",
          customFields: [
            {
              id: "f1",
              label: "辣度",
              type: "select",
              options: ["  ", ""],
              required: true,
            },
          ],
        }),
      );
      expect(emptySelectOptions.status).toBe(400);

      const duplicateCustomLabels = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "八方雲集",
          paymentMethod: "現金",
          customFields: [
            { id: "f1", label: "辣度", type: "text", options: [], required: false },
            { id: "f2", label: " 辣度 ", type: "text", options: [], required: false },
          ],
        }),
      );
      expect(duplicateCustomLabels.status).toBe(400);

      const malformedJson = await createRoom(
        new NextRequest("http://localhost/api/rooms", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        }),
      );
      expect(malformedJson.status).toBe(400);
    });

    it("creates a room, returns hostCode once, sets host cookie, never exposes hashes, and lists active rooms", async () => {
      const res = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: " 小明 ",
          orderDate: "2026-12-14",
          restaurantName: " 八方雲集 ",
          paymentMethod: " LINE Pay ",
          menuNote: " https://example.com/menu ",
          roomPassword: "secret-room-pass",
          customFields: [
            {
              id: "spice",
              label: " 辣度 ",
              type: "select",
              options: ["不辣", "小辣", "不辣"],
              required: true,
            },
          ],
        }),
      );

      expect(res.status).toBe(201);
      const body = await res.json();
      expectNoSecretHashes(body);

      expect(body.hostCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
      expect(body.room.roomId).toBeTruthy();
      expect(body.room.hostNickname).toBe("小明");
      expect(body.room.restaurantName).toBe("八方雲集");
      expect(body.room.paymentMethod).toBe("LINE Pay");
      expect(body.room.menuNote).toBe("https://example.com/menu");
      expect(body.room.hasPassword).toBe(true);
      expect(body.room.status).toBe("open");
      expect(body.room.customFields).toEqual([
        {
          id: "spice",
          label: "辣度",
          type: "select",
          options: ["不辣", "小辣"],
          required: true,
        },
      ]);

      const hostCookie = res.cookies.get(hostCookieName(body.room.roomId));
      expect(hostCookie).toBeDefined();
      expect(hostCookie?.httpOnly).toBe(true);
      expect(hostCookie?.value).toBeTruthy();

      const storedRoom = await currentRepo.getRoomById(body.room.roomId);
      expect(storedRoom?.roomPasswordHash).toBeTruthy();
      expect(storedRoom?.roomPasswordHash).not.toBe("secret-room-pass");
      expect(storedRoom?.hostCodeHash).toBeTruthy();
      expect(storedRoom?.hostCodeHash).not.toBe(body.hostCode);

      // Add hostNotes/orderedGroups and an order item to check redaction + counts in GET /api/rooms
      await currentRepo.updateRoom(body.room.roomId, (current) => ({
        ...current,
        hostNotes: "12:00 準時領餐",
        orderedGroups: { '["招牌鍋貼",65,[]]': true },
      }));
      await currentRepo.addOrderItem(
        makeOrderItem({
          itemId: "item-1",
          roomId: body.room.roomId,
          nickname: "Alice",
          quantity: 2,
        }),
        "八方雲集",
      );

      const listRes = await listRooms();
      expect(listRes.status).toBe(200);
      const listBody = await listRes.json();
      expectNoSecretHashes(listBody);
      expect(listBody.rooms).toHaveLength(1);
      expect(listBody.rooms[0]).toMatchObject({
        roomId: body.room.roomId,
        hasPassword: true,
        menuNote: "",
        hostNotes: "",
        orderedGroups: {},
        customFields: [],
        itemCount: 2,
        participantCount: 1,
      });
    });

    it("auto-generates non-colliding custom field ids and returns 500 JSON when repository fails", async () => {
      const res = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "八方雲集",
          paymentMethod: "現金",
          customFields: [
            { label: "加蔥", type: "text" },
            { id: "field_1", label: "辣度", type: "text" },
          ],
        }),
      );
      expect(res.status).toBe(201);
      const created = await res.json();
      expect(created.room.customFields).toEqual([
        { id: "field_2", label: "加蔥", type: "text", options: [], required: false },
        { id: "field_1", label: "辣度", type: "text", options: [], required: false },
      ]);

      currentRepo = new LunchOrderRepository({
        getSheetTitles: async () => {
          throw new Error("缺少 Google Sheets 環境變數設定");
        },
        createSheets: async () => {},
        getValues: async () => [],
        appendValues: async () => {},
        updateValues: async () => {},
        deleteRow: async () => {},
      });

      const errorRes = await listRooms();
      expect(errorRes.status).toBe(500);
      const errorBody = await errorRes.json();
      expect(errorBody.error).toContain("缺少 Google Sheets 環境變數設定");
    });
  });

  describe("GET /api/rooms/[roomId] & POST verify-room", () => {
    it("hides items, suggestions, and sensitive room details when password-locked without cookie, and reveals them after verify-room", async () => {
      const customFields = [
        {
          id: "spice",
          label: "辣度",
          type: "select",
          options: ["不辣", "小辣"],
          required: true,
        },
      ];
      const orderedGroups = { '["招牌鍋貼",65,[]]': true };

      const createRes = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "八方雲集",
          paymentMethod: "現金",
          menuNote: "https://example.com/secret-menu",
          roomPassword: "lunch-pw",
          customFields,
        }),
      );
      const created = await createRes.json();
      const roomId: string = created.room.roomId;

      await currentRepo.updateRoom(roomId, (current) => ({
        ...current,
        hostNotes: "12:15 一樓大廳取餐",
        orderedGroups,
      }));

      await currentRepo.addOrderItem(
        makeOrderItem({
          itemId: "curr-1",
          roomId,
          nickname: "Bob",
          itemName: "招牌鍋貼",
          unitPrice: 65,
          quantity: 1,
        }),
        "八方雲集",
      );
      await currentRepo.upsertMenuCatalogItem(
        "八方雲集",
        "玉米濃湯",
        35,
        "2026-12-13T04:00:00.000Z",
      );

      // Locked GET /api/rooms redacts menuNote, hostNotes, orderedGroups, customFields
      const listRes = await listRooms();
      expect(listRes.status).toBe(200);
      const listBody = await listRes.json();
      expectNoSecretHashes(listBody);
      expect(listBody.rooms).toHaveLength(1);
      expect(listBody.rooms[0]).toMatchObject({
        roomId,
        hasPassword: true,
        menuNote: "",
        hostNotes: "",
        orderedGroups: {},
        customFields: [],
      });

      // Locked GET without cookie
      const unauthRes = await getRoomDetail(
        new NextRequest(`http://localhost/api/rooms/${roomId}`),
        makeRoomParams(roomId),
      );
      expect(unauthRes.status).toBe(200);
      const unauthBody = await unauthRes.json();
      expectNoSecretHashes(unauthBody);
      expect(unauthBody.room.hasPassword).toBe(true);
      expect(unauthBody.room.menuNote).toBe("");
      expect(unauthBody.room.hostNotes).toBe("");
      expect(unauthBody.room.orderedGroups).toEqual({});
      expect(unauthBody.room.customFields).toEqual([]);
      expect(unauthBody.access).toEqual({
        hasRoomAccess: false,
        isHost: false,
      });
      expect(unauthBody.items).toBeUndefined();
      expect(unauthBody.suggestions).toBeUndefined();

      // Wrong room password -> 401
      const wrongPassRes = await verifyRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}/verify-room`,
          "POST",
          { password: "wrong" },
        ),
        makeRoomParams(roomId),
      );
      expect(wrongPassRes.status).toBe(401);

      // Correct room password -> 200 + room cookie
      const verifyRes = await verifyRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}/verify-room`,
          "POST",
          { password: "lunch-pw" },
        ),
        makeRoomParams(roomId),
      );
      expect(verifyRes.status).toBe(200);
      const roomCookie = verifyRes.cookies.get(roomCookieName(roomId));
      expect(roomCookie).toBeDefined();
      expect(roomCookie?.httpOnly).toBe(true);

      // Authenticated GET with room cookie reveals room details, items & suggestions
      const authRes = await getRoomDetail(
        new NextRequest(`http://localhost/api/rooms/${roomId}`, {
          headers: {
            cookie: `${roomCookieName(roomId)}=${roomCookie!.value}`,
          },
        }),
        makeRoomParams(roomId),
      );
      expect(authRes.status).toBe(200);
      const authBody = await authRes.json();
      expectNoSecretHashes(authBody);
      expect(authBody.room.menuNote).toBe("https://example.com/secret-menu");
      expect(authBody.room.hostNotes).toBe("12:15 一樓大廳取餐");
      expect(authBody.room.orderedGroups).toEqual(orderedGroups);
      expect(authBody.room.customFields).toEqual(customFields);
      expect(authBody.access).toEqual({
        hasRoomAccess: true,
        isHost: false,
      });
      expect(authBody.items).toHaveLength(1);
      expect(authBody.items[0].itemName).toBe("招牌鍋貼");
      expect(authBody.suggestions).toEqual([
        { itemName: "招牌鍋貼", unitPrice: 65, source: "current" },
        { itemName: "玉米濃湯", unitPrice: 35, source: "history" },
      ]);

      // Tampered room cookie is rejected and redacts details + omits items/suggestions
      const tamperedRes = await getRoomDetail(
        new NextRequest(`http://localhost/api/rooms/${roomId}`, {
          headers: {
            cookie: `${roomCookieName(roomId)}=${roomCookie!.value}tampered`,
          },
        }),
        makeRoomParams(roomId),
      );
      expect(tamperedRes.status).toBe(200);
      const tamperedBody = await tamperedRes.json();
      expect(tamperedBody.room.menuNote).toBe("");
      expect(tamperedBody.room.hostNotes).toBe("");
      expect(tamperedBody.room.orderedGroups).toEqual({});
      expect(tamperedBody.room.customFields).toEqual([]);
      expect(tamperedBody.access).toEqual({
        hasRoomAccess: false,
        isHost: false,
      });
      expect(tamperedBody.items).toBeUndefined();
      expect(tamperedBody.suggestions).toBeUndefined();
    });

    it("returns items, suggestions, and full room details directly for unlocked rooms and returns 404 for missing rooms", async () => {
      const missingRes = await getRoomDetail(
        new NextRequest("http://localhost/api/rooms/missing-id"),
        makeRoomParams("missing-id"),
      );
      expect(missingRes.status).toBe(404);

      const customFields = [
        { id: "ice", label: "冰塊", type: "text", options: [], required: false },
      ];
      const orderedGroups = { '["四季春青茶",35,[]]': true };

      const createRes = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "五十嵐",
          paymentMethod: "現金",
          menuNote: "https://example.com/50lan",
          customFields,
        }),
      );
      const { room } = await createRes.json();

      await currentRepo.updateRoom(room.roomId, (current) => ({
        ...current,
        hostNotes: "甜度冰塊請備註",
        orderedGroups,
      }));

      const listRes = await listRooms();
      expect(listRes.status).toBe(200);
      const listBody = await listRes.json();
      expect(listBody.rooms[0]).toMatchObject({
        roomId: room.roomId,
        hasPassword: false,
        menuNote: "https://example.com/50lan",
        hostNotes: "甜度冰塊請備註",
        orderedGroups,
        customFields,
      });

      const detailRes = await getRoomDetail(
        new NextRequest(`http://localhost/api/rooms/${room.roomId}`),
        makeRoomParams(room.roomId),
      );
      expect(detailRes.status).toBe(200);
      const detailBody = await detailRes.json();
      expectNoSecretHashes(detailBody);
      expect(detailBody.room.hasPassword).toBe(false);
      expect(detailBody.room.menuNote).toBe("https://example.com/50lan");
      expect(detailBody.room.hostNotes).toBe("甜度冰塊請備註");
      expect(detailBody.room.orderedGroups).toEqual(orderedGroups);
      expect(detailBody.room.customFields).toEqual(customFields);
      expect(detailBody.access).toEqual({
        hasRoomAccess: true,
        isHost: false,
      });
      expect(detailBody.items).toEqual([]);
      expect(detailBody.suggestions).toEqual([]);
    });
  });

  describe("PATCH /api/rooms/[roomId] & POST verify-host", () => {
    it("returns 403 without host cookie, verifies hostCode via verify-host, and updates metadata / closes room", async () => {
      const createRes = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "八方雲集",
          paymentMethod: "LINE Pay",
          roomPassword: "pw",
        }),
      );
      const { room, hostCode } = await createRes.json();
      const roomId: string = room.roomId;

      // Get a room-only cookie (non-host)
      const roomVerifyRes = await verifyRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}/verify-room`,
          "POST",
          { password: "pw" },
        ),
        makeRoomParams(roomId),
      );
      const roomCookie = roomVerifyRes.cookies.get(roomCookieName(roomId))!;

      // Without host cookie (even with room cookie) -> 403
      const forbiddenClose = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "close" },
          `${roomCookieName(roomId)}=${roomCookie.value}`,
        ),
        makeRoomParams(roomId),
      );
      expect(forbiddenClose.status).toBe(403);

      // Wrong hostCode -> 401
      const wrongHostRes = await verifyHost(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}/verify-host`,
          "POST",
          { hostCode: "WRONG1" },
        ),
        makeRoomParams(roomId),
      );
      expect(wrongHostRes.status).toBe(401);

      // Valid hostCode (verify-host sets host cookie)
      const verifyHostRes = await verifyHost(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}/verify-host`,
          "POST",
          { hostCode: hostCode.toLowerCase() },
        ),
        makeRoomParams(roomId),
      );
      expect(verifyHostRes.status).toBe(200);
      const hostCookie = verifyHostRes.cookies.get(hostCookieName(roomId))!;
      expect(hostCookie).toBeDefined();
      const cookieHeader = `${hostCookieName(roomId)}=${hostCookie.value}`;

      // Host cookie also grants room access on GET
      const hostGetRes = await getRoomDetail(
        new NextRequest(`http://localhost/api/rooms/${roomId}`, {
          headers: { cookie: cookieHeader },
        }),
        makeRoomParams(roomId),
      );
      const hostGetBody = await hostGetRes.json();
      expect(hostGetBody.access).toEqual({
        hasRoomAccess: true,
        isHost: true,
      });
      expect(hostGetBody.items).toEqual([]);
      expect(hostGetBody.suggestions).toEqual([]);

      // Invalid PATCH payloads -> 400
      const invalidActionRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "unknown" },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(invalidActionRes.status).toBe(400);

      const invalidOrderedGroupsRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "updateMeta", orderedGroups: { k: "yes" } },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(invalidOrderedGroupsRes.status).toBe(400);

      // Update hostNotes and orderedGroups
      const orderedGroups = { '["招牌鍋貼",65,[]]': true };
      const updateMetaRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          {
            action: "updateMeta",
            hostNotes: "12:15 一樓大廳取餐",
            orderedGroups,
          },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(updateMetaRes.status).toBe(200);
      const updatedMetaBody = await updateMetaRes.json();
      expectNoSecretHashes(updatedMetaBody);
      expect(updatedMetaBody.room.hostNotes).toBe("12:15 一樓大廳取餐");
      expect(updatedMetaBody.room.orderedGroups).toEqual(orderedGroups);

      // Close room
      const closeRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "close" },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(closeRes.status).toBe(200);
      const closedBody = await closeRes.json();
      expectNoSecretHashes(closedBody);
      expect(closedBody.room.status).toBe("closed");
      expect(closedBody.room.closedAt).toBeTruthy();

      // Idempotent close preserves closedAt
      const secondCloseRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "close" },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(secondCloseRes.status).toBe(200);
      const secondClosedBody = await secondCloseRes.json();
      expect(secondClosedBody.room.closedAt).toBe(closedBody.room.closedAt);

      // Non-host cannot reopen
      const nonHostReopenRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "reopen" },
        ),
        makeRoomParams(roomId),
      );
      expect(nonHostReopenRes.status).toBe(403);

      // Host can reopen a closed room, clearing closedAt while preserving notes and orderedGroups
      const reopenRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "reopen" },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(reopenRes.status).toBe(200);
      const reopenedBody = await reopenRes.json();
      expectNoSecretHashes(reopenedBody);
      expect(reopenedBody.room.status).toBe("open");
      expect(reopenedBody.room.closedAt).toBe("");
      expect(reopenedBody.room.hostNotes).toBe("12:15 一樓大廳取餐");
      expect(reopenedBody.room.orderedGroups).toEqual(orderedGroups);

      // Idempotent reopen on already-open room
      const secondReopenRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "reopen" },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(secondReopenRes.status).toBe(200);
      const secondReopenBody = await secondReopenRes.json();
      expect(secondReopenBody.room.status).toBe("open");
    });
  });

  describe("DELETE /api/rooms/[roomId] (archive guard & soft delete)", () => {
    it("returns 403 without host cookie, 400 when room is open, and archives when closed while keeping sheet rows", async () => {
      const createRes = await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-14",
          restaurantName: "八方雲集",
          paymentMethod: "現金",
        }),
      );
      const { room } = await createRes.json();
      const roomId: string = room.roomId;
      const hostCookie = createRes.cookies.get(hostCookieName(roomId))!;
      const cookieHeader = `${hostCookieName(roomId)}=${hostCookie.value}`;

      await currentRepo.addOrderItem(
        makeOrderItem({ itemId: "item-keep", roomId }),
        "八方雲集",
      );

      // Without host cookie -> 403
      const noAuthDelete = await deleteRoom(
        makeJsonRequest(`http://localhost/api/rooms/${roomId}`, "DELETE"),
        makeRoomParams(roomId),
      );
      expect(noAuthDelete.status).toBe(403);

      // While open -> 400
      const openDelete = await deleteRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "DELETE",
          undefined,
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(openDelete.status).toBe(400);

      // Close first
      const closeRes = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "close" },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(closeRes.status).toBe(200);

      // Archive closed room -> 200
      const archiveRes = await deleteRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "DELETE",
          undefined,
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(archiveRes.status).toBe(200);
      const archiveBody = await archiveRes.json();
      expectNoSecretHashes(archiveBody);
      expect(archiveBody.room.status).toBe("archived");
      expect(archiveBody.room.archivedAt).toBeTruthy();

      // Excluded from active rooms list
      const listRes = await listRooms();
      const listBody = await listRes.json();
      expect(listBody.rooms).toEqual([]);

      // Archived room returns 404 on GET / PATCH / DELETE / verify-*
      const getArchived = await getRoomDetail(
        new NextRequest(`http://localhost/api/rooms/${roomId}`, {
          headers: { cookie: cookieHeader },
        }),
        makeRoomParams(roomId),
      );
      expect(getArchived.status).toBe(404);

      const patchArchived = await patchRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "PATCH",
          { action: "updateMeta", hostNotes: "ignored" },
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(patchArchived.status).toBe(404);

      const deleteArchived = await deleteRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}`,
          "DELETE",
          undefined,
          cookieHeader,
        ),
        makeRoomParams(roomId),
      );
      expect(deleteArchived.status).toBe(404);

      const verifyRoomArchived = await verifyRoom(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}/verify-room`,
          "POST",
          { password: "x" },
        ),
        makeRoomParams(roomId),
      );
      expect(verifyRoomArchived.status).toBe(404);

      const verifyHostArchived = await verifyHost(
        makeJsonRequest(
          `http://localhost/api/rooms/${roomId}/verify-host`,
          "POST",
          { hostCode: "XXXXXX" },
        ),
        makeRoomParams(roomId),
      );
      expect(verifyHostArchived.status).toBe(404);

      // Soft-delete preserves rows in Rooms, OrderItems, and MenuCatalog
      expect(currentAdapter.getRawRows(SHEET_TABS.ROOMS)).toHaveLength(2);
      expect(currentAdapter.getRawRows(SHEET_TABS.ORDER_ITEMS)).toHaveLength(2);
      expect(currentAdapter.getRawRows(SHEET_TABS.MENU_CATALOG)).toHaveLength(2);
    });
  });

  describe("GET /api/restaurants", () => {
    it("returns deduplicated historical restaurant names from MenuCatalog and Rooms without exposing room secrets", async () => {
      await createRoom(
        makeJsonRequest("http://localhost/api/rooms", "POST", {
          hostNickname: "小明",
          orderDate: "2026-12-12",
          restaurantName: "梁社漢排骨",
          paymentMethod: "現金",
          roomPassword: "secret",
        }),
      );
      await currentRepo.upsertMenuCatalogItem(
        "八方雲集",
        "鍋貼",
        65,
        "2026-12-30T04:00:00.000Z",
      );

      const res = await listRestaurants();
      expect(res.status).toBe(200);
      const body = await res.json();
      expectNoSecretHashes(body);
      expect(body.restaurants).toEqual(["八方雲集", "梁社漢排骨"]);
    });
  });
});
