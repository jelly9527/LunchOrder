"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Calendar,
  ChevronRight,
  Lock,
  Plus,
  RefreshCw,
  ShoppingBag,
  User,
  Users,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import type { RoomPublic } from "@/lib/types";

const SHEETS_ERROR_PATTERN =
  /Google Sheets|GOOGLE_SHEET_ID|GOOGLE_SERVICE_ACCOUNT_EMAIL|GOOGLE_PRIVATE_KEY|環境變數|Requested entity was not found|permission/i;

function isSheetsConfigError(message: string): boolean {
  return SHEETS_ERROR_PATTERN.test(message);
}

function formatUpdatedTime(date: Date): string {
  return new Intl.DateTimeFormat("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

export default function HomeClient() {
  const [rooms, setRooms] = useState<RoomPublic[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const loadRooms = useCallback(
    async (mode: "initial" | "refresh", signal?: AbortSignal) => {
      const requestSeq = ++requestSeqRef.current;

      if (mode === "initial") {
        setIsLoading(true);
      } else {
        setIsRefreshing(true);
      }

      try {
        const response = await fetch("/api/rooms", {
          method: "GET",
          cache: "no-store",
          signal,
        });

        let payload: { rooms?: RoomPublic[]; error?: string } | null = null;
        try {
          payload = (await response.json()) as {
            rooms?: RoomPublic[];
            error?: string;
          };
        } catch {
          payload = null;
        }

        if (signal?.aborted || requestSeq !== requestSeqRef.current) {
          return;
        }

        if (!response.ok) {
          const message =
            typeof payload?.error === "string" && payload.error.trim()
              ? payload.error.trim()
              : "無法取得開團清單，請稍後再試。";
          setError(message);
          return;
        }

        const nextRooms = Array.isArray(payload?.rooms) ? payload.rooms : [];
        setRooms(nextRooms);
        setError(null);
        setLastUpdatedLabel(formatUpdatedTime(new Date()));
      } catch (err) {
        if (
          signal?.aborted ||
          requestSeq !== requestSeqRef.current ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : "無法連線至伺服器，請確認網路狀態後再試。";
        setError(message);
      } finally {
        if (!signal?.aborted && requestSeq === requestSeqRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadRooms("initial", controller.signal);
    return () => controller.abort();
  }, [loadRooms]);

  const openRoomCount = rooms.filter((room) => room.status === "open").length;

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200/80 bg-white/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white shadow-xs">
              <UtensilsCrossed className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-stone-900 sm:text-2xl">
                公司訂午餐團購
              </h1>
              <p className="text-sm text-stone-500">
                免登入快速跟團點餐、彙整明細與收款對帳
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadRooms("refresh")}
              disabled={isLoading || isRefreshing}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm font-medium text-stone-700 transition hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none"
            >
              <RefreshCw
                className={`h-4 w-4 ${isRefreshing ? "animate-spin text-amber-600" : ""}`}
              />
              <span>{isRefreshing ? "更新中..." : "重新整理"}</span>
            </button>

            <Link
              href="/create"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 sm:flex-none"
            >
              <Plus className="h-4 w-4" />
              <span>我要開團</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        {error && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-rose-200 bg-rose-50/90 p-5 text-rose-950 shadow-xs"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="text-base font-semibold text-rose-900">
                    無法載入開團清單
                  </h2>
                  <button
                    type="button"
                    onClick={() => void loadRooms("refresh")}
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
                  {error}
                </p>

                {isSheetsConfigError(error) && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 text-xs leading-relaxed text-amber-950">
                    <p className="font-semibold text-amber-900">
                      Google Sheets 尚未設定完成嗎？請檢查以下項目：
                    </p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-amber-900">
                      <li>
                        在專案根目錄的{" "}
                        <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
                          .env.local
                        </code>{" "}
                        或部署環境變數填入{" "}
                        <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
                          GOOGLE_SHEET_ID
                        </code>
                        、
                        <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
                          GOOGLE_SERVICE_ACCOUNT_EMAIL
                        </code>{" "}
                        與{" "}
                        <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
                          GOOGLE_PRIVATE_KEY
                        </code>
                        。
                      </li>
                      <li>
                        已將目標 Google 試算表共用「編輯者」權限給 Service
                        Account 信箱。
                      </li>
                      <li>
                        設定完成後重新啟動伺服器並點擊「再試一次」，系統會自動建立所需分頁。
                      </li>
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {isLoading ? (
          <div
            aria-label="載入開團清單中"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
          >
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="animate-pulse rounded-2xl border border-stone-200 bg-white p-5"
              >
                <div className="flex items-center justify-between">
                  <div className="h-5 w-16 rounded-full bg-stone-200" />
                  <div className="h-4 w-4 rounded bg-stone-200" />
                </div>
                <div className="mt-4 h-6 w-2/3 rounded bg-stone-200" />
                <div className="mt-3 space-y-2">
                  <div className="h-4 w-1/2 rounded bg-stone-100" />
                  <div className="h-4 w-1/3 rounded bg-stone-100" />
                  <div className="h-4 w-2/5 rounded bg-stone-100" />
                </div>
                <div className="mt-4 border-t border-stone-100 pt-3">
                  <div className="h-4 w-1/2 rounded bg-stone-100" />
                </div>
              </div>
            ))}
          </div>
        ) : !error && rooms.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-stone-300 bg-white/80 px-6 py-14 text-center shadow-xs">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
              <UtensilsCrossed className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-lg font-bold text-stone-900">
              目前還沒有進行中的開團
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-stone-500">
              今天大家想訂哪一家呢？點擊「我要開團」建立今日午餐團購，同事即可直接進房點餐。
            </p>
            <div className="mt-6">
              <Link
                href="/create"
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-700"
              >
                <Plus className="h-4 w-4" />
                <span>我要開團</span>
              </Link>
            </div>
          </div>
        ) : (
          rooms.length > 0 && (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-stone-600">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-stone-800">
                    進行中與待對帳開團
                  </span>
                  <span className="rounded-full bg-stone-200/80 px-2.5 py-0.5 text-xs font-medium text-stone-700">
                    共 {rooms.length} 團
                  </span>
                  {openRoomCount > 0 && (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                      {openRoomCount} 團開放點餐中
                    </span>
                  )}
                </div>
                {lastUpdatedLabel && (
                  <span className="text-xs text-stone-400">
                    最後更新 {lastUpdatedLabel}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {rooms.map((room) => {
                  const isOpen = room.status === "open";
                  const itemCount = room.itemCount ?? 0;
                  const participantCount = room.participantCount ?? 0;

                  return (
                    <Link
                      key={room.roomId}
                      href={`/rooms/${room.roomId}`}
                      className="group flex flex-col justify-between rounded-2xl border border-stone-200/90 bg-white p-5 shadow-xs transition hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {isOpen ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                開團中
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-100 px-2.5 py-0.5 text-xs font-semibold text-stone-600">
                                已結團
                              </span>
                            )}

                            {room.hasPassword && (
                              <span
                                title="此房間需要輸入密碼"
                                className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800"
                              >
                                <Lock className="h-3 w-3" />
                                <span>需密碼</span>
                              </span>
                            )}
                          </div>

                          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-stone-400 transition group-hover:translate-x-0.5 group-hover:text-amber-600" />
                        </div>

                        <h2 className="mt-3 text-lg font-bold tracking-tight text-stone-900 break-words group-hover:text-amber-700">
                          {room.restaurantName}
                        </h2>

                        <dl className="mt-3 space-y-1.5 text-sm text-stone-600">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 shrink-0 text-stone-400" />
                            <dt className="sr-only">訂餐日期</dt>
                            <dd>訂餐日期：{room.orderDate}</dd>
                          </div>
                          <div className="flex items-center gap-2">
                            <User className="h-4 w-4 shrink-0 text-stone-400" />
                            <dt className="sr-only">團主暱稱</dt>
                            <dd className="truncate">
                              團主：{room.hostNickname}
                            </dd>
                          </div>
                          <div className="flex items-start gap-2">
                            <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" />
                            <dt className="sr-only">收款方式</dt>
                            <dd className="line-clamp-2 break-words">
                              收款方式：{room.paymentMethod}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-stone-100 pt-3 text-xs">
                        <div className="flex items-center gap-3.5 text-stone-600">
                          <span className="inline-flex items-center gap-1 font-medium">
                            <ShoppingBag className="h-3.5 w-3.5 text-amber-600" />
                            已點 {itemCount} 份
                          </span>
                          <span className="inline-flex items-center gap-1 font-medium">
                            <Users className="h-3.5 w-3.5 text-stone-500" />
                            {participantCount} 人參與
                          </span>
                        </div>
                        <span className="font-semibold text-amber-700 group-hover:underline">
                          {isOpen ? "進入點餐" : "查看對帳"}
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </>
          )
        )}
      </main>
    </div>
  );
}
