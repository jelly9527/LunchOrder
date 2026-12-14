import type {
  CustomFieldDef,
  OrderItemRecord,
  OrderSummary,
  RoomPublic,
  SummaryGroup,
} from "@/lib/types";

export type CustomValuesValidationResult =
  | { ok: true; values: Record<string, string>; readable: string }
  | { ok: false; error: string };

function readTrimmedString(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (value === null || value === undefined) {
    return "";
  }
  return String(value).trim();
}

function compareKeys(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function normalizeCustomEntries(
  customValues: Record<string, string> | undefined,
): Array<[string, string]> {
  const deduped = new Map<string, string>();
  for (const [rawKey, rawValue] of Object.entries(customValues ?? {})) {
    const key = rawKey.trim();
    const value = readTrimmedString(rawValue);
    if (!key || !value) {
      continue;
    }
    deduped.set(key, value);
  }
  return Array.from(deduped.entries()).sort(([a], [b]) => compareKeys(a, b));
}

function normalizeGroupCustomValues(
  rawCustomValues: Record<string, string> | undefined,
  fields: CustomFieldDef[],
): { customValues: Record<string, string>; customReadable: string } {
  const keyToLabel = new Map<string, string>();
  const fieldOrder: string[] = [];

  for (const field of fields) {
    const label = field.label.trim();
    const id = field.id.trim();
    if (label) {
      keyToLabel.set(label, label);
      fieldOrder.push(label);
    }
    if (id && label) {
      keyToLabel.set(id, label);
    }
  }

  const mapped = new Map<string, string>();
  for (const [rawKey, rawValue] of Object.entries(rawCustomValues ?? {})) {
    const trimmedKey = rawKey.trim();
    const trimmedVal = readTrimmedString(rawValue);
    if (!trimmedKey || !trimmedVal) {
      continue;
    }
    const canonicalKey = keyToLabel.get(trimmedKey) ?? trimmedKey;
    mapped.set(canonicalKey, trimmedVal);
  }

  const orderedEntries: Array<[string, string]> = [];
  const usedKeys = new Set<string>();

  for (const label of fieldOrder) {
    if (usedKeys.has(label)) continue;
    const val = mapped.get(label);
    if (val) {
      orderedEntries.push([label, val]);
      usedKeys.add(label);
    }
  }

  const extraEntries = Array.from(mapped.entries())
    .filter(([key]) => !usedKeys.has(key))
    .sort(([a], [b]) => compareKeys(a, b));

  const allEntries = [...orderedEntries, ...extraEntries];
  const customValues: Record<string, string> = {};
  for (const [k, v] of allEntries) {
    customValues[k] = v;
  }

  const customReadable = allEntries.map(([k, v]) => `${k}: ${v}`).join(" / ");
  return { customValues, customReadable };
}

/**
 * Validates user-submitted custom field values against a room's field definitions
 * and returns trimmed, label-keyed values alongside a readable summary string.
 */
export function validateAndNormalizeCustomValues(
  fields: CustomFieldDef[],
  input: Record<string, string>,
): CustomValuesValidationResult {
  const safeInput = input ?? {};
  const values: Record<string, string> = {};
  const readableParts: string[] = [];

  for (const field of fields) {
    const fromId = readTrimmedString(safeInput[field.id]);
    const fromLabel = readTrimmedString(safeInput[field.label]);
    const value = fromId || fromLabel;

    if (field.required && !value) {
      return { ok: false, error: `請填寫「${field.label}」` };
    }

    if (field.type === "select" && value) {
      const allowedOptions = new Set(
        field.options.map((opt) => opt.trim()).filter(Boolean),
      );
      if (!allowedOptions.has(value)) {
        return { ok: false, error: `「${field.label}」選項無效` };
      }
    }

    if (value) {
      const label = field.label.trim() || field.label;
      values[label] = value;
      readableParts.push(`${label}: ${value}`);
    }
  }

  return {
    ok: true,
    values,
    readable: readableParts.join(" / "),
  };
}

/**
 * Builds a deterministic grouping key independent of customValues key insertion order,
 * surrounding whitespace, and empty optional fields.
 */
export function buildGroupKey(
  itemName: string,
  unitPrice: number,
  customValues: Record<string, string>,
): string {
  const normalizedName = itemName.trim();
  const sortedPairs = normalizeCustomEntries(customValues);
  return JSON.stringify([normalizedName, unitPrice, sortedPairs]);
}

/**
 * Aggregates order items into grouped line items with participant quantities,
 * ordered status, and grand totals.
 */
export function buildOrderSummary(
  items: OrderItemRecord[],
  fields: CustomFieldDef[],
  orderedGroups: Record<string, boolean>,
  hostNotes: string,
): OrderSummary {
  const groupMap = new Map<
    string,
    {
      groupKey: string;
      itemName: string;
      unitPrice: number;
      customValues: Record<string, string>;
      customReadable: string;
      totalQuantity: number;
      participantMap: Map<string, number>;
    }
  >();

  for (const item of items) {
    const itemName = item.itemName.trim();
    const { customValues, customReadable } = normalizeGroupCustomValues(
      item.customValues,
      fields,
    );
    const groupKey = buildGroupKey(itemName, item.unitPrice, customValues);

    let group = groupMap.get(groupKey);
    if (!group) {
      group = {
        groupKey,
        itemName,
        unitPrice: item.unitPrice,
        customValues,
        customReadable,
        totalQuantity: 0,
        participantMap: new Map<string, number>(),
      };
      groupMap.set(groupKey, group);
    }

    group.totalQuantity += item.quantity;
    const nickname = item.nickname.trim() || "匿名";
    group.participantMap.set(
      nickname,
      (group.participantMap.get(nickname) ?? 0) + item.quantity,
    );
  }

  const safeOrdered = orderedGroups ?? {};
  const groups: SummaryGroup[] = [];
  let totalQuantity = 0;
  let totalAmount = 0;

  for (const group of groupMap.values()) {
    const subtotal = group.unitPrice * group.totalQuantity;
    totalQuantity += group.totalQuantity;
    totalAmount += subtotal;

    groups.push({
      groupKey: group.groupKey,
      itemName: group.itemName,
      unitPrice: group.unitPrice,
      customValues: group.customValues,
      customReadable: group.customReadable,
      totalQuantity: group.totalQuantity,
      subtotal,
      ordered: Boolean(safeOrdered[group.groupKey]),
      participants: Array.from(group.participantMap.entries()).map(
        ([nickname, quantity]) => ({ nickname, quantity }),
      ),
    });
  }

  return {
    groups,
    totalQuantity,
    totalAmount,
    hostNotes: hostNotes ?? "",
  };
}

/**
 * Formats an OrderSummary into a Traditional Chinese plain-text summary suitable for copying.
 */
export function formatSummaryText(
  room: Pick<RoomPublic, "restaurantName" | "orderDate" | "hostNickname">,
  summary: OrderSummary,
): string {
  const lines: string[] = [
    `【${room.restaurantName}】訂餐彙總`,
    `日期：${room.orderDate}`,
    `揪團主：${room.hostNickname}`,
    "",
  ];

  if (summary.groups.length === 0) {
    lines.push("（目前尚無餐點）");
  } else {
    summary.groups.forEach((group, index) => {
      const customPart = group.customReadable
        ? `（${group.customReadable}）`
        : "";
      lines.push(
        `${index + 1}. ${group.itemName}${customPart} x${group.totalQuantity}（$${group.subtotal}）`,
      );
    });
  }

  lines.push("", `總計：${summary.totalQuantity} 份 / $${summary.totalAmount}`);

  const trimmedNotes = summary.hostNotes.trim();
  if (trimmedNotes) {
    lines.push(`主揪備註：${trimmedNotes}`);
  }

  return lines.join("\n");
}
