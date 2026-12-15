import { NextRequest, NextResponse } from "next/server";
import { hasRoomOrHostAccess } from "@/lib/auth";
import { extractRoomPaymentChoices } from "@/lib/payment-method";
import {
  validateCustomValuesInput,
  validateQuantity,
  validateRequiredText,
  validateUnitPrice,
} from "@/lib/item-validation";
import {
  hasRoomPassword,
  parseJsonObject,
  serverErrorResponse,
} from "@/lib/rooms-dto";
import { getRepository } from "@/lib/sheets/repository";
import type { OrderItemRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ roomId: string; itemId: string }>;
};

function isOwnerActor(
  actorNickname: string,
  existing: OrderItemRecord,
): boolean {
  const expected = existing.nickname.trim();
  return (
    actorNickname.length > 0 &&
    expected.length > 0 &&
    actorNickname === expected
  );
}

async function readDeleteActorNickname(
  request: NextRequest,
): Promise<{ ok: true; value: string } | { ok: false; response: NextResponse }> {
  const fromQuery =
    request.nextUrl.searchParams.get("actorNickname")?.trim() ?? "";
  if (fromQuery) {
    return { ok: true, value: fromQuery };
  }

  const rawBody = await request.text();
  if (!rawBody.trim()) {
    return { ok: true, value: "" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "請求格式無效" }, { status: 400 }),
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "請求格式無效" }, { status: 400 }),
    };
  }

  const bodyActor = (parsed as Record<string, unknown>).actorNickname;
  return {
    ok: true,
    value: typeof bodyActor === "string" ? bodyActor.trim() : "",
  };
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  try {
    const { roomId, itemId } = await context.params;
    const parsedBody = await parseJsonObject(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }
    const body = parsedBody.data;

    const hasNickname = body.nickname !== undefined;
    const hasItemName = body.itemName !== undefined;
    const hasUnitPrice = body.unitPrice !== undefined;
    const hasQuantity = body.quantity !== undefined;
    const hasCustomValues = body.customValues !== undefined;
    const hasDetailChanges =
      hasNickname ||
      hasItemName ||
      hasUnitPrice ||
      hasQuantity ||
      hasCustomValues;
    const hasPaidByJoiner = body.paidByJoiner !== undefined;
    const hasPaidMethod = body.paidMethod !== undefined;
    const hasConfirmedByHost = body.confirmedByHost !== undefined;

    if (
      !hasDetailChanges &&
      !hasPaidByJoiner &&
      !hasPaidMethod &&
      !hasConfirmedByHost
    ) {
      return NextResponse.json(
        { error: "請提供要更新的欄位" },
        { status: 400 },
      );
    }

    const actorNickname =
      typeof body.actorNickname === "string" ? body.actorNickname.trim() : "";

    const repo = getRepository();
    const now = new Date().toISOString();

    const result = await repo.mutateOrderItemWithRoom<NextResponse>(
      roomId,
      itemId,
      (room) => {
        const access = hasRoomOrHostAccess(
          request,
          room.roomId,
          hasRoomPassword(room),
        );
        if (!access.hasRoomAccess) {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "需要房間密碼驗證才能操作餐點" },
              { status: 403 },
            ),
          };
        }
        return { ok: true };
      },
      (room, existing) => {
        const access = hasRoomOrHostAccess(
          request,
          room.roomId,
          hasRoomPassword(room),
        );
        const isHost = access.isHost;
        const isOwner = isOwnerActor(actorNickname, existing);

        if (
          hasDetailChanges &&
          !(isHost || (room.status === "open" && isOwner))
        ) {
          return {
            ok: false,
            failure: NextResponse.json(
              {
                error:
                  room.status !== "open"
                    ? "已結團，僅團主可編輯餐點內容"
                    : "僅點餐本人或團主可編輯此餐點",
              },
              { status: 403 },
            ),
          };
        }

        if ((hasPaidByJoiner || hasPaidMethod) && !(isHost || isOwner)) {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "僅點餐本人或團主可更新付款狀態" },
              { status: 403 },
            ),
          };
        }

        if (hasConfirmedByHost && !isHost) {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "僅團主可確認收款狀態" },
              { status: 403 },
            ),
          };
        }

        let nextNickname: string | undefined;
        if (hasNickname) {
          const validated = validateRequiredText(
            body.nickname,
            "請填寫訂餐暱稱",
          );
          if (!validated.ok) {
            return {
              ok: false,
              failure: NextResponse.json(
                { error: validated.error },
                { status: 400 },
              ),
            };
          }
          nextNickname = validated.value;
        }

        let nextItemName: string | undefined;
        if (hasItemName) {
          const validated = validateRequiredText(
            body.itemName,
            "請填寫餐點名稱",
          );
          if (!validated.ok) {
            return {
              ok: false,
              failure: NextResponse.json(
                { error: validated.error },
                { status: 400 },
              ),
            };
          }
          nextItemName = validated.value;
        }

        let nextUnitPrice: number | undefined;
        if (hasUnitPrice) {
          const validated = validateUnitPrice(body.unitPrice);
          if (!validated.ok) {
            return {
              ok: false,
              failure: NextResponse.json(
                { error: validated.error },
                { status: 400 },
              ),
            };
          }
          nextUnitPrice = validated.value;
        }

        let nextQuantity: number | undefined;
        if (hasQuantity) {
          const validated = validateQuantity(body.quantity);
          if (!validated.ok) {
            return {
              ok: false,
              failure: NextResponse.json(
                { error: validated.error },
                { status: 400 },
              ),
            };
          }
          nextQuantity = validated.value;
        }

        let nextCustom:
          | { values: Record<string, string>; readable: string }
          | undefined;
        if (hasCustomValues) {
          const validated = validateCustomValuesInput(
            room.customFields,
            body.customValues,
            false,
          );
          if (!validated.ok) {
            return {
              ok: false,
              failure: NextResponse.json(
                { error: validated.error },
                { status: 400 },
              ),
            };
          }
          nextCustom = {
            values: validated.values,
            readable: validated.readable,
          };
        }

        let nextPaidByJoiner: boolean | undefined;
        if (hasPaidByJoiner) {
          if (typeof body.paidByJoiner !== "boolean") {
            return {
              ok: false,
              failure: NextResponse.json(
                { error: "付款狀態須為布林值" },
                { status: 400 },
              ),
            };
          }
          nextPaidByJoiner = body.paidByJoiner;
        }

        let nextPaidMethod: string | undefined;
        const effectivePaidByJoiner = nextPaidByJoiner ?? existing.paidByJoiner;
        if (hasPaidMethod && typeof body.paidMethod !== "string") {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "付款方式格式無效" },
              { status: 400 },
            ),
          };
        }

        if (nextPaidByJoiner === false) {
          nextPaidMethod = "";
        } else if (hasPaidMethod) {
          const trimmedMethod = (body.paidMethod as string).trim();
          if (effectivePaidByJoiner && !trimmedMethod) {
            return {
              ok: false,
              failure: NextResponse.json(
                { error: "請選擇付款方式" },
                { status: 400 },
              ),
            };
          }
          nextPaidMethod = trimmedMethod;
        } else if (nextPaidByJoiner === true && !existing.paidMethod.trim()) {
          const choices = extractRoomPaymentChoices(room.paymentMethod);
          if (choices.length === 1) {
            nextPaidMethod = choices[0];
          }
        }

        let nextConfirmedByHost: boolean | undefined;
        if (hasConfirmedByHost) {
          if (typeof body.confirmedByHost !== "boolean") {
            return {
              ok: false,
              failure: NextResponse.json(
                { error: "確認收款狀態須為布林值" },
                { status: 400 },
              ),
            };
          }
          nextConfirmedByHost = body.confirmedByHost;
        }

        return {
          ok: true,
          updated: {
            ...existing,
            ...(nextNickname !== undefined ? { nickname: nextNickname } : {}),
            ...(nextItemName !== undefined ? { itemName: nextItemName } : {}),
            ...(nextUnitPrice !== undefined
              ? { unitPrice: nextUnitPrice }
              : {}),
            ...(nextQuantity !== undefined ? { quantity: nextQuantity } : {}),
            ...(nextCustom !== undefined
              ? {
                  customValues: nextCustom.values,
                  customValuesReadable: nextCustom.readable,
                }
              : {}),
            ...(nextPaidByJoiner !== undefined
              ? { paidByJoiner: nextPaidByJoiner }
              : {}),
            ...(nextPaidMethod !== undefined
              ? { paidMethod: nextPaidMethod }
              : {}),
            ...(nextConfirmedByHost !== undefined
              ? { confirmedByHost: nextConfirmedByHost }
              : {}),
            updatedAt: now,
          },
        };
      },
    );

    if (result.status === "not_found") {
      return NextResponse.json(
        {
          error:
            result.reason === "room" ? "找不到此開團房間" : "找不到此餐點項目",
        },
        { status: 404 },
      );
    }
    if (result.status === "rejected") {
      return result.failure;
    }

    return NextResponse.json({ item: result.item }, { status: 200 });
  } catch (error) {
    return serverErrorResponse(error, "更新餐點失敗");
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  try {
    const { roomId, itemId } = await context.params;
    const actorResult = await readDeleteActorNickname(request);
    if (!actorResult.ok) {
      return actorResult.response;
    }

    const repo = getRepository();
    const result = await repo.deleteOrderItemWithRoom<NextResponse>(
      roomId,
      itemId,
      (room) => {
        const access = hasRoomOrHostAccess(
          request,
          room.roomId,
          hasRoomPassword(room),
        );
        if (!access.hasRoomAccess) {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "需要房間密碼驗證才能操作餐點" },
              { status: 403 },
            ),
          };
        }
        return { ok: true };
      },
      (room, existing) => {
        const access = hasRoomOrHostAccess(
          request,
          room.roomId,
          hasRoomPassword(room),
        );
        if (access.isHost) {
          return { ok: true };
        }
        if (room.status !== "open") {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "已結團，僅團主可刪除餐點" },
              { status: 403 },
            ),
          };
        }
        if (!isOwnerActor(actorResult.value, existing)) {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "僅點餐本人或團主可刪除此餐點" },
              { status: 403 },
            ),
          };
        }
        return { ok: true };
      },
    );

    if (result.status === "not_found") {
      return NextResponse.json(
        {
          error:
            result.reason === "room" ? "找不到此開團房間" : "找不到此餐點項目",
        },
        { status: 404 },
      );
    }
    if (result.status === "rejected") {
      return result.failure;
    }

    return NextResponse.json({ ok: true, itemId }, { status: 200 });
  } catch (error) {
    return serverErrorResponse(error, "刪除餐點失敗");
  }
}
