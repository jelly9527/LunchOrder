import { describe, expect, it } from "vitest";
import {
  buildGroupKey,
  buildOrderSummary,
  formatSummaryText,
  validateAndNormalizeCustomValues,
} from "@/lib/summary";
import type { CustomFieldDef, OrderItemRecord } from "@/lib/types";

const sampleFields: CustomFieldDef[] = [
  {
    id: "f-pepper",
    label: "胡椒鹽",
    type: "select",
    options: ["要", "不要"],
    required: true,
  },
  {
    id: "f-spice",
    label: "辣度",
    type: "select",
    options: ["不辣", "小辣", "大辣"],
    required: false,
  },
  {
    id: "f-note",
    label: "備註",
    type: "text",
    options: [],
    required: false,
  },
];

function makeItem(overrides: Partial<OrderItemRecord> = {}): OrderItemRecord {
  return {
    itemId: "item-1",
    roomId: "room-1",
    nickname: "Alice",
    itemName: "雞排",
    unitPrice: 85,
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

describe("validateAndNormalizeCustomValues", () => {
  it("enforces required fields, validates select options, trims values, and builds readable text", () => {
    const valid = validateAndNormalizeCustomValues(sampleFields, {
      胡椒鹽: " 要 ",
      辣度: " 小辣 ",
      備註: "  切塊  ",
    });

    expect(valid).toEqual({
      ok: true,
      values: {
        胡椒鹽: "要",
        辣度: "小辣",
        備註: "切塊",
      },
      readable: "胡椒鹽: 要 / 辣度: 小辣 / 備註: 切塊",
    });

    const missingRequired = validateAndNormalizeCustomValues(sampleFields, {
      胡椒鹽: "   ",
      辣度: "小辣",
    });
    expect(missingRequired.ok).toBe(false);
    if (!missingRequired.ok) {
      expect(missingRequired.error).toContain("胡椒鹽");
    }

    const invalidOption = validateAndNormalizeCustomValues(sampleFields, {
      胡椒鹽: "要",
      辣度: "地獄辣",
    });
    expect(invalidOption.ok).toBe(false);
    if (!invalidOption.ok) {
      expect(invalidOption.error).toContain("辣度");
    }
  });

  it("accepts input keyed by field id and omits empty optional fields", () => {
    const result = validateAndNormalizeCustomValues(sampleFields, {
      "f-pepper": "不要",
      "f-spice": "",
      "f-note": "   ",
    });

    expect(result).toEqual({
      ok: true,
      values: {
        胡椒鹽: "不要",
      },
      readable: "胡椒鹽: 不要",
    });
  });

  it("returns empty values and readable string when there are no custom fields", () => {
    const result = validateAndNormalizeCustomValues([], {
      任意欄位: "值",
    });

    expect(result).toEqual({
      ok: true,
      values: {},
      readable: "",
    });
  });
});

describe("buildGroupKey", () => {
  it("produces identical keys regardless of key insertion order, whitespace, or empty optional values", () => {
    const key1 = buildGroupKey(" 雞排 ", 85, {
      胡椒鹽: " 要 ",
      辣度: "小辣",
      備註: "",
    });
    const key2 = buildGroupKey("雞排", 85, {
      辣度: " 小辣 ",
      胡椒鹽: "要",
    });
    const key3 = buildGroupKey("雞排", 85, {
      備註: "   ",
      辣度: "小辣",
      胡椒鹽: "要",
    });

    expect(key1).toBe(key2);
    expect(key2).toBe(key3);
  });

  it("distinguishes items with different name, unitPrice, or custom values", () => {
    const base = buildGroupKey("雞排", 85, { 胡椒鹽: "要" });
    const diffOption = buildGroupKey("雞排", 85, { 胡椒鹽: "不要" });
    const diffPrice = buildGroupKey("雞排", 90, { 胡椒鹽: "要" });
    const diffName = buildGroupKey("雞腿排", 85, { 胡椒鹽: "要" });

    expect(base).not.toBe(diffOption);
    expect(base).not.toBe(diffPrice);
    expect(base).not.toBe(diffName);
  });
});

describe("buildOrderSummary", () => {
  it("merges items with identical trimmed itemName, unitPrice, and customValues despite key order or whitespace differences", () => {
    const itemA = makeItem({
      itemId: "i1",
      nickname: "Alice",
      itemName: " 雞排 ",
      unitPrice: 85,
      quantity: 1,
      customValues: { 胡椒鹽: "要", 辣度: " 小辣 " },
    });
    const itemB = makeItem({
      itemId: "i2",
      nickname: "Bob",
      itemName: "雞排",
      unitPrice: 85,
      quantity: 2,
      customValues: { 辣度: "小辣", 胡椒鹽: " 要 ", 備註: "" },
    });

    const expectedKey = buildGroupKey("雞排", 85, { 胡椒鹽: "要", 辣度: "小辣" });
    const summary = buildOrderSummary(
      [itemA, itemB],
      sampleFields,
      { [expectedKey]: true },
      "請多給胡椒鹽",
    );

    expect(summary.groups).toHaveLength(1);
    expect(summary.groups[0]).toEqual({
      groupKey: expectedKey,
      itemName: "雞排",
      unitPrice: 85,
      customValues: { 胡椒鹽: "要", 辣度: "小辣" },
      customReadable: "胡椒鹽: 要 / 辣度: 小辣",
      totalQuantity: 3,
      subtotal: 255,
      ordered: true,
      participants: [
        { nickname: "Alice", quantity: 1 },
        { nickname: "Bob", quantity: 2 },
      ],
    });
    expect(summary.totalQuantity).toBe(3);
    expect(summary.totalAmount).toBe(255);
    expect(summary.hostNotes).toBe("請多給胡椒鹽");
  });

  it("keeps different custom values in separate groups, maps ordered state, and aggregates same-nickname participants", () => {
    const items = [
      makeItem({
        itemId: "i1",
        nickname: "Alice",
        itemName: "雞排",
        unitPrice: 85,
        quantity: 1,
        customValues: { 胡椒鹽: "要" },
      }),
      makeItem({
        itemId: "i2",
        nickname: " Alice ",
        itemName: "雞排",
        unitPrice: 85,
        quantity: 2,
        customValues: { 胡椒鹽: "要" },
      }),
      makeItem({
        itemId: "i3",
        nickname: "Bob",
        itemName: "雞排",
        unitPrice: 85,
        quantity: 1,
        customValues: { 胡椒鹽: "不要" },
      }),
    ];

    const keyYes = buildGroupKey("雞排", 85, { 胡椒鹽: "要" });
    const keyNo = buildGroupKey("雞排", 85, { 胡椒鹽: "不要" });

    const summary = buildOrderSummary(
      items,
      sampleFields,
      { [keyYes]: true, [keyNo]: false },
      "",
    );

    expect(summary.groups).toHaveLength(2);
    expect(summary.groups[0]).toMatchObject({
      groupKey: keyYes,
      customReadable: "胡椒鹽: 要",
      totalQuantity: 3,
      subtotal: 255,
      ordered: true,
      participants: [{ nickname: "Alice", quantity: 3 }],
    });
    expect(summary.groups[1]).toMatchObject({
      groupKey: keyNo,
      customReadable: "胡椒鹽: 不要",
      totalQuantity: 1,
      subtotal: 85,
      ordered: false,
      participants: [{ nickname: "Bob", quantity: 1 }],
    });
    expect(summary.totalQuantity).toBe(4);
    expect(summary.totalAmount).toBe(340);
  });

  it("merges items when one uses field.id keys and another uses field.label keys", () => {
    const items = [
      makeItem({
        itemId: "i1",
        nickname: "Alice",
        itemName: "雞排",
        unitPrice: 85,
        quantity: 1,
        customValues: { "f-pepper": "要", "f-spice": "小辣" },
      }),
      makeItem({
        itemId: "i2",
        nickname: "Bob",
        itemName: "雞排",
        unitPrice: 85,
        quantity: 1,
        customValues: { 辣度: "小辣", 胡椒鹽: "要" },
      }),
    ];

    const summary = buildOrderSummary(items, sampleFields, {}, "");
    expect(summary.groups).toHaveLength(1);
    expect(summary.groups[0].totalQuantity).toBe(2);
    expect(summary.groups[0].customReadable).toBe("胡椒鹽: 要 / 辣度: 小辣");
  });
});

describe("formatSummaryText", () => {
  it("formats a Traditional Chinese copyable summary with restaurant, date, groups, totals, and host notes", () => {
    const items = [
      makeItem({
        itemId: "i1",
        nickname: "Alice",
        itemName: "雞排",
        unitPrice: 85,
        quantity: 2,
        customValues: { 胡椒鹽: "要", 辣度: "小辣" },
      }),
      makeItem({
        itemId: "i2",
        nickname: "Bob",
        itemName: "紅茶",
        unitPrice: 30,
        quantity: 1,
        customValues: {},
      }),
    ];

    const summary = buildOrderSummary(items, sampleFields, {}, "少冰謝謝");
    const text = formatSummaryText(
      {
        restaurantName: "派克脆皮雞排",
        orderDate: "2026-12-14",
        hostNickname: "Kevin",
      },
      summary,
    );

    expect(text).toContain("派克脆皮雞排");
    expect(text).toContain("2026-12-14");
    expect(text).toContain("Kevin");
    expect(text).toContain("雞排（胡椒鹽: 要 / 辣度: 小辣） x2");
    expect(text).toContain("紅茶 x1");
    expect(text).toContain("3");
    expect(text).toContain("200");
    expect(text).toContain("少冰謝謝");
  });

  it("handles empty order groups and omits empty host notes", () => {
    const summary = buildOrderSummary([], sampleFields, {}, "   ");
    const text = formatSummaryText(
      {
        restaurantName: "八方雲集",
        orderDate: "2026-12-14",
        hostNickname: "Kevin",
      },
      summary,
    );

    expect(text).toContain("八方雲集");
    expect(text).toContain("（目前尚無餐點）");
    expect(text).toContain("0 份 / $0");
    expect(text).not.toContain("主揪備註");
  });
});
