export const PAYMENT_METHOD_OPTIONS = [
  "現金",
  "LINE Pay Money",
  "銀行轉帳",
  "其他",
] as const;

export type PaymentMethodOption = (typeof PAYMENT_METHOD_OPTIONS)[number];

export interface PaymentMethodSelectionInput {
  selectedMethods: PaymentMethodOption[];
  bankCode?: string;
  bankAccountNumber?: string;
  otherDetail?: string;
}

export type PaymentMethodBuildResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

const DIGITS_ONLY_REGEX = /^\d+$/;

/**
 * Validates and formats multi-selected payment methods into a human-readable
 * string stored in Rooms.payment_method.
 */
export function buildPaymentMethodText(
  input: PaymentMethodSelectionInput,
): PaymentMethodBuildResult {
  const selectedSet = new Set(input.selectedMethods);
  const ordered = PAYMENT_METHOD_OPTIONS.filter((opt) => selectedSet.has(opt));

  if (ordered.length === 0) {
    return { ok: false, error: "請至少選擇一種收款方式" };
  }

  const parts: string[] = [];

  for (const method of ordered) {
    if (method === "銀行轉帳") {
      const trimmedCode = (input.bankCode ?? "").trim();
      if (!trimmedCode) {
        return { ok: false, error: "已選擇銀行轉帳，請輸入銀行代號" };
      }
      if (!DIGITS_ONLY_REGEX.test(trimmedCode)) {
        return { ok: false, error: "銀行代號僅能輸入純數字" };
      }

      const trimmedAccount = (input.bankAccountNumber ?? "").trim();
      if (!trimmedAccount) {
        return { ok: false, error: "已選擇銀行轉帳，請輸入銀行帳號" };
      }
      if (!DIGITS_ONLY_REGEX.test(trimmedAccount)) {
        return { ok: false, error: "銀行帳號僅能輸入純數字" };
      }

      parts.push(`銀行轉帳（代號 ${trimmedCode} / 帳號 ${trimmedAccount}）`);
      continue;
    }

    if (method === "其他") {
      const trimmedOther = (input.otherDetail ?? "").trim();
      if (!trimmedOther) {
        return { ok: false, error: "已選擇其他收款方式，請輸入說明" };
      }
      parts.push(`其他（${trimmedOther}）`);
      continue;
    }

    parts.push(method);
  }

  return { ok: true, value: parts.join("、") };
}

function splitTopLevel(raw: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "(" || ch === "（") {
      depth += 1;
    } else if ((ch === ")" || ch === "）") && depth > 0) {
      depth -= 1;
    } else if (depth === 0 && raw.startsWith(delimiter, i)) {
      parts.push(raw.slice(start, i));
      start = i + delimiter.length;
      i += delimiter.length - 1;
    }
  }

  parts.push(raw.slice(start));
  return parts;
}

/**
 * Extracts selectable payment method labels from a room's formatted `paymentMethod` string.
 * Shortens `銀行轉帳（代號 ... / 帳號 ...）` to `銀行轉帳` while keeping `其他（...）` descriptive.
 */
export function extractRoomPaymentChoices(paymentMethod: string): string[] {
  const trimmed = paymentMethod.trim();
  if (!trimmed) return [];

  const byComma = splitTopLevel(trimmed, "、")
    .map((part) => part.trim())
    .filter(Boolean);

  const rawTokens =
    byComma.length > 1
      ? byComma
      : splitTopLevel(trimmed, "/")
          .map((part) => part.trim())
          .filter(Boolean);

  const seen = new Set<string>();
  const choices: string[] = [];

  for (const token of rawTokens) {
    const normalized =
      token.startsWith("銀行轉帳（") || token.startsWith("銀行轉帳(")
        ? "銀行轉帳"
        : token;

    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      choices.push(normalized);
    }
  }

  return choices;
}
