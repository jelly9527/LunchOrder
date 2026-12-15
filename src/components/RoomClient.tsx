"use client";

import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  MessageSquareText,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Unlock,
  User,
  Users,
  UtensilsCrossed,
  Wallet,
  X,
} from "lucide-react";
import OrderSummaryModal from "@/components/OrderSummaryModal";
import { normalizeLookupKey } from "@/lib/catalog";
import { extractRoomPaymentChoices } from "@/lib/payment-method";
import type {
  CustomFieldDef,
  ItemSuggestion,
  OrderItemRecord,
  RoomPublic,
} from "@/lib/types";

const NICKNAME_STORAGE_KEY = "lunch_order_nickname";

const SHEETS_ERROR_PATTERN =
  /Google Sheets|GOOGLE_SHEET_ID|GOOGLE_SERVICE_ACCOUNT_EMAIL|GOOGLE_PRIVATE_KEY|環境變數|Requested entity was not found|permission/i;

const URL_TOKEN_PATTERN =
  /https?:\/\/[^\s<>"'，。、；！？（）「」【】『』]+/gi;

const TRAILING_PUNCTUATION_CHARS = new Set([
  ".",
  ",",
  ";",
  "!",
  "?",
  ":",
  '"',
  "'",
  ">",
  "]",
  "}",
  ")",
]);

interface RoomAccess {
  hasRoomAccess: boolean;
  isHost: boolean;
}

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: "amber" | "rose";
  onConfirm: () => Promise<void>;
}

function isSheetsConfigError(message: string): boolean {
  return SHEETS_ERROR_PATTERN.test(message);
}

function countChar(text: string, target: string): number {
  let count = 0;
  for (const ch of text) {
    if (ch === target) count += 1;
  }
  return count;
}

function splitTrailingUrlPunctuation(rawToken: string): {
  url: string;
  trailing: string;
} {
  let url = rawToken;
  let trailing = "";

  while (url.length > 0) {
    const lastChar = url[url.length - 1];
    if (!TRAILING_PUNCTUATION_CHARS.has(lastChar)) {
      break;
    }

    if (lastChar === ")" && countChar(url, "(") >= countChar(url, ")")) {
      break;
    }
    if (lastChar === "]" && countChar(url, "[") >= countChar(url, "]")) {
      break;
    }

    url = url.slice(0, -1);
    trailing = lastChar + trailing;
  }

  return { url, trailing };
}

function isSafeHttpUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function renderLinkifiedText(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let keySeq = 0;

  URL_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null = URL_TOKEN_PATTERN.exec(text);

  while (match !== null) {
    const start = match.index;
    const rawToken = match[0];

    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }

    const { url, trailing } = splitTrailingUrlPunctuation(rawToken);
    if (url && isSafeHttpUrl(url)) {
      nodes.push(
        <a
          key={`url-${keySeq}`}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-amber-700 underline decoration-amber-400 underline-offset-2 break-all hover:text-amber-800"
        >
          {url}
        </a>,
      );
      keySeq += 1;
      if (trailing) {
        nodes.push(trailing);
      }
    } else {
      nodes.push(rawToken);
    }

    lastIndex = start + rawToken.length;
    match = URL_TOKEN_PATTERN.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function buildInitialCustomValues(
  fields: CustomFieldDef[],
  item?: OrderItemRecord | null,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const existing =
      item?.customValues?.[field.label] ?? item?.customValues?.[field.id] ?? "";
    values[field.id] = existing;
  }
  return values;
}

function readStoredNickname(): string {
  try {
    const saved = window.localStorage.getItem(NICKNAME_STORAGE_KEY);
    return saved ? saved.trim() : "";
  } catch {
    return "";
  }
}

function saveStoredNickname(nickname: string): void {
  try {
    window.localStorage.setItem(NICKNAME_STORAGE_KEY, nickname);
  } catch {
    // Ignore unavailable localStorage
  }
}

