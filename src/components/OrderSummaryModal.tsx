"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ClipboardList,
  Copy,
  FileText,
  Loader2,
  Save,
  X,
} from "lucide-react";
import { buildOrderSummary, formatSummaryText } from "@/lib/summary";
import type { OrderItemRecord, RoomPublic } from "@/lib/types";

interface OrderSummaryModalProps {
  isOpen: boolean;
  room: RoomPublic;
  items: OrderItemRecord[];
  isHost: boolean;
  onClose: () => void;
  onRoomUpdated: (room: RoomPublic) => void;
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

function mergeOrderedWithPending(
  confirmed: Record<string, boolean>,
  pending: Record<string, boolean>,
): Record<string, boolean> {
  return { ...confirmed, ...pending };
}

export default function OrderSummaryModal({
  isOpen,
  room,
  items,
  isHost,
  onClose,
  onRoomUpdated,
}: OrderSummaryModalProps) {
  const [orderedMap, setOrderedMap] = useState<Record<string, boolean>>(
    room.orderedGroups ?? {},
  );
  const [savingGroupsCount, setSavingGroupsCount] = useState<
    Record<string, number>
  >({});
  const [hostNotesInput, setHostNotesInput] = useState(room.hostNotes ?? "");
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [notesSavedFeedback, setNotesSavedFeedback] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [showPlainTextPreview, setShowPlainTextPreview] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const latestConfirmedOrderedRef = useRef<Record<string, boolean>>(
    room.orderedGroups ?? {},
  );
  const metaSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingTargetSeqRef = useRef<Record<string, number>>({});
  const pendingOrderedTargetRef = useRef<Record<string, boolean>>({});
  const isSavingNotesRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notesSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const confirmed = room.orderedGroups ?? {};
    latestConfirmedOrderedRef.current = confirmed;
    setOrderedMap(
      mergeOrderedWithPending(confirmed, pendingOrderedTargetRef.current),
    );
  }, [room.orderedGroups]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const confirmed = room.orderedGroups ?? {};
      latestConfirmedOrderedRef.current = confirmed;
      setOrderedMap(
        mergeOrderedWithPending(confirmed, pendingOrderedTargetRef.current),
      );
      if (!isSavingNotesRef.current) {
        setHostNotesInput(room.hostNotes ?? "");
      }
      setNotesSavedFeedback(false);
      setCopiedSummary(false);
      setShowPlainTextPreview(false);
      setModalError(null);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, room.hostNotes, room.orderedGroups]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      if (notesSavedTimerRef.current) {
        clearTimeout(notesSavedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const summary = useMemo(
    () =>
      buildOrderSummary(
        items,
        room.customFields,
        orderedMap,
        hostNotesInput,
      ),
    [items, room.customFields, orderedMap, hostNotesInput],
  );

  const summaryPlainText = useMemo(
    () => formatSummaryText(room, summary),
    [room, summary],
  );

  if (!isOpen) {
    return null;
  }

  const orderedCount = summary.groups.filter((group) => group.ordered).length;
  const hasUnsavedNotes = hostNotesInput !== (room.hostNotes ?? "");

  const handleToggleGroupOrdered = (groupKey: string) => {
    if (!isHost) return;

    const nextOrdered = !Boolean(orderedMap[groupKey]);
    const nextSeq = (pendingTargetSeqRef.current[groupKey] ?? 0) + 1;
    pendingTargetSeqRef.current[groupKey] = nextSeq;
    pendingOrderedTargetRef.current[groupKey] = nextOrdered;

    setModalError(null);
    setOrderedMap((prev) => ({ ...prev, [groupKey]: nextOrdered }));
    setSavingGroupsCount((prev) => ({
      ...prev,
      [groupKey]: (prev[groupKey] ?? 0) + 1,
    }));

    metaSaveChainRef.current = metaSaveChainRef.current
      .then(async () => {
        const nextPayload = {
          ...latestConfirmedOrderedRef.current,
          [groupKey]: nextOrdered,
        };

        try {
          const response = await fetch(
            `/api/rooms/${encodeURIComponent(room.roomId)}`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                action: "updateMeta",
                orderedGroups: nextPayload,
              }),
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
            throw new Error(
              typeof payload?.error === "string" && payload.error.trim()
                ? payload.error.trim()
                : "無法更新已訂購狀態，請稍後再試。",
            );
          }

          latestConfirmedOrderedRef.current = payload.room.orderedGroups ?? {};
          if (pendingTargetSeqRef.current[groupKey] === nextSeq) {
            delete pendingOrderedTargetRef.current[groupKey];
          }
          setOrderedMap(
            mergeOrderedWithPending(
              latestConfirmedOrderedRef.current,
              pendingOrderedTargetRef.current,
            ),
          );
          onRoomUpdated(payload.room);
        } catch (err) {
          const message =
            err instanceof Error && err.message.trim()
              ? err.message.trim()
              : "更新已訂購狀態失敗，請確認網路狀態。";
          setModalError(message);

          if (pendingTargetSeqRef.current[groupKey] === nextSeq) {
            delete pendingOrderedTargetRef.current[groupKey];
            setOrderedMap(
              mergeOrderedWithPending(
                latestConfirmedOrderedRef.current,
                pendingOrderedTargetRef.current,
              ),
            );
          }
        } finally {
          setSavingGroupsCount((prev) => {
            const nextCount = Math.max(0, (prev[groupKey] ?? 1) - 1);
            if (nextCount === 0) {
              const rest = { ...prev };
              delete rest[groupKey];
              return rest;
            }
            return { ...prev, [groupKey]: nextCount };
          });
        }
      })
      .catch(() => {
        // Handled inside try/catch above
      });
  };

  const handleSaveHostNotes = (): Promise<void> => {
    if (!isHost || isSavingNotesRef.current) {
      return Promise.resolve();
    }

    const notesToSave = hostNotesInput;
    isSavingNotesRef.current = true;
    setModalError(null);
    setNotesSavedFeedback(false);
    setIsSavingNotes(true);

    const runSave = metaSaveChainRef.current
      .then(async () => {
        try {
          const response = await fetch(
            `/api/rooms/${encodeURIComponent(room.roomId)}`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                action: "updateMeta",
                hostNotes: notesToSave,
              }),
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
            setModalError(
              typeof payload?.error === "string" && payload.error.trim()
                ? payload.error.trim()
                : "儲存團主備註失敗，請稍後再試。",
            );
            return;
          }

          latestConfirmedOrderedRef.current = payload.room.orderedGroups ?? {};
          setOrderedMap(
            mergeOrderedWithPending(
              latestConfirmedOrderedRef.current,
              pendingOrderedTargetRef.current,
            ),
          );
          onRoomUpdated(payload.room);
          setHostNotesInput(payload.room.hostNotes ?? "");
          setNotesSavedFeedback(true);

          if (notesSavedTimerRef.current) {
            clearTimeout(notesSavedTimerRef.current);
          }
          notesSavedTimerRef.current = setTimeout(() => {
            setNotesSavedFeedback(false);
          }, 2500);
        } catch (err) {
          setModalError(
            err instanceof Error && err.message.trim()
              ? err.message.trim()
              : "連線失敗，無法儲存團主備註。",
          );
        } finally {
          isSavingNotesRef.current = false;
          setIsSavingNotes(false);
        }
      })
      .catch(() => {
        // Handled inside try/catch above
      });

    metaSaveChainRef.current = runSave;
    return runSave;
  };

  const handleCopySummary = async () => {
    const ok = await copyTextToClipboard(summaryPlainText);
    if (!ok) {
      setShowPlainTextPreview(true);
      setModalError("瀏覽器不支援自動複製，請於下方純文字框手動選取並複製。");
      return;
    }

    setModalError(null);
    setCopiedSummary(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedSummary(false);
    }, 2500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-3 backdrop-blur-xs sm:p-5"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-summary-modal-title"
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-stone-200 bg-[#faf8f5] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 bg-white px-5 py-4 sm:px-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
              <ClipboardList className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="order-summary-modal-title"
                className="text-lg font-bold text-stone-900 sm:text-xl"
              >
                訂單統計彙總
              </h2>
              <p className="mt-0.5 text-xs text-stone-500 sm:text-sm">
                {room.restaurantName} · {room.orderDate} · 共{" "}
                {summary.groups.length} 項品項組合
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="關閉訂單統計視窗"
            className="rounded-xl p-1.5 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {modalError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span className="break-words">{modalError}</span>
            </div>
          )}

          {/* Grand totals bar */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-stone-200 bg-white p-3.5 shadow-xs">
              <div className="text-xs font-medium text-stone-500">總份數</div>
              <div className="mt-1 text-xl font-bold text-stone-900">
                {summary.totalQuantity}{" "}
                <span className="text-sm font-medium text-stone-500">份</span>
              </div>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 shadow-xs">
              <div className="text-xs font-medium text-amber-800">總金額</div>
              <div className="mt-1 text-xl font-bold text-amber-900">
                ${summary.totalAmount}
              </div>
            </div>

            <div className="col-span-2 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5 shadow-xs sm:col-span-1">
              <div className="text-xs font-medium text-emerald-800">
                訂購確認進度
              </div>
              <div className="mt-1 text-xl font-bold text-emerald-900">
                {orderedCount}{" "}
                <span className="text-sm font-medium text-emerald-700">
                  / {summary.groups.length} 項已訂購
                </span>
              </div>
            </div>
          </div>

          {/* Grouped items */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-stone-800">
                合併統計品項（依品項、單價與客製選項分組）
              </h3>
              {isHost && summary.groups.length > 0 && (
                <span className="text-xs text-stone-500">
                  勾選「已訂購」會即時儲存至試算表
                </span>
              )}
            </div>

            {summary.groups.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-8 text-center text-sm text-stone-500">
                目前尚無任何點餐品項。
              </div>
            ) : (
              <div className="space-y-2.5">
                {summary.groups.map((group) => {
                  const isGroupSaving =
                    (savingGroupsCount[group.groupKey] ?? 0) > 0;

                  return (
                    <div
                      key={group.groupKey}
                      className={`rounded-2xl border p-4 shadow-xs transition ${
                        group.ordered
                          ? "border-emerald-200 bg-emerald-50/50"
                          : "border-stone-200 bg-white"
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex items-start gap-3">
                          <label className="mt-0.5 inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 shadow-2xs select-none hover:border-emerald-300">
                            <input
                              type="checkbox"
                              checked={group.ordered}
                              disabled={!isHost}
                              onChange={() =>
                                handleToggleGroupOrdered(group.groupKey)
                              }
                              aria-label={`${group.itemName} 已訂購`}
                              className="h-4 w-4 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed"
                            />
                            <span
                              className={
                                group.ordered
                                  ? "text-emerald-700"
                                  : "text-stone-600"
                              }
                            >
                              {isGroupSaving ? "儲存中..." : "已訂購"}
                            </span>
                          </label>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-base font-bold text-stone-900 break-words">
                                {group.itemName}
                              </span>
                              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600">
                                單價 ${group.unitPrice}
                              </span>
                            </div>

                            {group.customReadable && (
                              <p className="mt-1 text-xs font-medium text-amber-800 break-words">
                                客製選項：{group.customReadable}
                              </p>
                            )}

                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {group.participants.map((participant) => (
                                <span
                                  key={participant.nickname}
                                  className="inline-flex items-center rounded-lg border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs text-stone-700"
                                >
                                  {participant.nickname} ×{participant.quantity}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-baseline justify-between gap-4 border-t border-stone-100 pt-2.5 sm:shrink-0 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                          <div className="text-sm font-semibold text-stone-700">
                            共{" "}
                            <span className="text-base font-bold text-stone-900">
                              {group.totalQuantity}
                            </span>{" "}
                            份
                          </div>
                          <div className="text-base font-bold text-amber-800">
                            小計 ${group.subtotal}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Host Notes */}
          <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="summary-host-notes"
                className="text-sm font-semibold text-stone-800"
              >
                團主備註欄
              </label>
              <div className="flex items-center gap-2">
                {hasUnsavedNotes && (
                  <span className="text-xs font-medium text-amber-700">
                    尚未儲存變更
                  </span>
                )}
                {notesSavedFeedback && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                    <Check className="h-3.5 w-3.5" />
                    已儲存
                  </span>
                )}
              </div>
            </div>

            <textarea
              id="summary-host-notes"
              rows={3}
              value={hostNotesInput}
              disabled={!isHost || isSavingNotes}
              onChange={(event) => {
                setHostNotesInput(event.target.value);
                setNotesSavedFeedback(false);
                setModalError(null);
              }}
              placeholder="可填寫已向店家下單時間、外送預估送達時間、取餐地點或運費分攤提醒..."
              className="mt-2 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 focus:outline-none disabled:bg-stone-50 disabled:text-stone-500"
            />

            {isHost && (
              <div className="mt-2.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleSaveHostNotes()}
                  disabled={isSavingNotes}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-800 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSavingNotes ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>儲存中...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-3.5 w-3.5" />
                      <span>儲存備註</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </section>

          {/* Optional plain-text preview (auto-opens on clipboard failure) */}
          {showPlainTextPreview && (
            <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-700">
                  純文字訂餐統計（可直接選取複製）
                </span>
                <button
                  type="button"
                  onClick={() => setShowPlainTextPreview(false)}
                  className="text-xs text-stone-500 hover:text-stone-800"
                >
                  收合
                </button>
              </div>
              <textarea
                readOnly
                rows={8}
                value={summaryPlainText}
                onFocus={(event) => event.currentTarget.select()}
                className="w-full rounded-xl border border-stone-200 bg-stone-50 p-3 font-mono text-xs leading-relaxed text-stone-800 select-all focus:border-amber-500 focus:outline-none"
              />
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col gap-2.5 border-t border-stone-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <button
            type="button"
            onClick={() => setShowPlainTextPreview((prev) => !prev)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50"
          >
            <FileText className="h-4 w-4" />
            <span>{showPlainTextPreview ? "隱藏文字預覽" : "預覽文字格式"}</span>
          </button>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700"
            >
              {copiedSummary ? (
                <>
                  <Check className="h-4 w-4" />
                  <span>已複製統計文字！</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>複製統計文字</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 transition hover:bg-stone-50"
            >
              關閉
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
