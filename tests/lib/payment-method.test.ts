import { describe, expect, it } from "vitest";
import {
  PAYMENT_METHOD_OPTIONS,
  buildPaymentMethodText,
  extractRoomPaymentChoices,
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

  it("requires bankCode when 銀行轉帳 is selected", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["現金", "銀行轉帳"],
        bankCode: "   ",
        bankAccountNumber: "28881012345678",
      }),
    ).toEqual({
      ok: false,
      error: "已選擇銀行轉帳，請輸入銀行代號",
    });
  });

  it("rejects non-digit characters in bankCode", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["銀行轉帳"],
        bankCode: "812-A",
        bankAccountNumber: "28881012345678",
      }),
    ).toEqual({
      ok: false,
      error: "銀行代號僅能輸入純數字",
    });
  });

  it("requires bankAccountNumber when 銀行轉帳 is selected", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["銀行轉帳"],
        bankCode: "812",
        bankAccountNumber: "   ",
      }),
    ).toEqual({
      ok: false,
      error: "已選擇銀行轉帳，請輸入銀行帳號",
    });
  });

  it("rejects non-digit characters in bankAccountNumber", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["銀行轉帳"],
        bankCode: "812",
        bankAccountNumber: "2888-10-123456",
      }),
    ).toEqual({
      ok: false,
      error: "銀行帳號僅能輸入純數字",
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

  it("formats 銀行轉帳 code/account and 其他 detail together with other options", () => {
    expect(
      buildPaymentMethodText({
        selectedMethods: ["其他", "銀行轉帳", "LINE Pay Money"],
        bankCode: "812",
        bankAccountNumber: "28881012345678",
        otherDetail: " 全支付 ",
      }),
    ).toEqual({
      ok: true,
      value:
        "LINE Pay Money、銀行轉帳（代號 812 / 帳號 28881012345678）、其他（全支付）",
    });
  });
});

describe("extractRoomPaymentChoices", () => {
  it("extracts multiple choices and shortens 銀行轉帳 details to 銀行轉帳", () => {
    expect(
      extractRoomPaymentChoices(
        "現金、LINE Pay Money、銀行轉帳（代號 812 / 帳號 28881012345678）、其他（全支付）",
      ),
    ).toEqual(["現金", "LINE Pay Money", "銀行轉帳", "其他（全支付）"]);
  });

  it("extracts a single choice cleanly", () => {
    expect(extractRoomPaymentChoices("現金")).toEqual(["現金"]);
    expect(
      extractRoomPaymentChoices("銀行轉帳（代號 812 / 帳號 28881012345678）"),
    ).toEqual(["銀行轉帳"]);
  });

  it("handles legacy slash-separated choices outside parentheses", () => {
    expect(extractRoomPaymentChoices("現金 / LINE Pay")).toEqual([
      "現金",
      "LINE Pay",
    ]);
  });

  it("returns empty array for blank input", () => {
    expect(extractRoomPaymentChoices("   ")).toEqual([]);
  });
});
