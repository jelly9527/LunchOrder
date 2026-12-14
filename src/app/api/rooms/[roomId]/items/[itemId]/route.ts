import { NextRequest, NextResponse } from "next/server";
import { hasRoomOrHostAccess } from "@/lib/auth";
import {
  validateCustomValuesInput,
  validateQuantity,
  validateRequiredText,
  validateUnitPrice,
} from "@/lib/item-validation";
import {
  findActiveRoomOrNotFound,
  hasRoomPassword,
  parseJsonObject,
  serverErrorResponse,
} from "@/lib/rooms-dto";
import {
  getRepository,
  type LunchOrderRepository,
} from "@/lib/sheets/repository";
import type { OrderItemRecord, RoomRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ roomId: string; itemId: string }>;
};

async function resolveAccessibleItem(
  request: NextRequest,
  context: RouteContext,
): Promise<
  | {
      ok: true;
      repo: LunchOrderRepository;
      room: RoomRecord;
      existing: OrderItemRecord;
      isHost: boolean;
    }
  | { ok: false; response: NextResponse }
> {
  const { roomId, itemId } = await context.params;
  const repo = getRepository();
  const roomResult = await findActiveRoomOrNotFound(repo, roomId);
  if (!roomResult.ok) {
    return { ok: false, response: roomResult.response };
  }

  const { room } = roomResult;
  const access = hasRoomOrHostAccess(
    request,
    room.roomId,
    hasRoomPassword(room),
  );
  if (!access.hasRoomAccess) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "需要房間密碼驗證才能操作餐點" },
        { status: 403 },
      ),
    };
  }

  const existing = await repo.getOrderItemById(room.roomId, itemId);
  if (!existing) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "找不到此餐點項目" },
        { status: 404 },
      ),
    };
  }

  return {
    ok: true,
    repo,
    room,
    existing,
    isHost: access.isHost,
  };
}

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
    const resolved = await resolveAccessibleItem(request, context);
    if (!resolved.ok) {
      return resolved.response;
    }
    const { repo, room, existing, isHost } = resolved;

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
    const hasConfirmedByHost = body.confirmedByHost !== undefined;

    if (!hasDetailChanges && !hasPaidByJoiner && !hasConfirmedByHost) {
      return NextResponse.json(
        { error: "請提供要更新的欄位" },
        { status: 400 },
      );
    }

    const actorNickname =
      typeof body.actorNickname === "string" ? body.actorNickname.trim() : "";
    const isOwner = isOwnerActor(actorNickname, existing);

    if (hasDetailChanges && !(isHost || (room.status === "open" && isOwner))) {
      return NextResponse.json(
        {
          error:
            room.status !== "open"
              ? "已結團，僅團主可編輯餐點內容"
              : "僅點餐本人或團主可編輯此餐點",
        },
        { status: 403 },
      );
    }

    if (hasPaidByJoiner && !(isHost || isOwner)) {
      return NextResponse.json(
        { error: "僅點餐本人或團主可更新付款狀態" },
        { status: 403 },
      );
    }

    if (hasConfirmedByHost && !isHost) {
      return NextResponse.json(
        { error: "僅團主可確認收款狀態" },
        { status: 403 },
      );
    }

    let nextNickname: string | undefined;
    if (hasNickname) {
      const validated = validateRequiredText(
        body.nickname,
        "請填寫訂餐暱稱",
      );
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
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
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      nextItemName = validated.value;
    }

    let nextUnitPrice: number | undefined;
    if (hasUnitPrice) {
      const validated = validateUnitPrice(body.unitPrice);
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      nextUnitPrice = validated.value;
    }

    let nextQuantity: number | undefined;
    if (hasQuantity) {
      const validated = validateQuantity(body.quantity);
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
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
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      nextCustom = { values: validated.values, readable: validated.readable };
    }

    let nextPaidByJoiner: boolean | undefined;
    if (hasPaidByJoiner) {
      if (typeof body.paidByJoiner !== "boolean") {
        return NextResponse.json(
          { error: "付款狀態須為布林值" },
          { status: 400 },
        );
      }
      nextPaidByJoiner = body.paidByJoiner;
    }

    let nextConfirmedByHost: boolean | undefined;
    if (hasConfirmedByHost) {
      if (typeof body.confirmedByHost !== "boolean") {
        return NextResponse.json(
          { error: "確認收款狀態須為布林值" },
          { status: 400 },
        );
      }
      nextConfirmedByHost = body.confirmedByHost;
    }

    const now = new Date().toISOString();
    const updated = await repo.updateOrderItem(
      room.roomId,
      existing.itemId,
      room.restaurantName,
      (current) => ({
        ...current,
        ...(nextNickname !== undefined ? { nickname: nextNickname } : {}),
        ...(nextItemName !== undefined ? { itemName: nextItemName } : {}),
        ...(nextUnitPrice !== undefined ? { unitPrice: nextUnitPrice } : {}),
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
        ...(nextConfirmedByHost !== undefined
          ? { confirmedByHost: nextConfirmedByHost }
          : {}),
        updatedAt: now,
      }),
    );

    if (!updated) {
      return NextResponse.json(
        { error: "找不到此餐點項目" },
        { status: 404 },
      );
    }

    return NextResponse.json({ item: updated }, { status: 200 });
  } catch (error) {
    return serverErrorResponse(error, "更新餐點失敗");
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  try {
    const resolved = await resolveAccessibleItem(request, context);
    if (!resolved.ok) {
      return resolved.response;
    }
    const { repo, room, existing, isHost } = resolved;

    if (!isHost) {
      if (room.status !== "open") {
        return NextResponse.json(
          { error: "已結團，僅團主可刪除餐點" },
          { status: 403 },
        );
      }

      const actorResult = await readDeleteActorNickname(request);
      if (!actorResult.ok) {
        return actorResult.response;
      }

      if (!isOwnerActor(actorResult.value, existing)) {
        return NextResponse.json(
          { error: "僅點餐本人或團主可刪除此餐點" },
          { status: 403 },
        );
      }
    }

    const deleted = await repo.deleteOrderItem(room.roomId, existing.itemId);
    if (!deleted) {
      return NextResponse.json(
        { error: "找不到此餐點項目" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { ok: true, itemId: existing.itemId },
      { status: 200 },
    );
  } catch (error) {
    return serverErrorResponse(error, "刪除餐點失敗");
  }
}