function ConfirmDialog({
  state,
  error,
  isBusy,
  onCancel,
}: {
  state: ConfirmState | null;
  error: string | null;
  isBusy: boolean;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!state) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isBusy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state, isBusy, onCancel]);

  if (!state) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4 backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onCancel();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-6 shadow-2xl"
      >
        <h2
          id="confirm-dialog-title"
          className="text-lg font-bold text-stone-900"
        >
          {state.title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          {state.description}
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="inline-flex items-center justify-center rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-60"
          >
            取消
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void state.onConfirm()}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition disabled:cursor-not-allowed disabled:opacity-60 ${
              state.tone === "rose"
                ? "bg-rose-600 hover:bg-rose-700"
                : "bg-amber-600 hover:bg-amber-700"
            }`}
          >
            {isBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{state.confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function PaymentCheckboxes({
  item,
  canTogglePaid,
  canToggleConfirmed,
  pendingKeys,
  onTogglePaid,
  onToggleConfirmed,
}: {
  item: OrderItemRecord;
  canTogglePaid: boolean;
  canToggleConfirmed: boolean;
  pendingKeys: Record<string, boolean>;
  onTogglePaid: (item: OrderItemRecord) => void;
  onToggleConfirmed: (item: OrderItemRecord) => void;
}) {
  const isPaidBusy = Boolean(pendingKeys[`${item.itemId}:paid`]);
  const isConfirmedBusy = Boolean(pendingKeys[`${item.itemId}:confirmed`]);

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <label
        title={
          canTogglePaid
            ? "切換付款狀態"
            : "僅點餐本人或團主可勾選已付款"
        }
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium select-none transition ${
          item.paidByJoiner
            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
            : "border-stone-200 bg-white text-stone-700"
        } ${
          canTogglePaid && !isPaidBusy
            ? "cursor-pointer hover:border-emerald-300"
            : "cursor-not-allowed opacity-70"
        }`}
      >
        <input
          type="checkbox"
          checked={item.paidByJoiner}
          disabled={!canTogglePaid || isPaidBusy}
          onChange={() => onTogglePaid(item)}
          aria-label={`${item.nickname} ${item.itemName} 已付款`}
          className="h-3.5 w-3.5 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed"
        />
        <span>
          {isPaidBusy
            ? "更新中..."
            : item.paidByJoiner && item.paidMethod
              ? `已付款（${item.paidMethod}）`
              : "已付款"}
        </span>
      </label>

      <label
        title={
          canToggleConfirmed
            ? "切換團主確認收款狀態"
            : "僅已驗證團主可勾選確認收款"
        }
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium select-none transition ${
          item.confirmedByHost
            ? "border-amber-300 bg-amber-50 text-amber-900"
            : "border-stone-200 bg-white text-stone-700"
        } ${
          canToggleConfirmed && !isConfirmedBusy
            ? "cursor-pointer hover:border-amber-400"
            : "cursor-not-allowed opacity-70"
        }`}
      >
        <input
          type="checkbox"
          checked={item.confirmedByHost}
          disabled={!canToggleConfirmed || isConfirmedBusy}
          onChange={() => onToggleConfirmed(item)}
          aria-label={`${item.nickname} ${item.itemName} 已確認收款`}
          className="h-3.5 w-3.5 rounded border-stone-300 text-amber-600 focus:ring-amber-500 disabled:cursor-not-allowed"
        />
        <span>{isConfirmedBusy ? "更新中..." : "已確認收款"}</span>
      </label>
    </div>
  );
}

function ItemActionButtons({
  item,
  onEdit,
  onDelete,
}: {
  item: OrderItemRecord;
  onEdit: (item: OrderItemRecord) => void;
  onDelete: (item: OrderItemRecord) => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => onEdit(item)}
        aria-label={`編輯 ${item.nickname} 的 ${item.itemName}`}
        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 transition hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800"
      >
        <Pencil className="h-3.5 w-3.5" />
        <span>編輯</span>
      </button>
      <button
        type="button"
        onClick={() => onDelete(item)}
        aria-label={`刪除 ${item.nickname} 的 ${item.itemName}`}
        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>刪除</span>
      </button>
    </div>
  );
}

export default function RoomClient({ roomId }: { roomId: string }) {
  const router = useRouter();

  const [room, setRoom] = useState<RoomPublic | null>(null);
  const [access, setAccess] = useState<RoomAccess>({
    hasRoomAccess: false,
    isHost: false,
  });
  const [items, setItems] = useState<OrderItemRecord[]>([]);
  const [suggestions, setSuggestions] = useState<ItemSuggestion[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Nickname state
  const [nickname, setNickname] = useState("");
  const [nicknameLoaded, setNicknameLoaded] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [isNicknameModalOpen, setIsNicknameModalOpen] = useState(false);

  // Room password & host gate state
  const [roomPasswordInput, setRoomPasswordInput] = useState("");
  const [showRoomPassword, setShowRoomPassword] = useState(false);
  const [isVerifyingRoom, setIsVerifyingRoom] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  const [showGateHostForm, setShowGateHostForm] = useState(false);

  // Host verification modal state
  const [isHostVerifyModalOpen, setIsHostVerifyModalOpen] = useState(false);
  const [hostCodeInput, setHostCodeInput] = useState("");
  const [showHostCode, setShowHostCode] = useState(false);
  const [isVerifyingHost, setIsVerifyingHost] = useState(false);
  const [hostVerifyError, setHostVerifyError] = useState<string | null>(null);

  // Order entry / edit form state
  const [editingItem, setEditingItem] = useState<OrderItemRecord | null>(null);
  const [targetNickname, setTargetNickname] = useState("");
  const [itemName, setItemName] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [itemFormError, setItemFormError] = useState<string | null>(null);
  const [isSubmittingItem, setIsSubmittingItem] = useState(false);

  // List filter, payments, modals
  const [filterMode, setFilterMode] = useState<"all" | "mine">("all");
  const [pendingPaymentKeys, setPendingPaymentKeys] = useState<
    Record<string, boolean>
  >({});
  const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);
  const [paymentPickerItem, setPaymentPickerItem] =
    useState<OrderItemRecord | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);

  const requestSeqRef = useRef(0);
  const orderFormRef = useRef<HTMLFormElement | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showTransientBanner = useCallback(
    (type: "success" | "error", message: string) => {
      setActionBanner({ type, message });
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
      }
      if (type === "success") {
        bannerTimerRef.current = setTimeout(() => {
          setActionBanner(null);
        }, 3500);
      }
    },
    [],
  );

  useEffect(() => {
    const saved = readStoredNickname();
    if (saved) {
      setNickname(saved);
      setTargetNickname((prev) => (prev ? prev : saved));
    }
    setNicknameLoaded(true);

    return () => {
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  const loadRoom = useCallback(
    async (mode: "initial" | "refresh", signal?: AbortSignal) => {
      const requestSeq = ++requestSeqRef.current;

      if (mode === "initial") {
        setIsLoading(true);
      } else {
        setIsRefreshing(true);
      }

      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}`,
          {
            method: "GET",
            cache: "no-store",
            signal,
          },
        );

        let payload: {
          room?: RoomPublic;
          access?: RoomAccess;
          items?: OrderItemRecord[];
          suggestions?: ItemSuggestion[];
          error?: string;
        } | null = null;
        try {
          payload = (await response.json()) as {
            room?: RoomPublic;
            access?: RoomAccess;
            items?: OrderItemRecord[];
            suggestions?: ItemSuggestion[];
            error?: string;
          };
        } catch {
          payload = null;
        }

        if (signal?.aborted || requestSeq !== requestSeqRef.current) {
          return;
        }

        if (response.status === 404) {
          setNotFoundError(
            typeof payload?.error === "string" && payload.error.trim()
              ? payload.error.trim()
              : "找不到此開團房間，可能已被團主封存刪除。",
          );
          setRoom(null);
          setLoadError(null);
          return;
        }

        if (!response.ok || !payload?.room || !payload?.access) {
          setLoadError(
            typeof payload?.error === "string" && payload.error.trim()
              ? payload.error.trim()
              : "無法讀取開團資料，請稍後再試。",
          );
          return;
        }

        setNotFoundError(null);
        setLoadError(null);
        setRoom(payload.room);
        setAccess(payload.access);
        setItems(Array.isArray(payload.items) ? payload.items : []);
        setSuggestions(
          Array.isArray(payload.suggestions) ? payload.suggestions : [],
        );
      } catch (err) {
        if (
          signal?.aborted ||
          requestSeq !== requestSeqRef.current ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        setLoadError(
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : "無法連線至伺服器，請確認網路狀態後再試。",
        );
      } finally {
        if (!signal?.aborted && requestSeq === requestSeqRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [roomId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadRoom("initial", controller.signal);
    return () => controller.abort();
  }, [loadRoom]);

  useEffect(() => {
    if (!room) return;
    if (!editingItem) {
      setCustomValues((prev) => {
        const next: Record<string, string> = {};
        for (const field of room.customFields) {
          next[field.id] = prev[field.id] ?? "";
        }
        return next;
      });
    }
  }, [room, editingItem]);

  useEffect(() => {
    if (!isHostVerifyModalOpen && !isNicknameModalOpen && !paymentPickerItem) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isHostVerifyModalOpen && !isVerifyingHost) {
          setIsHostVerifyModalOpen(false);
        }
        if (isNicknameModalOpen) {
          setIsNicknameModalOpen(false);
        }
        if (paymentPickerItem) {
          setPaymentPickerItem(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isHostVerifyModalOpen,
    isNicknameModalOpen,
    isVerifyingHost,
    paymentPickerItem,
  ]);

  const roomPaymentChoices = useMemo(
    () => (room ? extractRoomPaymentChoices(room.paymentMethod) : []),
    [room],
  );

  const currentSuggestions = useMemo(
    () => suggestions.filter((entry) => entry.source === "current"),
    [suggestions],
  );
  const historySuggestions = useMemo(
    () => suggestions.filter((entry) => entry.source === "history"),
    [suggestions],
  );

  const matchedSuggestionValue = useMemo(() => {
    const trimmedName = itemName.trim().toLowerCase();
    const trimmedPrice = unitPrice.trim();
    if (!trimmedName || !trimmedPrice) return "";

    const parsedPrice = Number(trimmedPrice);
    if (!Number.isFinite(parsedPrice)) return "";

    const index = suggestions.findIndex(
      (entry) =>
        entry.itemName.trim().toLowerCase() === trimmedName &&
        entry.unitPrice === parsedPrice,
    );
    return index >= 0 ? String(index) : "";
  }, [itemName, unitPrice, suggestions]);

  const normalizedNickname = nickname.trim();

  const myItems = useMemo(
    () =>
      normalizedNickname
        ? items.filter((item) => item.nickname.trim() === normalizedNickname)
        : [],
    [items, normalizedNickname],
  );

  const filteredItems = useMemo(
    () => (filterMode === "mine" ? myItems : items),
    [filterMode, items, myItems],
  );

  const stats = useMemo(() => {
    let totalQty = 0;
    let totalAmt = 0;
    let paidCount = 0;
    let confirmedCount = 0;
    const participants = new Set<string>();

    for (const item of items) {
      totalQty += item.quantity;
      totalAmt += item.unitPrice * item.quantity;
      if (item.paidByJoiner) paidCount += 1;
      if (item.confirmedByHost) confirmedCount += 1;
      if (item.nickname.trim()) participants.add(item.nickname.trim());
    }

    let filteredQty = 0;
    let filteredAmt = 0;
    for (const item of filteredItems) {
      filteredQty += item.quantity;
      filteredAmt += item.unitPrice * item.quantity;
    }

    return {
      totalQty,
      totalAmt,
      paidCount,
      confirmedCount,
      participantCount: participants.size,
      filteredQty,
      filteredAmt,
    };
  }, [items, filteredItems]);

  const applyNickname = (nextValue: string) => {
    const trimmed = nextValue.trim();
    if (!trimmed) {
      setNicknameError("請輸入您的暱稱");
      return false;
    }

    setNickname(trimmed);
    saveStoredNickname(trimmed);
    if (!editingItem) {
      setTargetNickname(trimmed);
    }
    setNicknameError(null);
    setNicknameDraft("");
    setIsNicknameModalOpen(false);
    return true;
  };

  const resetOrderForm = (nextTargetNickname?: string) => {
    setEditingItem(null);
    setItemName("");
    setUnitPrice("");
    setQuantity("1");
    setTargetNickname(nextTargetNickname ?? normalizedNickname);
    setCustomValues(buildInitialCustomValues(room?.customFields ?? [], null));
    setItemFormError(null);
  };

  const handleVerifyRoom = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isVerifyingRoom) return;

    if (!roomPasswordInput.trim()) {
      setGateError("請輸入房間密碼");
      return;
    }

    setGateError(null);
    setIsVerifyingRoom(true);

    try {
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(roomId)}/verify-room`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: roomPasswordInput }),
        },
      );

      let payload: { ok?: boolean; error?: string } | null = null;
      try {
        payload = (await response.json()) as { ok?: boolean; error?: string };
      } catch {
        payload = null;
      }

      if (!response.ok) {
        setGateError(
          typeof payload?.error === "string" && payload.error.trim()
            ? payload.error.trim()
            : "房間密碼驗證失敗",
        );
        return;
      }

      setRoomPasswordInput("");
      await loadRoom("refresh");
    } catch (err) {
      setGateError(
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : "連線失敗，無法驗證房間密碼。",
      );
    } finally {
      setIsVerifyingRoom(false);
    }
  };

  const handleVerifyHostSubmit = async (
    event: FormEvent<HTMLFormElement>,
    source: "gate" | "modal",
  ) => {
    event.preventDefault();
    if (isVerifyingHost) return;

    const trimmedCode = hostCodeInput.trim();
    if (!trimmedCode) {
      const msg = "請輸入團主管理密碼";
      if (source === "gate") setGateError(msg);
      else setHostVerifyError(msg);
      return;
    }

    if (source === "gate") setGateError(null);
    else setHostVerifyError(null);
    setIsVerifyingHost(true);

    try {
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(roomId)}/verify-host`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hostCode: trimmedCode }),
        },
      );

      let payload: { ok?: boolean; error?: string } | null = null;
      try {
        payload = (await response.json()) as { ok?: boolean; error?: string };
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const msg =
          typeof payload?.error === "string" && payload.error.trim()
            ? payload.error.trim()
            : "團主管理密碼錯誤";
        if (source === "gate") setGateError(msg);
        else setHostVerifyError(msg);
        return;
      }

      setHostCodeInput("");
      setShowGateHostForm(false);
      setIsHostVerifyModalOpen(false);
      await loadRoom("refresh");
      showTransientBanner("success", "已成功驗證團主身分！");
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : "連線失敗，無法驗證團主身分。";
      if (source === "gate") setGateError(msg);
      else setHostVerifyError(msg);
    } finally {
      setIsVerifyingHost(false);
    }
  };

  const handleSuggestionChange = (selectedIndexStr: string) => {
    if (!selectedIndexStr) return;
    const index = Number(selectedIndexStr);
    const chosen = suggestions[index];
    if (!chosen) return;

    setItemName(chosen.itemName);
    setUnitPrice(String(chosen.unitPrice));
    setItemFormError(null);
  };

  const handleStartEdit = (item: OrderItemRecord) => {
    if (!room) return;
    setEditingItem(item);
    setTargetNickname(item.nickname);
    setItemName(item.itemName);
    setUnitPrice(String(item.unitPrice));
    setQuantity(String(item.quantity));
    setCustomValues(buildInitialCustomValues(room.customFields, item));
    setItemFormError(null);

    requestAnimationFrame(() => {
      orderFormRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });
  };

  const handleSubmitOrderItem = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!room || isSubmittingItem) return;

    const effectiveNickname = access.isHost
      ? targetNickname.trim()
      : normalizedNickname;
    if (!effectiveNickname) {
      setItemFormError("請填寫訂餐暱稱");
      return;
    }

    const trimmedItemName = itemName.trim();
    if (!trimmedItemName) {
      setItemFormError("請填寫餐點名稱");
      return;
    }

    const parsedPrice = Number(unitPrice.trim());
    if (
      unitPrice.trim() === "" ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice < 0
    ) {
      setItemFormError("單價須為大於或等於 0 的數字");
      return;
    }

    const parsedQty = Number(quantity.trim());
    if (
      quantity.trim() === "" ||
      !Number.isInteger(parsedQty) ||
      parsedQty < 1
    ) {
      setItemFormError("數量須為大於或等於 1 的整數");
      return;
    }

    const customPayload: Record<string, string> = {};
    for (const field of room.customFields) {
      const val = (customValues[field.id] ?? "").trim();
      if (field.required && !val) {
        setItemFormError(`請填寫「${field.label}」`);
        return;
      }
      customPayload[field.id] = val;
    }

    setItemFormError(null);
    setIsSubmittingItem(true);

    try {
      const isEdit = editingItem !== null;
      const url = isEdit
        ? `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(editingItem.itemId)}`
        : `/api/rooms/${encodeURIComponent(roomId)}/items`;
      const method = isEdit ? "PATCH" : "POST";

      const body = isEdit
        ? {
            actorNickname: normalizedNickname,
            nickname: effectiveNickname,
            itemName: trimmedItemName,
            unitPrice: parsedPrice,
            quantity: parsedQty,
            customValues: customPayload,
          }
        : {
            nickname: effectiveNickname,
            itemName: trimmedItemName,
            unitPrice: parsedPrice,
            quantity: parsedQty,
            customValues: customPayload,
          };

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      let payload: { item?: OrderItemRecord; error?: string } | null = null;
      try {
        payload = (await response.json()) as {
          item?: OrderItemRecord;
          error?: string;
        };
      } catch {
        payload = null;
      }

      if (!response.ok || !payload?.item) {
        setItemFormError(
          typeof payload?.error === "string" && payload.error.trim()
            ? payload.error.trim()
            : isEdit
              ? "修改餐點失敗，請稍後再試。"
              : "新增餐點失敗，請稍後再試。",
        );
        return;
      }

      const savedItem = payload.item;
      setItems((prev) =>
        isEdit
          ? prev.map((existing) =>
              existing.itemId === savedItem.itemId ? savedItem : existing,
            )
          : [...prev, savedItem],
      );
      setSuggestions((prev) => {
        const key = `${normalizeLookupKey(savedItem.itemName)}\0${savedItem.unitPrice}`;
        const existingIndex = prev.findIndex(
          (entry) =>
            `${normalizeLookupKey(entry.itemName)}\0${entry.unitPrice}` === key,
        );
        if (existingIndex === -1) {
          return [
            {
              itemName: savedItem.itemName,
              unitPrice: savedItem.unitPrice,
              source: "current",
            },
            ...prev,
          ];
        }
        if (prev[existingIndex].source === "current") {
          return prev;
        }
        return prev.map((entry, idx) =>
          idx === existingIndex ? { ...entry, source: "current" } : entry,
        );
      });

      resetOrderForm(normalizedNickname);
      showTransientBanner(
        "success",
        isEdit
          ? `已更新「${savedItem.itemName}」`
          : `已新增「${savedItem.itemName}」`,
      );
    } catch (err) {
      setItemFormError(
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : "連線失敗，無法儲存餐點。",
      );
    } finally {
      setIsSubmittingItem(false);
    }
  };

  const handleRequestDeleteItem = (item: OrderItemRecord) => {
    setConfirmError(null);
    setConfirmState({
      title: "刪除這筆餐點？",
      description: `確定要刪除「${item.nickname}」點的「${item.itemName}（×${item.quantity}）」嗎？刪除後無法復原。`,
      confirmLabel: "確認刪除",
      tone: "rose",
      onConfirm: async () => {
        setConfirmError(null);
        setIsConfirmBusy(true);
        try {
          const query = normalizedNickname
            ? `?actorNickname=${encodeURIComponent(normalizedNickname)}`
            : "";
          const response = await fetch(
            `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(item.itemId)}${query}`,
            { method: "DELETE" },
          );

          let payload: { ok?: boolean; error?: string } | null = null;
          try {
            payload = (await response.json()) as {
              ok?: boolean;
              error?: string;
            };
          } catch {
            payload = null;
          }

          if (!response.ok) {
            setConfirmError(
              typeof payload?.error === "string" && payload.error.trim()
                ? payload.error.trim()
                : "刪除餐點失敗，請稍後再試。",
            );
            return;
          }

          if (editingItem?.itemId === item.itemId) {
            resetOrderForm();
          }
          setItems((prev) =>
            prev.filter((existing) => existing.itemId !== item.itemId),
          );
          setConfirmState(null);
          setConfirmError(null);
          showTransientBanner("success", `已刪除「${item.itemName}」`);
        } catch (err) {
          setConfirmError(
            err instanceof Error && err.message.trim()
              ? err.message.trim()
              : "連線失敗，無法刪除餐點。",
          );
        } finally {
          setIsConfirmBusy(false);
        }
      },
    });
  };

  const handleTogglePayment = async (
    item: OrderItemRecord,
    field: "paidByJoiner" | "confirmedByHost",
    paidMethodOverride?: string,
  ) => {
    const keySuffix = field === "paidByJoiner" ? "paid" : "confirmed";
    const pendingKey = `${item.itemId}:${keySuffix}`;
    if (pendingPaymentKeys[pendingKey]) return;

    if (
      field === "paidByJoiner" &&
      !item.paidByJoiner &&
      paidMethodOverride === undefined &&
      roomPaymentChoices.length > 1
    ) {
      setPaymentPickerItem(item);
      return;
    }

    const previousValue = item[field];
    const previousPaidMethod = item.paidMethod;
    const nextValue = !previousValue;
    const resolvedPaidMethod =
      field === "paidByJoiner"
        ? nextValue
          ? (paidMethodOverride ??
            (roomPaymentChoices.length === 1 ? roomPaymentChoices[0] : ""))
          : ""
        : previousPaidMethod;

    setPendingPaymentKeys((prev) => ({ ...prev, [pendingKey]: true }));
    setItems((prev) =>
      prev.map((existing) =>
        existing.itemId === item.itemId
          ? {
              ...existing,
              [field]: nextValue,
              ...(field === "paidByJoiner"
                ? { paidMethod: resolvedPaidMethod }
                : {}),
            }
          : existing,
      ),
    );

    try {
      const bodyPayload =
        field === "paidByJoiner"
          ? {
              actorNickname: normalizedNickname,
              paidByJoiner: nextValue,
              ...(nextValue && resolvedPaidMethod
                ? { paidMethod: resolvedPaidMethod }
                : { paidMethod: "" }),
            }
          : {
              confirmedByHost: nextValue,
            };

      const response = await fetch(
        `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(item.itemId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyPayload),
        },
      );

      let payload: { item?: OrderItemRecord; error?: string } | null = null;
      try {
        payload = (await response.json()) as {
          item?: OrderItemRecord;
          error?: string;
        };
      } catch {
        payload = null;
      }

      if (!response.ok || !payload?.item) {
        setItems((prev) =>
          prev.map((existing) =>
            existing.itemId === item.itemId
              ? {
                  ...existing,
                  [field]: previousValue,
                  ...(field === "paidByJoiner"
                    ? { paidMethod: previousPaidMethod }
                    : {}),
                }
              : existing,
          ),
        );
        showTransientBanner(
          "error",
          typeof payload?.error === "string" && payload.error.trim()
            ? payload.error.trim()
            : "更新付款狀態失敗，請稍後再試。",
        );
        return;
      }

      const updatedItem = payload.item;
      setItems((prev) =>
        prev.map((existing) =>
          existing.itemId === updatedItem.itemId ? updatedItem : existing,
        ),
      );
    } catch (err) {
      setItems((prev) =>
        prev.map((existing) =>
          existing.itemId === item.itemId
            ? {
                ...existing,
                [field]: previousValue,
                ...(field === "paidByJoiner"
                  ? { paidMethod: previousPaidMethod }
                  : {}),
              }
            : existing,
        ),
      );
      showTransientBanner(
        "error",
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : "連線失敗，無法更新付款狀態。",
      );
    } finally {
      setPendingPaymentKeys((prev) => {
        const next = { ...prev };
        delete next[pendingKey];
        return next;
      });
    }
  };

  const openRoomStatusConfirm = (mode: "close" | "reopen") => {
    if (!room) return;
    const isClose = mode === "close";
    setConfirmError(null);
    setConfirmState({
      title: isClose ? "確定要結團嗎？" : "確定要恢復開團嗎？",
      description: isClose
        ? "結團後，一般跟團者將無法再新增、修改或刪除品項（但仍可勾選已付款）；團主仍可代為修改餐點並開啟訂單統計彙總。"
        : "恢復開團後，一般跟團者將可再次新增、修改或刪除自己的餐點（已點餐點與團主備註都會保留）。",
      confirmLabel: isClose ? "確認結團" : "確認恢復開團",
      tone: "amber",
      onConfirm: async () => {
        setConfirmError(null);
        setIsConfirmBusy(true);
        try {
          const response = await fetch(
            `/api/rooms/${encodeURIComponent(roomId)}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: mode }),
            },
          );

          let payload: { room?: RoomPublic; error?: string } | null = null;
          try {
            payload = (await response.json()) as {
              room?: RoomPublic;
              error?: string;
            };
          } catch {
            payload = null;
          }

          if (!response.ok || !payload?.room) {
            setConfirmError(
              typeof payload?.error === "string" && payload.error.trim()
                ? payload.error.trim()
                : isClose
                  ? "結團失敗，請稍後再試。"
                  : "恢復開團失敗，請稍後再試。",
            );
            return;
          }

          setRoom(payload.room);
          setConfirmState(null);
          setConfirmError(null);
          showTransientBanner(
            "success",
            isClose
              ? "已結團！您現在可點擊「顯示訂單統計」查看彙總明細。"
              : "已恢復開團！團員現在可以繼續點餐或修改品項。",
          );
        } catch (err) {
          setConfirmError(
            err instanceof Error && err.message.trim()
              ? err.message.trim()
              : isClose
                ? "連線失敗，無法結團。"
                : "連線失敗，無法恢復開團。",
          );
        } finally {
          setIsConfirmBusy(false);
        }
      },
    });
  };

  const handleRequestCloseRoom = () => openRoomStatusConfirm("close");
  const handleRequestReopenRoom = () => openRoomStatusConfirm("reopen");

  const handleRequestArchiveRoom = () => {
    if (!room) return;
    setConfirmError(null);
    setConfirmState({
      title: "確定要刪除本開團嗎？",
      description:
        "刪除後此開團將從首頁列表隱藏（封存），但 Google Sheet 中的開團與點餐歷史紀錄仍會完整保留。",
      confirmLabel: "確認刪除本開團",
      tone: "rose",
      onConfirm: async () => {
        setConfirmError(null);
        setIsConfirmBusy(true);
        try {
          const response = await fetch(
            `/api/rooms/${encodeURIComponent(roomId)}`,
            { method: "DELETE" },
          );

          let payload: { room?: RoomPublic; error?: string } | null = null;
          try {
            payload = (await response.json()) as {
              room?: RoomPublic;
              error?: string;
            };
          } catch {
            payload = null;
          }

          if (!response.ok) {
            setConfirmError(
              typeof payload?.error === "string" && payload.error.trim()
                ? payload.error.trim()
                : "刪除開團失敗，請稍後再試。",
            );
            return;
          }

          setConfirmState(null);
          setConfirmError(null);
          router.push("/");
          router.refresh();
        } catch (err) {
          setConfirmError(
            err instanceof Error && err.message.trim()
              ? err.message.trim()
              : "連線失敗，無法刪除本開團。",
          );
        } finally {
          setIsConfirmBusy(false);
        }
      },
    });
  };

  const canShowOrderForm =
    Boolean(room) &&
    access.hasRoomAccess &&
    (Boolean(normalizedNickname) || (access.isHost && Boolean(editingItem))) &&
    (room?.status === "open" || access.isHost);

  return (
    <div className="min-h-screen pb-14">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/90 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2.5 px-4 py-3.5 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>回到開團清單</span>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            {access.hasRoomAccess && (
              <button
                type="button"
                onClick={() => {
                  setNicknameDraft(nickname);
                  setNicknameError(null);
                  setIsNicknameModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 transition hover:border-amber-300 hover:bg-amber-50/70 sm:text-sm"
              >
                <User className="h-3.5 w-3.5 text-amber-600" />
                <span>
                  {normalizedNickname
                    ? `暱稱：${normalizedNickname}`
                    : "尚未設定暱稱"}
                </span>
                <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[11px] font-semibold text-stone-600">
                  {normalizedNickname ? "切換" : "設定"}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void loadRoom("refresh")}
              disabled={isLoading || isRefreshing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin text-amber-600" : ""}`}
              />
              <span>{isRefreshing ? "更新中..." : "重新整理"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Initial Loading Skeleton */}
        {isLoading && (
          <div
            aria-label="載入開團房間中"
            className="animate-pulse space-y-5"
          >
            <div className="rounded-3xl border border-stone-200 bg-white p-6">
              <div className="h-5 w-20 rounded-full bg-stone-200" />
              <div className="mt-4 h-7 w-1/2 rounded bg-stone-200" />
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="h-4 rounded bg-stone-100" />
                <div className="h-4 rounded bg-stone-100" />
                <div className="h-4 rounded bg-stone-100" />
              </div>
            </div>
            <div className="h-44 rounded-3xl border border-stone-200 bg-white p-6" />
          </div>
        )}

        {/* 404 Not Found / Archived */}
        {!isLoading && notFoundError && (
          <div className="mx-auto max-w-lg rounded-3xl border border-stone-200 bg-white px-6 py-12 text-center shadow-xs">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
              <UtensilsCrossed className="h-7 w-7" />
            </div>
            <h1 className="mt-4 text-xl font-bold text-stone-900">
              找不到此開團房間
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-stone-600">
              {notFoundError}
            </p>
            <div className="mt-6">
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>回到開團清單</span>
              </Link>
            </div>
          </div>
        )}

        {/* Load Error */}
        {!isLoading && loadError && !notFoundError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50/90 p-5 text-rose-950 shadow-xs"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <h1 className="text-base font-semibold text-rose-900">
                    無法讀取房間資料
                  </h1>
                  <button
                    type="button"
                    onClick={() => void loadRoom("refresh")}
                    disabled={isRefreshing}
                    className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-100 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                    />
                    <span>再試一次</span>
                  </button>
                </div>
                <p className="text-sm leading-relaxed text-rose-800 break-words">
                  {loadError}
                </p>
                {isSheetsConfigError(loadError) && (
                  <p className="text-xs text-amber-900">
                    請確認 Google Sheets 環境變數設定與 Service Account 共用權限是否正確。
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Password Gate */}
        {!isLoading && !notFoundError && !loadError && room && room.hasPassword && !access.hasRoomAccess && (
          <div className="mx-auto max-w-lg space-y-5">
            <div className="rounded-3xl border border-stone-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                    room.status === "open"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-stone-200 bg-stone-100 text-stone-600"
                  }`}
                >
                  {room.status === "open" ? "開團中" : "已結團"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                  <Lock className="h-3 w-3" />
                  <span>需要密碼</span>
                </span>
              </div>

              <h1 className="mt-3 text-2xl font-bold text-stone-900 break-words">
                {room.restaurantName}
              </h1>
              <p className="mt-1 text-sm text-stone-500">
                訂餐日期：{room.orderDate} · 團主：{room.hostNickname}
              </p>

              {gateError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{gateError}</span>
                </div>
              )}

              {!showGateHostForm ? (
                <form
                  onSubmit={(event) => void handleVerifyRoom(event)}
                  noValidate
                  className="mt-5 space-y-4"
                >
                  <div>
                    <label
                      htmlFor="gate-room-password"
                      className="block text-sm font-medium text-stone-800"
                    >
                      請輸入房間密碼
                    </label>
                    <div className="relative mt-1.5">
                      <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                      <input
                        id="gate-room-password"
                        type={showRoomPassword ? "text" : "password"}
                        value={roomPasswordInput}
                        onChange={(event) => {
                          setRoomPasswordInput(event.target.value);
                          setGateError(null);
                        }}
                        placeholder="輸入團主提供的房間密碼"
                        autoFocus
                        className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pr-10 pl-10 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRoomPassword((prev) => !prev)}
                        aria-label={
                          showRoomPassword ? "隱藏房間密碼" : "顯示房間密碼"
                        }
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                      >
                        {showRoomPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isVerifyingRoom}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isVerifyingRoom && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    <span>進入房間</span>
                  </button>
                </form>
              ) : (
                <form
                  onSubmit={(event) =>
                    void handleVerifyHostSubmit(event, "gate")
                  }
                  noValidate
                  className="mt-5 space-y-4"
                >
                  <div>
                    <label
                      htmlFor="gate-host-code"
                      className="block text-sm font-medium text-stone-800"
                    >
                      輸入團主管理密碼（忘記房間密碼時使用）
                    </label>
                    <div className="relative mt-1.5">
                      <KeyRound className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                      <input
                        id="gate-host-code"
                        type={showHostCode ? "text" : "password"}
                        value={hostCodeInput}
                        onChange={(event) => {
                          setHostCodeInput(event.target.value.toUpperCase());
                          setGateError(null);
                        }}
                        placeholder="輸入 6 碼團主管理密碼"
                        autoFocus
                        className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pr-10 pl-10 font-mono text-sm uppercase text-stone-900 placeholder:font-sans placeholder:normal-case placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowHostCode((prev) => !prev)}
                        aria-label={
                          showHostCode ? "隱藏管理密碼" : "顯示管理密碼"
                        }
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                      >
                        {showHostCode ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isVerifyingHost}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-stone-800 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isVerifyingHost && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    <span>驗證團主身分並進入</span>
                  </button>
                </form>
              )}

              <div className="mt-4 border-t border-stone-100 pt-3.5 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setShowGateHostForm((prev) => !prev);
                    setGateError(null);
                    setHostCodeInput("");
                  }}
                  className="text-xs font-medium text-stone-500 underline underline-offset-2 transition hover:text-amber-700"
                >
                  {showGateHostForm
                    ? "改回輸入房間密碼"
                    : "我是團主，忘記房間密碼？改用團主管理密碼驗證"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Accessible Room View */}
        {!isLoading && !notFoundError && !loadError && room && access.hasRoomAccess && (
          <div className="space-y-6">
            {actionBanner && (
              <div
                role={actionBanner.type === "error" ? "alert" : "status"}
                className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm shadow-xs ${
                  actionBanner.type === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-900"
                }`}
              >
                <div className="flex items-start gap-2">
                  {actionBanner.type === "success" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  )}
                  <span>{actionBanner.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActionBanner(null)}
                  aria-label="關閉提示訊息"
                  className="rounded-lg p-0.5 opacity-70 hover:opacity-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Room Info Banner */}
            <section className="rounded-3xl border border-stone-200/90 bg-white p-5 shadow-xs sm:p-7">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {room.status === "open" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        開團中
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-100 px-2.5 py-0.5 text-xs font-semibold text-stone-700">
                        已結團
                      </span>
                    )}

                    {room.hasPassword && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                        <Lock className="h-3 w-3" />
                        <span>房間密碼保護</span>
                      </span>
                    )}

                    {access.isHost && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>已驗證團主</span>
                      </span>
                    )}
                  </div>

                  <h1 className="mt-3 text-2xl font-bold tracking-tight text-stone-900 break-words sm:text-3xl">
                    {room.restaurantName}
                  </h1>

                  <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-stone-600">
                    <div className="flex items-center gap-1.5">
                      <Calendar className="h-4 w-4 text-stone-400" />
                      <dt className="sr-only">訂餐日期</dt>
                      <dd>日期：{room.orderDate}</dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <User className="h-4 w-4 text-stone-400" />
                      <dt className="sr-only">團主暱稱</dt>
                      <dd>團主：{room.hostNickname}</dd>
                    </div>
                    <div className="flex items-start gap-1.5">
                      <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" />
                      <dt className="sr-only">收款方式</dt>
                      <dd className="break-words">
                        收款方式：{room.paymentMethod}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Live totals pill */}
                <div className="flex shrink-0 flex-row gap-3 rounded-2xl border border-stone-200 bg-stone-50/80 px-4 py-3 sm:flex-col sm:items-end sm:gap-1">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-stone-600">
                    <ShoppingBag className="h-3.5 w-3.5 text-amber-600" />
                    <span>共 {stats.totalQty} 份</span>
                    <span className="text-stone-300">·</span>
                    <Users className="h-3.5 w-3.5 text-stone-500" />
                    <span>{stats.participantCount} 人</span>
                  </div>
                  <div className="text-lg font-bold text-amber-800">
                    總計 ${stats.totalAmt}
                  </div>
                </div>
              </div>

              {room.menuNote.trim() && (
                <div className="mt-4 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 text-sm leading-relaxed text-stone-700">
                  <div className="mb-1 text-xs font-semibold text-stone-500">
                    菜單備註／連結
                  </div>
                  <div className="whitespace-pre-wrap break-words">
                    {renderLinkifiedText(room.menuNote)}
                  </div>
                </div>
              )}

              {room.hostNotes.trim() && (
                <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm leading-relaxed text-amber-950">
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <MessageSquareText className="h-3.5 w-3.5 text-amber-700" />
                    <span>團主備註</span>
                  </div>
                  <div className="whitespace-pre-wrap break-words">
                    {renderLinkifiedText(room.hostNotes)}
                  </div>
                </div>
              )}

              {/* Host Controls Bar */}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4">
                {!access.isHost ? (
                  <>
                    <span className="text-xs text-stone-500">
                      你是團主嗎？驗證後可結團、檢視統計彙總、確認收款或管理餐點。
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setHostCodeInput("");
                        setHostVerifyError(null);
                        setIsHostVerifyModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:border-amber-400 hover:bg-amber-50 hover:text-amber-900"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-amber-600" />
                      <span>團主管理驗證</span>
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2 text-xs font-medium text-emerald-800">
                      <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      <span>已驗證團主管理權限</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {room.status === "open" ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setIsSummaryModalOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-50 sm:text-sm"
                          >
                            <ClipboardList className="h-4 w-4 text-amber-600" />
                            <span>預覽訂單統計</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleRequestCloseRoom}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-700 sm:text-sm"
                          >
                            <Lock className="h-4 w-4" />
                            <span>結團</span>
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setIsSummaryModalOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700"
                          >
                            <ClipboardList className="h-4 w-4" />
                            <span>顯示訂單統計</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleRequestReopenRoom}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50 sm:text-sm"
                          >
                            <Unlock className="h-4 w-4" />
                            <span>恢復開團</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleRequestArchiveRoom}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 sm:text-sm"
                          >
                            <Trash2 className="h-4 w-4" />
                            <span>刪除本開團</span>
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* Closed Banner for Non-Hosts */}
            {room.status === "closed" && !access.isHost && (
              <div
                role="status"
                className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-sm text-amber-950 shadow-xs"
              >
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold text-amber-900">
                    本團已結團，無法再新增或修改品項，但仍可勾選已付款
                  </p>
                  <p className="mt-0.5 text-xs text-amber-800">
                    如需異動餐點內容，請聯繫團主「{room.hostNickname}」協助修改。
                  </p>
                </div>
              </div>
            )}

            {/* Nickname Setup Gate (when nickname is not set yet) */}
            {nicknameLoaded && !normalizedNickname && (
              <section className="rounded-3xl border border-amber-300 bg-amber-50/60 p-5 shadow-xs sm:p-6">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white">
                    <User className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-base font-bold text-stone-900 sm:text-lg">
                      請先輸入您的暱稱
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-stone-600 sm:text-sm">
                      暱稱會儲存在此瀏覽器中，用來標記您點的餐點與勾選「已付款」，之後也可隨時從右上角切換。
                    </p>

                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        applyNickname(nicknameDraft);
                      }}
                      noValidate
                      className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center"
                    >
                      <input
                        type="text"
                        value={nicknameDraft}
                        onChange={(event) => {
                          setNicknameDraft(event.target.value);
                          setNicknameError(null);
                        }}
                        placeholder="請輸入您的暱稱（例如：王小明 / Alice）"
                        className="flex-1 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center justify-center rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700"
                      >
                        確認暱稱並繼續
                      </button>
                    </form>

                    {access.isHost && room.hostNickname && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          onClick={() => applyNickname(room.hostNickname)}
                          className="text-xs font-medium text-amber-800 underline underline-offset-2 hover:text-amber-900"
                        >
                          直接使用團主暱稱「{room.hostNickname}」
                        </button>
                      </div>
                    )}

                    {nicknameError && (
                      <p className="mt-2 text-xs font-medium text-rose-700">
                        {nicknameError}
                      </p>
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* Order Entry / Edit Form */}
            {canShowOrderForm && (
              <form
                ref={orderFormRef}
                onSubmit={(event) => void handleSubmitOrderItem(event)}
                noValidate
                className={`rounded-3xl border bg-white p-5 shadow-xs sm:p-6 ${
                  editingItem
                    ? "border-amber-400 ring-2 ring-amber-500/15"
                    : "border-stone-200"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
                  <div className="flex items-center gap-2">
                    {editingItem ? (
                      <Edit3 className="h-4 w-4 text-amber-600" />
                    ) : (
                      <Plus className="h-4 w-4 text-amber-600" />
                    )}
                    <h2 className="text-base font-bold text-stone-900 sm:text-lg">
                      {editingItem
                        ? `編輯餐點：${editingItem.nickname} — ${editingItem.itemName}`
                        : "我要點餐"}
                    </h2>
                  </div>

                  {editingItem ? (
                    <button
                      type="button"
                      onClick={() => resetOrderForm()}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-600 hover:bg-stone-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>取消編輯</span>
                    </button>
                  ) : (
                    <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-600">
                      以「{normalizedNickname}」身分點餐
                    </span>
                  )}
                </div>

                {room.status === "closed" && access.isHost && !editingItem && (
                  <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                    目前為已結團狀態，您以團主身分仍可代同事補加或調整餐點。
                  </p>
                )}

                {itemFormError && (
                  <div
                    role="alert"
                    className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <span>{itemFormError}</span>
                  </div>
                )}

                <div className="mt-4 space-y-4">
                  {/* Grouped Item Suggestions Selector */}
                  <div>
                    <label
                      htmlFor="item-suggestion-select"
                      className="block text-sm font-medium text-stone-800"
                    >
                      快速帶入品項（本團已點 ＋ 歷史同店家品項）
                    </label>
                    <select
                      id="item-suggestion-select"
                      value={matchedSuggestionValue}
                      onChange={(event) =>
                        handleSuggestionChange(event.target.value)
                      }
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                    >
                      <option value="">
                        {suggestions.length > 0
                          ? "-- 選擇既有品項自動帶入名稱與價格，或於下方自行輸入 --"
                          : "-- 尚無本團或歷史同店家品項，請於下方自行輸入 --"}
                      </option>

                      {currentSuggestions.length > 0 && (
                        <optgroup label="本團已點品項">
                          {suggestions.map((entry, idx) =>
                            entry.source === "current" ? (
                              <option key={`current-${idx}`} value={String(idx)}>
                                {entry.itemName}（${entry.unitPrice}）
                              </option>
                            ) : null,
                          )}
                        </optgroup>
                      )}

                      {historySuggestions.length > 0 && (
                        <optgroup label="歷史同店家品項">
                          {suggestions.map((entry, idx) =>
                            entry.source === "history" ? (
                              <option key={`history-${idx}`} value={String(idx)}>
                                {entry.itemName}（${entry.unitPrice}）
                              </option>
                            ) : null,
                          )}
                        </optgroup>
                      )}
                    </select>
                  </div>

                  {/* Host editable targetNickname */}
                  {access.isHost && (
                    <div>
                      <label
                        htmlFor="order-target-nickname"
                        className="block text-sm font-medium text-stone-800"
                      >
                        訂購人暱稱（團主可代點／修改）{" "}
                        <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="order-target-nickname"
                        type="text"
                        value={targetNickname}
                        onChange={(event) => {
                          setTargetNickname(event.target.value);
                          setItemFormError(null);
                        }}
                        placeholder="輸入訂購人暱稱"
                        className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                      />
                    </div>
                  )}

                  {/* Item Name, Price, Quantity */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                    <div className="sm:col-span-6">
                      <label
                        htmlFor="order-item-name"
                        className="block text-sm font-medium text-stone-800"
                      >
                        品項名稱 <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="order-item-name"
                        type="text"
                        value={itemName}
                        onChange={(event) => {
                          setItemName(event.target.value);
                          setItemFormError(null);
                        }}
                        placeholder="例如：招牌排骨飯、珍珠紅茶拿鐵"
                        className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label
                        htmlFor="order-unit-price"
                        className="block text-sm font-medium text-stone-800"
                      >
                        單價（$） <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="order-unit-price"
                        type="number"
                        min={0}
                        step="any"
                        inputMode="decimal"
                        value={unitPrice}
                        onChange={(event) => {
                          setUnitPrice(event.target.value);
                          setItemFormError(null);
                        }}
                        placeholder="例如：110"
                        className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label
                        htmlFor="order-quantity"
                        className="block text-sm font-medium text-stone-800"
                      >
                        數量 <span className="text-rose-600">*</span>
                      </label>
                      <div className="mt-1.5 flex items-center">
                        <button
                          type="button"
                          onClick={() => {
                            const current = Number(quantity) || 1;
                            setQuantity(String(Math.max(1, current - 1)));
                            setItemFormError(null);
                          }}
                          aria-label="減少數量"
                          className="inline-flex h-[42px] w-10 shrink-0 items-center justify-center rounded-l-xl border border-r-0 border-stone-300 bg-stone-50 text-stone-600 transition hover:bg-stone-100"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <input
                          id="order-quantity"
                          type="number"
                          min={1}
                          step={1}
                          inputMode="numeric"
                          value={quantity}
                          onChange={(event) => {
                            setQuantity(event.target.value);
                            setItemFormError(null);
                          }}
                          className="h-[42px] w-full border border-stone-300 bg-white px-2 text-center text-sm font-medium text-stone-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const current = Number(quantity) || 0;
                            setQuantity(String(Math.max(1, current + 1)));
                            setItemFormError(null);
                          }}
                          aria-label="增加數量"
                          className="inline-flex h-[42px] w-10 shrink-0 items-center justify-center rounded-r-xl border border-l-0 border-stone-300 bg-stone-50 text-stone-600 transition hover:bg-stone-100"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Dynamic Custom Fields */}
                  {room.customFields.length > 0 && (
                    <div className="grid grid-cols-1 gap-4 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 sm:grid-cols-2">
                      {room.customFields.map((field) => {
                        const fieldInputId = `custom-field-${field.id}`;
                        const value = customValues[field.id] ?? "";

                        return (
                          <div key={field.id}>
                            <label
                              htmlFor={fieldInputId}
                              className="block text-xs font-semibold text-stone-700 sm:text-sm"
                            >
                              {field.label}
                              {field.required && (
                                <span className="ml-0.5 text-rose-600">*</span>
                              )}
                            </label>

                            {field.type === "select" ? (
                              <select
                                id={fieldInputId}
                                value={value}
                                onChange={(event) => {
                                  setCustomValues((prev) => ({
                                    ...prev,
                                    [field.id]: event.target.value,
                                  }));
                                  setItemFormError(null);
                                }}
                                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                              >
                                <option value="">
                                  {field.required
                                    ? `請選擇${field.label}`
                                    : "不指定 / 無"}
                                </option>
                                {field.options.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                id={fieldInputId}
                                type="text"
                                value={value}
                                onChange={(event) => {
                                  setCustomValues((prev) => ({
                                    ...prev,
                                    [field.id]: event.target.value,
                                  }));
                                  setItemFormError(null);
                                }}
                                placeholder={`請輸入${field.label}`}
                                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                    {editingItem && (
                      <button
                        type="button"
                        onClick={() => resetOrderForm()}
                        disabled={isSubmittingItem}
                        className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 transition hover:bg-stone-50"
                      >
                        取消編輯
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmittingItem}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isSubmittingItem ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>儲存中...</span>
                        </>
                      ) : editingItem ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>儲存修改</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-4 w-4" />
                          <span>加入點餐清單</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Order Items & Dual Payment Section */}
            <section className="rounded-3xl border border-stone-200 bg-white p-5 shadow-xs sm:p-6">
              <div className="flex flex-col gap-3 border-b border-stone-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-bold text-stone-900">
                    點餐明細與收付款對帳
                  </h2>
                  <p className="mt-0.5 text-xs text-stone-500">
                    已付款 {stats.paidCount} / {items.length} 筆 · 團主已確認收款{" "}
                    {stats.confirmedCount} / {items.length} 筆
                  </p>
                </div>

                {/* Filter Toggle */}
                <div
                  role="tablist"
                  aria-label="點餐明細篩選"
                  className="inline-flex rounded-xl border border-stone-200 bg-stone-100/80 p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filterMode === "all"}
                    onClick={() => setFilterMode("all")}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      filterMode === "all"
                        ? "bg-white text-stone-900 shadow-2xs"
                        : "text-stone-600 hover:text-stone-900"
                    }`}
                  >
                    全部明細（{items.length}）
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filterMode === "mine"}
                    onClick={() => setFilterMode("mine")}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      filterMode === "mine"
                        ? "bg-white text-stone-900 shadow-2xs"
                        : "text-stone-600 hover:text-stone-900"
                    }`}
                  >
                    只看我的（{myItems.length}）
                  </button>
                </div>
              </div>

              {items.length === 0 ? (
                <div className="py-12 text-center text-sm text-stone-500">
                  {room.status === "open"
                    ? "目前還沒有人點餐，快來加入第一筆餐點吧！"
                    : "本團目前沒有任何點餐紀錄。"}
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="py-10 text-center text-sm text-stone-500">
                  <p>
                    {normalizedNickname
                      ? `目前尚無「${normalizedNickname}」的點餐紀錄。`
                      : "請先設定暱稱以篩選自己的餐點。"}
                  </p>
                  <button
                    type="button"
                    onClick={() => setFilterMode("all")}
                    className="mt-3 text-xs font-semibold text-amber-700 underline underline-offset-2 hover:text-amber-800"
                  >
                    查看全部明細
                  </button>
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="mt-4 hidden overflow-x-auto md:block">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="border-b border-stone-200 text-xs font-semibold text-stone-500">
                          <th className="py-2.5 pr-3">暱稱</th>
                          <th className="px-3 py-2.5">品項與自訂欄位</th>
                          <th className="px-3 py-2.5 text-right">單價 × 數量</th>
                          <th className="px-3 py-2.5 text-right">小計</th>
                          <th className="px-3 py-2.5">付款對帳</th>
                          <th className="py-2.5 pl-3 text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {filteredItems.map((item) => {
                          const isOwner =
                            normalizedNickname.length > 0 &&
                            item.nickname.trim() === normalizedNickname;
                          const canModify =
                            access.isHost ||
                            (room.status === "open" && isOwner);
                          const canTogglePaid = access.isHost || isOwner;
                          const canToggleConfirmed = access.isHost;
                          const subtotal = item.unitPrice * item.quantity;

                          return (
                            <tr
                              key={item.itemId}
                              className={
                                item.paidByJoiner && item.confirmedByHost
                                  ? "bg-emerald-50/35"
                                  : undefined
                              }
                            >
                              <td className="py-3.5 pr-3 align-top font-medium text-stone-900">
                                <div className="flex items-center gap-1.5">
                                  <span>{item.nickname}</span>
                                  {isOwner && (
                                    <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                      我
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td className="px-3 py-3.5 align-top">
                                <div className="font-semibold text-stone-900">
                                  {item.itemName}
                                </div>
                                {item.customValuesReadable && (
                                  <div className="mt-0.5 text-xs text-stone-500">
                                    {item.customValuesReadable}
                                  </div>
                                )}
                              </td>

                              <td className="px-3 py-3.5 text-right align-top text-stone-600 tabular-nums">
                                ${item.unitPrice} × {item.quantity}
                              </td>

                              <td className="px-3 py-3.5 text-right align-top font-bold text-stone-900 tabular-nums">
                                ${subtotal}
                              </td>

                              <td className="px-3 py-3.5 align-top">
                                <PaymentCheckboxes
                                  item={item}
                                  canTogglePaid={canTogglePaid}
                                  canToggleConfirmed={canToggleConfirmed}
                                  pendingKeys={pendingPaymentKeys}
                                  onTogglePaid={(target) =>
                                    void handleTogglePayment(
                                      target,
                                      "paidByJoiner",
                                    )
                                  }
                                  onToggleConfirmed={(target) =>
                                    void handleTogglePayment(
                                      target,
                                      "confirmedByHost",
                                    )
                                  }
                                />
                              </td>

                              <td className="py-3.5 pl-3 text-right align-top">
                                {canModify ? (
                                  <div className="inline-flex justify-end">
                                    <ItemActionButtons
                                      item={item}
                                      onEdit={handleStartEdit}
                                      onDelete={handleRequestDeleteItem}
                                    />
                                  </div>
                                ) : (
                                  <span className="text-xs text-stone-400">
                                    —
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards */}
                  <div className="mt-4 space-y-3 md:hidden">
                    {filteredItems.map((item) => {
                      const isOwner =
                        normalizedNickname.length > 0 &&
                        item.nickname.trim() === normalizedNickname;
                      const canModify =
                        access.isHost || (room.status === "open" && isOwner);
                      const canTogglePaid = access.isHost || isOwner;
                      const canToggleConfirmed = access.isHost;
                      const subtotal = item.unitPrice * item.quantity;

                      return (
                        <div
                          key={item.itemId}
                          className={`rounded-2xl border p-4 ${
                            item.paidByJoiner && item.confirmedByHost
                              ? "border-emerald-200 bg-emerald-50/40"
                              : "border-stone-200 bg-stone-50/40"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-stone-600">
                                  {item.nickname}
                                </span>
                                {isOwner && (
                                  <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                    我
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 text-base font-bold text-stone-900 break-words">
                                {item.itemName}
                              </div>
                              {item.customValuesReadable && (
                                <p className="mt-0.5 text-xs text-stone-500 break-words">
                                  {item.customValuesReadable}
                                </p>
                              )}
                            </div>

                            <div className="shrink-0 text-right">
                              <div className="text-base font-bold text-amber-800 tabular-nums">
                                ${subtotal}
                              </div>
                              <div className="text-xs text-stone-500 tabular-nums">
                                ${item.unitPrice} × {item.quantity}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/70 pt-3">
                            <PaymentCheckboxes
                              item={item}
                              canTogglePaid={canTogglePaid}
                              canToggleConfirmed={canToggleConfirmed}
                              pendingKeys={pendingPaymentKeys}
                              onTogglePaid={(target) =>
                                void handleTogglePayment(
                                  target,
                                  "paidByJoiner",
                                )
                              }
                              onToggleConfirmed={(target) =>
                                void handleTogglePayment(
                                  target,
                                  "confirmedByHost",
                                )
                              }
                            />

                            {canModify && (
                              <ItemActionButtons
                                item={item}
                                onEdit={handleStartEdit}
                                onDelete={handleRequestDeleteItem}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Filtered Subtotal Footer */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-stone-50/70 px-4 py-3 text-sm">
                    <span className="font-medium text-stone-600">
                      {filterMode === "mine"
                        ? `我的餐點合計（${stats.filteredQty} 份）`
                        : `本團餐點合計（${stats.filteredQty} 份）`}
                    </span>
                    <span className="text-base font-bold text-amber-800 tabular-nums">
                      ${stats.filteredAmt}
                    </span>
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Host Verification Modal */}
      {isHostVerifyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4 backdrop-blur-xs"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isVerifyingHost) {
              setIsHostVerifyModalOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="host-verify-modal-title"
            className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                  <KeyRound className="h-4 w-4" />
                </div>
                <h2
                  id="host-verify-modal-title"
                  className="text-lg font-bold text-stone-900"
                >
                  團主管理驗證
                </h2>
              </div>
              <button
                type="button"
                disabled={isVerifyingHost}
                onClick={() => setIsHostVerifyModalOpen(false)}
                aria-label="關閉團主驗證視窗"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-stone-600">
              請輸入開團時顯示的「團主管理密碼」，驗證後即可結團、查看訂單統計、代改品項與確認收款。
            </p>

            {hostVerifyError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{hostVerifyError}</span>
              </div>
            )}

            <form
              onSubmit={(event) =>
                void handleVerifyHostSubmit(event, "modal")
              }
              noValidate
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="modal-host-code"
                  className="block text-sm font-medium text-stone-800"
                >
                  團主管理密碼
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="modal-host-code"
                    type={showHostCode ? "text" : "password"}
                    value={hostCodeInput}
                    onChange={(event) => {
                      setHostCodeInput(event.target.value.toUpperCase());
                      setHostVerifyError(null);
                    }}
                    placeholder="輸入管理密碼"
                    autoFocus
                    className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pr-10 pl-3.5 font-mono text-sm uppercase text-stone-900 placeholder:font-sans placeholder:normal-case placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowHostCode((prev) => !prev)}
                    aria-label={
                      showHostCode ? "隱藏管理密碼" : "顯示管理密碼"
                    }
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                  >
                    {showHostCode ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={isVerifyingHost}
                  onClick={() => setIsHostVerifyModalOpen(false)}
                  className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={isVerifyingHost}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isVerifyingHost && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  <span>驗證身分</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Nickname Switcher Modal */}
      {isNicknameModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4 backdrop-blur-xs"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setIsNicknameModalOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="nickname-modal-title"
            className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                  <User className="h-4 w-4" />
                </div>
                <h2
                  id="nickname-modal-title"
                  className="text-lg font-bold text-stone-900"
                >
                  設定／切換暱稱
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsNicknameModalOpen(false)}
                aria-label="關閉暱稱設定視窗"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-stone-600">
              輸入您在公司常用的暱稱，系統會自動記住並用來辨識您的點餐與「已付款」狀態。
            </p>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (applyNickname(nicknameDraft)) {
                  if (editingItem) {
                    resetOrderForm(nicknameDraft.trim());
                  }
                }
              }}
              noValidate
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="modal-nickname-input"
                  className="block text-sm font-medium text-stone-800"
                >
                  我的暱稱
                </label>
                <input
                  id="modal-nickname-input"
                  type="text"
                  value={nicknameDraft}
                  onChange={(event) => {
                    setNicknameDraft(event.target.value);
                    setNicknameError(null);
                  }}
                  placeholder="例如：王小明 / Alice"
                  autoFocus
                  className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                />
                {nicknameError && (
                  <p className="mt-1.5 text-xs font-medium text-rose-700">
                    {nicknameError}
                  </p>
                )}
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setIsNicknameModalOpen(false)}
                  className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700"
                >
                  儲存暱稱
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Payment Method Picker Modal */}
      {paymentPickerItem && room && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="payment-picker-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="payment-picker-title"
                  className="text-base font-bold text-stone-900"
                >
                  選擇本次付款方式
                </h2>
                <p className="mt-1 text-sm text-stone-600">
                  {paymentPickerItem.nickname} — {paymentPickerItem.itemName}（$
                  {paymentPickerItem.unitPrice * paymentPickerItem.quantity}）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaymentPickerItem(null)}
                aria-label="關閉視窗"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50/80 px-3 py-2 text-xs text-stone-600 break-words">
              本團收款資訊：{room.paymentMethod}
            </div>

            <div className="mt-4 space-y-2">
              {roomPaymentChoices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  onClick={() => {
                    const targetItem = paymentPickerItem;
                    setPaymentPickerItem(null);
                    void handleTogglePayment(targetItem, "paidByJoiner", choice);
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-stone-200 bg-white px-4 py-3 text-left text-sm font-semibold text-stone-800 transition hover:border-emerald-400 hover:bg-emerald-50/60 hover:text-emerald-900"
                >
                  <span>{choice}</span>
                  <Check className="h-4 w-4 text-emerald-600" />
                </button>
              ))}
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setPaymentPickerItem(null)}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Order Summary Modal */}
      {room && (
        <OrderSummaryModal
          isOpen={isSummaryModalOpen}
          room={room}
          items={items}
          isHost={access.isHost}
          onClose={() => setIsSummaryModalOpen(false)}
          onRoomUpdated={(updatedRoom) => setRoom(updatedRoom)}
        />
      )}

      {/* Confirmation Dialog */}
      <ConfirmDialog
        state={confirmState}
        error={confirmError}
        isBusy={isConfirmBusy}
        onCancel={() => {
          if (!isConfirmBusy) {
            setConfirmState(null);
            setConfirmError(null);
          }
        }}
      />
    </div>
  );
}
