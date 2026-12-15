"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UtensilsCrossed,
} from "lucide-react";
import { normalizeLookupKey, todayInTaipei } from "@/lib/catalog";
import {
  PAYMENT_METHOD_OPTIONS,
  buildPaymentMethodText,
  type PaymentMethodOption,
} from "@/lib/payment-method";
import type { CustomFieldDef, CustomFieldType, RoomPublic } from "@/lib/types";

const NICKNAME_STORAGE_KEY = "lunch_order_nickname";

interface CustomFieldDraft {
  id: string;
  label: string;
  type: CustomFieldType;
  optionsText: string;
  required: boolean;
}

interface CreatedRoomResult {
  room: RoomPublic;
  hostCode: string;
}

function parseSelectOptions(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，]/)
        .map((opt) => opt.trim())
        .filter(Boolean),
    ),
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  if (typeof document !== "undefined") {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }

  return false;
}

export default function CreateRoomForm() {
  const [hostNickname, setHostNickname] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [restaurantName, setRestaurantName] = useState("");
  const [historicalRestaurants, setHistoricalRestaurants] = useState<string[]>(
    [],
  );
  const [selectedPaymentMethods, setSelectedPaymentMethods] = useState<
    PaymentMethodOption[]
  >([]);
  const [bankCode, setBankCode] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [otherPaymentDetail, setOtherPaymentDetail] = useState("");
  const [roomPassword, setRoomPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [menuNote, setMenuNote] = useState("");
  const [customFields, setCustomFields] = useState<CustomFieldDraft[]>([]);

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdResult, setCreatedResult] = useState<CreatedRoomResult | null>(
    null,
  );
  const [copiedHostCode, setCopiedHostCode] = useState(false);

  const nextFieldSeqRef = useRef(1);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setOrderDate((prev) => (prev ? prev : todayInTaipei()));

    try {
      const savedNickname = window.localStorage.getItem(NICKNAME_STORAGE_KEY);
      if (savedNickname && savedNickname.trim()) {
        setHostNickname((prev) => (prev ? prev : savedNickname.trim()));
      }
    } catch {
      // Ignore unavailable localStorage
    }

    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch("/api/restaurants", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { restaurants?: string[] };
        if (Array.isArray(data.restaurants)) {
          setHistoricalRestaurants(
            data.restaurants.filter(
              (name): name is string =>
                typeof name === "string" && name.trim().length > 0,
            ),
          );
        }
      } catch {
        // Ignore network/abort errors; users can still type any restaurant manually
      }
    })();

    return () => {
      controller.abort();
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const matchedRestaurantValue = useMemo(() => {
    const targetKey = normalizeLookupKey(restaurantName);
    if (!targetKey) return "";
    return (
      historicalRestaurants.find(
        (name) => normalizeLookupKey(name) === targetKey,
      ) ?? ""
    );
  }, [restaurantName, historicalRestaurants]);

  const handleTogglePaymentMethod = (option: PaymentMethodOption) => {
    setSelectedPaymentMethods((prev) =>
      prev.includes(option)
        ? prev.filter((item) => item !== option)
        : [...prev, option],
    );
    setFormError(null);
  };

  const handleAddCustomField = () => {
    const fieldId = `field_${nextFieldSeqRef.current}`;
    nextFieldSeqRef.current += 1;
    setCustomFields((prev) => [
      ...prev,
      {
        id: fieldId,
        label: "",
        type: "text",
        optionsText: "",
        required: false,
      },
    ]);
    setFormError(null);
  };

  const handleUpdateCustomField = (
    id: string,
    patch: Partial<CustomFieldDraft>,
  ) => {
    setCustomFields((prev) =>
      prev.map((field) => (field.id === id ? { ...field, ...patch } : field)),
    );
    setFormError(null);
  };

  const handleRemoveCustomField = (id: string) => {
    setCustomFields((prev) => prev.filter((field) => field.id !== id));
    setFormError(null);
  };

  const validateAndBuildPayload = ():
    | {
        ok: true;
        payload: {
          hostNickname: string;
          orderDate: string;
          restaurantName: string;
          paymentMethod: string;
          roomPassword: string;
          menuNote: string;
          customFields: CustomFieldDef[];
        };
      }
    | { ok: false; error: string } => {
    const trimmedHostNickname = hostNickname.trim();
    if (!trimmedHostNickname) {
      return { ok: false, error: "請填寫團主暱稱" };
    }

    const trimmedOrderDate = orderDate.trim();
    if (!trimmedOrderDate) {
      return { ok: false, error: "請填寫訂餐日期" };
    }

    const trimmedRestaurantName = restaurantName.trim();
    if (!trimmedRestaurantName) {
      return { ok: false, error: "請填寫店家名稱" };
    }

    const paymentResult = buildPaymentMethodText({
      selectedMethods: selectedPaymentMethods,
      bankCode,
      bankAccountNumber,
      otherDetail: otherPaymentDetail,
    });
    if (!paymentResult.ok) {
      return { ok: false, error: paymentResult.error };
    }

    const seenLabels = new Set<string>();
    const builtCustomFields: CustomFieldDef[] = [];

    for (let index = 0; index < customFields.length; index += 1) {
      const draft = customFields[index];
      const label = draft.label.trim();
      if (!label) {
        return {
          ok: false,
          error: `請填寫第 ${index + 1} 個自訂欄位的名稱（或移除該欄位）`,
        };
      }

      if (seenLabels.has(label)) {
        return { ok: false, error: `自訂欄位名稱不可重複：「${label}」` };
      }
      seenLabels.add(label);

      let options: string[] = [];
      if (draft.type === "select") {
        options = parseSelectOptions(draft.optionsText);
        if (options.length === 0) {
          return {
            ok: false,
            error: `「${label}」為下拉選項，請至少輸入一個選項（以逗號分隔）`,
          };
        }
      }

      builtCustomFields.push({
        id: draft.id,
        label,
        type: draft.type,
        options,
        required: draft.required,
      });
    }

    return {
      ok: true,
      payload: {
        hostNickname: trimmedHostNickname,
        orderDate: trimmedOrderDate,
        restaurantName: trimmedRestaurantName,
        paymentMethod: paymentResult.value,
        roomPassword: roomPassword.trim() === "" ? "" : roomPassword,
        menuNote: menuNote.trim(),
        customFields: builtCustomFields,
      },
    };
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const validated = validateAndBuildPayload();
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    setFormError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(validated.payload),
      });

      let data: {
        room?: RoomPublic;
        hostCode?: string;
        error?: string;
      } | null = null;
      try {
        data = (await response.json()) as {
          room?: RoomPublic;
          hostCode?: string;
          error?: string;
        };
      } catch {
        data = null;
      }

      if (!response.ok || !data?.room?.roomId || !data?.hostCode) {
        setFormError(
          typeof data?.error === "string" && data.error.trim()
            ? data.error.trim()
            : "建立開團失敗，請檢查欄位後再試。",
        );
        return;
      }

      try {
        window.localStorage.setItem(
          NICKNAME_STORAGE_KEY,
          validated.payload.hostNickname,
        );
      } catch {
        // Ignore unavailable localStorage
      }

      setCreatedResult({
        room: data.room,
        hostCode: data.hostCode,
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setFormError(
        err instanceof Error && err.message.trim()
          ? err.message
          : "連線失敗，無法建立開團，請稍後再試。",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyHostCode = async () => {
    if (!createdResult) return;
    const ok = await copyTextToClipboard(createdResult.hostCode);
    if (!ok) {
      setFormError("瀏覽器不支援自動複製，請手動選取並複製管理密碼。");
      return;
    }
    setFormError(null);
    setCopiedHostCode(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedHostCode(false);
    }, 2500);
  };

  if (createdResult) {
    const { room, hostCode } = createdResult;

    return (
      <div className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
        <div className="mx-auto max-w-2xl">
          <div className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm sm:p-8">
            <div className="flex flex-col items-center text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <h1 className="mt-4 text-2xl font-bold tracking-tight text-stone-900">
                開團成功！
              </h1>
              <p className="mt-1.5 text-sm text-stone-600">
                「{room.restaurantName}」點餐房間已建立，同事現在即可進入跟團點餐。
              </p>
            </div>

            <div className="mt-6 rounded-2xl border border-amber-300 bg-amber-50/80 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                <ShieldCheck className="h-4 w-4 text-amber-700" />
                <span>團主管理密碼（請妥善保存）</span>
              </div>

              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="rounded-xl border border-amber-200 bg-white px-4 py-3 text-center font-mono text-2xl font-bold tracking-[0.22em] text-stone-900 select-all sm:flex-1">
                  {hostCode}
                </div>

                <button
                  type="button"
                  onClick={() => void handleCopyHostCode()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700"
                >
                  {copiedHostCode ? (
                    <>
                      <Check className="h-4 w-4" />
                      <span>已複製！</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      <span>一鍵複製</span>
                    </>
                  )}
                </button>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-amber-900">
                系統已自動替目前瀏覽器記錄團主身分。若您之後要使用手機或其他裝置結團、修改訂單、確認收款或刪除開團，需要輸入這組密碼驗證團主身分（密碼僅在此畫面顯示一次）。
              </p>
            </div>

            <dl className="mt-6 grid grid-cols-1 gap-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-stone-500">店家名稱</dt>
                <dd className="mt-0.5 font-semibold text-stone-900">
                  {room.restaurantName}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">訂餐日期</dt>
                <dd className="mt-0.5 font-semibold text-stone-900">
                  {room.orderDate}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">團主暱稱</dt>
                <dd className="mt-0.5 font-semibold text-stone-900">
                  {room.hostNickname}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">收款方式</dt>
                <dd className="mt-0.5 font-semibold text-stone-900">
                  {room.paymentMethod}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">房間存取權限</dt>
                <dd className="mt-0.5 font-medium text-stone-800">
                  {room.hasPassword ? "已設定房間密碼" : "免密碼自由進入"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">自訂填寫欄位</dt>
                <dd className="mt-0.5 font-medium text-stone-800">
                  {room.customFields.length > 0
                    ? `${room.customFields.length} 個欄位（${room.customFields.map((f) => f.label).join("、")}）`
                    : "無"}
                </dd>
              </div>
            </dl>

            {formError && (
              <p className="mt-4 text-center text-xs font-medium text-rose-700">
                {formError}
              </p>
            )}

            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Link
                href={`/rooms/${room.roomId}`}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-600 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700"
              >
                <span>前往點餐房間</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/"
                className="inline-flex items-center justify-center rounded-xl border border-stone-300 bg-white px-5 py-3 text-sm font-medium text-stone-700 transition hover:bg-stone-50"
              >
                回到首頁
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200/80 bg-white/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>回到開團清單</span>
          </Link>

          <div className="flex items-center gap-2 text-sm font-semibold text-stone-700">
            <UtensilsCrossed className="h-4 w-4 text-amber-600" />
            <span>點餐小幫手</span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-stone-900">
            我要開團
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            填寫今日訂餐店家與收款方式，送出後即可分享房間連結給同事點餐。
          </p>
        </div>

        <form
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
          className="space-y-6 rounded-3xl border border-stone-200 bg-white p-5 shadow-xs sm:p-7"
        >
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{formError}</span>
            </div>
          )}

          <section className="space-y-4">
            <h2 className="border-b border-stone-100 pb-2 text-base font-semibold text-stone-900">
              基本開團資訊
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="hostNickname"
                  className="block text-sm font-medium text-stone-800"
                >
                  團主暱稱 <span className="text-rose-600">*</span>
                </label>
                <input
                  id="hostNickname"
                  type="text"
                  value={hostNickname}
                  onChange={(e) => {
                    setHostNickname(e.target.value);
                    setFormError(null);
                  }}
                  placeholder="例如：小明 / Alice"
                  aria-required="true"
                  className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="orderDate"
                  className="block text-sm font-medium text-stone-800"
                >
                  訂餐日期 <span className="text-rose-600">*</span>
                </label>
                <input
                  id="orderDate"
                  type="date"
                  value={orderDate}
                  onChange={(e) => {
                    setOrderDate(e.target.value);
                    setFormError(null);
                  }}
                  aria-required="true"
                  className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="restaurantName"
                className="block text-sm font-medium text-stone-800"
              >
                店家名稱 <span className="text-rose-600">*</span>
              </label>

              {historicalRestaurants.length > 0 && (
                <div className="mt-1.5">
                  <select
                    id="restaurantHistorySelect"
                    aria-label="從歷史店家快速帶入"
                    value={matchedRestaurantValue}
                    onChange={(e) => {
                      if (e.target.value) {
                        setRestaurantName(e.target.value);
                        setFormError(null);
                      }
                    }}
                    className="w-full rounded-xl border border-stone-200 bg-stone-50/80 px-3.5 py-2 text-sm text-stone-700 focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                  >
                    <option value="">
                      — 從歷史店家快速帶入（或下方直接輸入新店家）—
                    </option>
                    {historicalRestaurants.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <input
                id="restaurantName"
                type="text"
                value={restaurantName}
                onChange={(e) => {
                  setRestaurantName(e.target.value);
                  setFormError(null);
                }}
                placeholder="例如：八方雲集、梁社漢排骨、迷客夏"
                aria-required="true"
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
              />
            </div>

            <div>
              <span className="block text-sm font-medium text-stone-800">
                收款方式（可多選） <span className="text-rose-600">*</span>
              </span>
              <div
                className="mt-2 flex flex-wrap gap-2"
                role="group"
                aria-label="收款方式（可多選）"
              >
                {PAYMENT_METHOD_OPTIONS.map((option) => {
                  const isSelected = selectedPaymentMethods.includes(option);
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleTogglePaymentMethod(option)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                        isSelected
                          ? "border-amber-500 bg-amber-50 text-amber-800 shadow-2xs"
                          : "border-stone-200 bg-stone-50 text-stone-700 hover:border-stone-300 hover:bg-stone-100"
                      }`}
                    >
                      {isSelected && (
                        <Check className="h-3.5 w-3.5 text-amber-600" />
                      )}
                      <span>{option}</span>
                    </button>
                  );
                })}
              </div>

              {selectedPaymentMethods.includes("銀行轉帳") && (
                <div className="mt-3 rounded-xl border border-amber-200/80 bg-amber-50/40 p-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_1fr]">
                    <div>
                      <label
                        htmlFor="bankCode"
                        className="block text-xs font-medium text-stone-800"
                      >
                        銀行代號 <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="bankCode"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={10}
                        value={bankCode}
                        onChange={(e) => {
                          setBankCode(e.target.value.replace(/\D/g, ""));
                          setFormError(null);
                        }}
                        placeholder="例如：812"
                        aria-required="true"
                        className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 font-mono text-sm text-stone-900 placeholder:font-sans placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="bankAccountNumber"
                        className="block text-xs font-medium text-stone-800"
                      >
                        銀行帳號 <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="bankAccountNumber"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={bankAccountNumber}
                        onChange={(e) => {
                          setBankAccountNumber(e.target.value.replace(/\D/g, ""));
                          setFormError(null);
                        }}
                        placeholder="例如：28881012345678（純數字）"
                        aria-required="true"
                        className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 font-mono text-sm text-stone-900 placeholder:font-sans placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                      />
                    </div>
                  </div>
                  <p className="mt-1.5 text-xs text-stone-500">
                    僅限輸入純數字，系統會自動過濾「-」與其他符號。
                  </p>
                </div>
              )}

              {selectedPaymentMethods.includes("其他") && (
                <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50/80 p-3">
                  <label
                    htmlFor="otherPaymentDetail"
                    className="block text-xs font-medium text-stone-800"
                  >
                    其他收款方式說明 <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="otherPaymentDetail"
                    type="text"
                    value={otherPaymentDetail}
                    onChange={(e) => {
                      setOtherPaymentDetail(e.target.value);
                      setFormError(null);
                    }}
                    placeholder="例如：悠遊付、全支付、貨到再平分"
                    aria-required="true"
                    className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                  />
                </div>
              )}
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="border-b border-stone-100 pb-2 text-base font-semibold text-stone-900">
              進階與選填設定
            </h2>

            <div>
              <label
                htmlFor="roomPassword"
                className="block text-sm font-medium text-stone-800"
              >
                房間密碼（選填）
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="roomPassword"
                  type={showPassword ? "text" : "password"}
                  value={roomPassword}
                  onChange={(e) => {
                    setRoomPassword(e.target.value);
                    setFormError(null);
                  }}
                  placeholder="留空代表開放所有人直接進入點餐"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pr-10 pl-10 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "隱藏房間密碼" : "顯示房間密碼"}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              <p className="mt-1 text-xs text-stone-500">
                設定後，同事進入房間前需先輸入此密碼才能查看明細與點餐。
              </p>
            </div>

            <div>
              <label
                htmlFor="menuNote"
                className="block text-sm font-medium text-stone-800"
              >
                菜單備註／連結（選填）
              </label>
              <textarea
                id="menuNote"
                rows={3}
                value={menuNote}
                onChange={(e) => {
                  setMenuNote(e.target.value);
                  setFormError(null);
                }}
                placeholder="可貼上 Teams 菜單訊息連結、截單時間提醒或店家注意事項"
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
              />
            </div>
          </section>

          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-amber-600" />
                <h2 className="text-base font-semibold text-stone-900">
                  自訂填寫欄位（選填）
                </h2>
              </div>
              <button
                type="button"
                onClick={handleAddCustomField}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新增欄位</span>
              </button>
            </div>

            {customFields.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/60 px-4 py-5 text-center text-xs leading-relaxed text-stone-500">
                需要讓同事額外填寫「胡椒鹽」、「甜度冰塊」或「加飯／備註」嗎？點擊右上方「新增欄位」即可自由設定。
              </div>
            ) : (
              <div className="space-y-3">
                {customFields.map((field, index) => {
                  const previewOptions =
                    field.type === "select"
                      ? parseSelectOptions(field.optionsText)
                      : [];

                  return (
                    <div
                      key={field.id}
                      className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4"
                    >
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-xs font-semibold text-stone-600">
                          自訂欄位 #{index + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveCustomField(field.id)}
                          aria-label={`移除自訂欄位 ${index + 1}`}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-600 transition hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>移除</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                        <div className="sm:col-span-6">
                          <label
                            htmlFor={`${field.id}-label`}
                            className="block text-xs font-medium text-stone-700"
                          >
                            欄位名稱 <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id={`${field.id}-label`}
                            type="text"
                            value={field.label}
                            onChange={(e) =>
                              handleUpdateCustomField(field.id, {
                                label: e.target.value,
                              })
                            }
                            placeholder="例如：胡椒鹽、甜度、飯量"
                            className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                          />
                        </div>

                        <div className="sm:col-span-4">
                          <label
                            htmlFor={`${field.id}-type`}
                            className="block text-xs font-medium text-stone-700"
                          >
                            欄位類型
                          </label>
                          <select
                            id={`${field.id}-type`}
                            value={field.type}
                            onChange={(e) =>
                              handleUpdateCustomField(field.id, {
                                type: e.target.value as CustomFieldType,
                              })
                            }
                            className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                          >
                            <option value="text">文字輸入</option>
                            <option value="select">下拉選項</option>
                          </select>
                        </div>

                        <div className="flex items-end pb-1.5 sm:col-span-2">
                          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-stone-700 select-none">
                            <input
                              type="checkbox"
                              checked={field.required}
                              onChange={(e) =>
                                handleUpdateCustomField(field.id, {
                                  required: e.target.checked,
                                })
                              }
                              className="h-4 w-4 rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                            />
                            <span>必填</span>
                          </label>
                        </div>
                      </div>

                      {field.type === "select" && (
                        <div className="mt-3">
                          <label
                            htmlFor={`${field.id}-options`}
                            className="block text-xs font-medium text-stone-700"
                          >
                            下拉選單選項 <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id={`${field.id}-options`}
                            type="text"
                            value={field.optionsText}
                            onChange={(e) =>
                              handleUpdateCustomField(field.id, {
                                optionsText: e.target.value,
                              })
                            }
                            placeholder="例如：要, 不要"
                            className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                          />
                          <p className="mt-1 text-xs text-stone-500">
                            請以逗號分隔選項（支援半形或全形逗號），例如：要, 不要
                          </p>
                          {previewOptions.length > 0 && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <span className="text-xs text-stone-500">
                                選項預覽：
                              </span>
                              {previewOptions.map((option) => (
                                <span
                                  key={option}
                                  className="rounded-md border border-stone-200 bg-white px-2 py-0.5 text-xs text-stone-700"
                                >
                                  {option}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={handleAddCustomField}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-stone-300 bg-white py-2.5 text-xs font-semibold text-stone-600 transition hover:border-amber-400 hover:bg-amber-50/50 hover:text-amber-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>再新增一個自訂欄位</span>
                </button>
              </div>
            )}
          </section>

          <div className="flex flex-col-reverse gap-3 border-t border-stone-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <Link
              href="/"
              className="inline-flex items-center justify-center rounded-xl border border-stone-300 bg-white px-5 py-3 text-sm font-medium text-stone-700 transition hover:bg-stone-50"
            >
              取消返回
            </Link>

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-6 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>建立開團中...</span>
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  <span>送出建立開團</span>
                </>
              )}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
