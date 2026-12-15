import { describe, expect, it } from "vitest";
import {
  buildItemSuggestions,
  normalizeLookupKey,
  todayInTaipei,
} from "@/lib/catalog";
import type { MenuCatalogItem, OrderItemRecord } from "@/lib/types";

function makeOrderItem(
  itemName: string,
  unitPrice: number,
  overrides: Partial<OrderItemRecord> = {},
): OrderItemRecord {
  return {
    itemId: "item-1",
    roomId: "room-1",
    nickname: "Alice",
    itemName,
    unitPrice,
    quantity: 1,
    customValues: {},
    customValuesReadable: "",
    paidByJoiner: false,
    confirmedByHost: false,
    paidMethod: "",
    createdAt: "2026-12-14T04:00:00.000Z",
    updatedAt: "2026-12-14T04:00:00.000Z",
    ...overrides,
  };
}

describe("normalizeLookupKey", () => {
  it("trims whitespace and lowercases ASCII characters", () => {
    expect(normalizeLookupKey("  八方雲集 ")).toBe("八方雲集");
    expect(normalizeLookupKey("  Bafang Dumpling  ")).toBe("bafang dumpling");
    expect(normalizeLookupKey("  McDonald's ")).toBe(
      normalizeLookupKey("mcdonald's"),
    );
  });
});

describe("todayInTaipei", () => {
  it("returns YYYY-MM-DD formatted date in Asia/Taipei timezone", () => {
    const result = todayInTaipei();
    const expected = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Taipei",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(result).toBe(expected);
  });
});

describe("buildItemSuggestions", () => {
  it("deduplicates by item name keeping the latest price for current and history items without duplicates across sections", () => {
    const currentItems: OrderItemRecord[] = [
      makeOrderItem(" 招牌鍋貼 ", 65, {
        itemId: "i1",
        createdAt: "2026-12-14T03:00:00.000Z",
        updatedAt: "2026-12-14T03:00:00.000Z",
      }),
      makeOrderItem("招牌鍋貼", 75, {
        itemId: "i2",
        nickname: "Bob",
        createdAt: "2026-12-14T04:00:00.000Z",
        updatedAt: "2026-12-14T04:00:00.000Z",
      }),
      makeOrderItem("Latte", 90, { itemId: "i3" }),
    ];

    const catalogItems: MenuCatalogItem[] = [
      {
        restaurantName: "八方雲集",
        itemName: "招牌鍋貼",
        unitPrice: 65,
        lastOrderedAt: "2026-12-10T04:00:00.000Z",
      },
      {
        restaurantName: "八方雲集",
        itemName: "latte",
        unitPrice: 80,
        lastOrderedAt: "2026-12-10T04:00:00.000Z",
      },
      {
        restaurantName: "八方雲集",
        itemName: " 酸辣湯 ",
        unitPrice: 35,
        lastOrderedAt: "2026-12-09T04:00:00.000Z",
      },
      {
        restaurantName: "八方雲集",
        itemName: "酸辣湯",
        unitPrice: 40,
        lastOrderedAt: "2026-12-11T04:00:00.000Z",
      },
    ];

    const suggestions = buildItemSuggestions(currentItems, catalogItems);

    expect(suggestions).toEqual([
      { itemName: "招牌鍋貼", unitPrice: 75, source: "current" },
      { itemName: "Latte", unitPrice: 90, source: "current" },
      { itemName: "酸辣湯", unitPrice: 40, source: "history" },
    ]);
  });

  it("prefers later array entry when timestamps are identical or empty", () => {
    const currentItems: OrderItemRecord[] = [
      makeOrderItem("雞排", 85, {
        itemId: "i1",
        createdAt: "",
        updatedAt: "",
      }),
      makeOrderItem("雞排", 95, {
        itemId: "i2",
        createdAt: "",
        updatedAt: "",
      }),
    ];

    expect(buildItemSuggestions(currentItems, [])).toEqual([
      { itemName: "雞排", unitPrice: 95, source: "current" },
    ]);
  });
});
