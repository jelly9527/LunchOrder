import { describe, expect, it } from "vitest";
import {
  PAYMENT_METHOD_OPTIONS,
  buildPaymentMethodText,
} from "@/lib/payment-method";

describe("PAYMENT_METHOD_OPTIONS", () => {
  it("contains expected options without 街口支付 and with LINE Pay Money and 其他", () => {
    expect(PAYMENT_METHOD_OPTIONS).toEqual([
      "現金",
      "LINE Pay Money",
      "銀行轉帳",
      "其他",
    ]);
  });
});

describe("buildPaymentMethodText", () => {
  it("rejects empty selection", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: [],
        bankAccount: "",
        otherDetail: "",
      }),
    ).toEqual({
      ok: false,
      error: "請至少選擇一種收款方式",
    });
  });

  it("joins multiple selected methods in canonical order", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["LINE Pay Money", "現金"],
      }),
    ).toEqual({
      ok: true,
      value: "現金、LINE Pay Money",
    });
  });

  it("requires bankAccount when 銀行轉帳 is selected", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["現金", "銀行轉帳"],
        bankAccount: "   ",
      }),
    ).toEqual({
      ok: false,
      error: "已選擇銀行轉帳，請輸入銀行帳戶",
    });
  });

  it("requires otherDetail when 其他 is selected", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["其他"],
        otherDetail: "",
      }),
    ).toEqual({
      ok: false,
      error: "已選擇其他收款方式，請輸入說明",
    });
  });

  it("formats 銀行轉帳 account and 其他 detail together with other options", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["其他", "銀行轉帳", "LINE Pay Money"],
        bankAccount: " 台新(812) 2888-10-123456 ",
        otherDetail: " 全支付 ",
      }),
    ).toEqual({
      ok: true,
      value: "LINE Pay Money、銀行轉帳（台新(812) 2888-10-123456）、其他（全支付）",
    });
  });
});
