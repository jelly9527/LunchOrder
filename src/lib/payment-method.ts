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
