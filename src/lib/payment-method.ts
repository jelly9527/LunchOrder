export const PAYMENT_METHOD_OPTIONS = [
  "現金",
  "LINE Pay Money",
  "銀行轉帳",
  "其他",
] as const;

export type PaymentMethodOption = (typeof PAYMENT_METHOD_OPTIONS)[number];

export interface PaymentMethodSelectionInput {
  selectedMethods: PaymentMethodOption[];
  bankAccount?: string;
  otherDetail?: string;
}

export type PaymentMethodBuildResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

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
      const trimmedBank = (input.bankAccount ?? "").trim();
      if (!trimmedBank) {
        return { ok: false, error: "已選擇銀行轉帳，請輸入銀行帳戶" };
      }
      parts.push(`銀行轉帳（${trimmedBank}）`);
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
