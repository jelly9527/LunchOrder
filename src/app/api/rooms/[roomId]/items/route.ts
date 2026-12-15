import { randomBytes } from "node:crypto";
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
import { getRepository } from "@/lib/sheets/repository";
import type { OrderItemRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ roomId: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  try {
    const { roomId } = await context.params;
    const repo = getRepository();
    const roomResult = await findActiveRoomOrNotFound(repo, roomId);
    if (!roomResult.ok) {
      return roomResult.response;
    }

    const { room } = roomResult;
    const access = hasRoomOrHostAccess(
      request,
      room.roomId,
      hasRoomPassword(room),
    );
    if (!access.hasRoomAccess) {
      return NextResponse.json(
        { error: "需要房間密碼驗證才能點餐" },
        { status: 403 },
      );
    }

    if (room.status !== "open" && !access.isHost) {
      return NextResponse.json(
        { error: "已結團，僅團主可新增餐點" },
        { status: 403 },
      );
    }

    const parsedBody = await parseJsonObject(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }
    const body = parsedBody.data;

    const nickname = validateRequiredText(body.nickname, "請填寫訂餐暱稱");
    if (!nickname.ok) {
      return NextResponse.json({ error: nickname.error }, { status: 400 });
    }

    const itemName = validateRequiredText(body.itemName, "請填寫餐點名稱");
    if (!itemName.ok) {
      return NextResponse.json({ error: itemName.error }, { status: 400 });
    }

    const unitPrice = validateUnitPrice(body.unitPrice);
    if (!unitPrice.ok) {
      return NextResponse.json({ error: unitPrice.error }, { status: 400 });
    }

    const quantity = validateQuantity(body.quantity);
    if (!quantity.ok) {
      return NextResponse.json({ error: quantity.error }, { status: 400 });
    }

    const customValidation = validateCustomValuesInput(
      room.customFields,
      body.customValues,
      true,
    );
    if (!customValidation.ok) {
      return NextResponse.json(
        { error: customValidation.error },
        { status: 400 },
      );
    }

    const now = new Date().toISOString();
    const newItem: OrderItemRecord = {
      itemId: randomBytes(6).toString("hex"),
      roomId: room.roomId,
      nickname: nickname.value,
      itemName: itemName.value,
      unitPrice: unitPrice.value,
      quantity: quantity.value,
      customValues: customValidation.values,
      customValuesReadable: customValidation.readable,
      paidByJoiner: false,
      confirmedByHost: false,
      paidMethod: "",
      createdAt: now,
      updatedAt: now,
    };

    const created = await repo.addOrderItem(newItem, room.restaurantName);
    return NextResponse.json({ item: created }, { status: 201 });
  } catch (error) {
    return serverErrorResponse(error, "新增餐點失敗");
  }
}
