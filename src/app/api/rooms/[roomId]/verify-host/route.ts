import { NextRequest, NextResponse } from "next/server";
import { setAccessCookie } from "@/lib/auth";
import { verifySecret } from "@/lib/crypto";
import {
  findActiveRoomOrNotFound,
  parseJsonObject,
  serverErrorResponse,
} from "@/lib/rooms-dto";
import { getRepository } from "@/lib/sheets/repository";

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
    const parsedBody = await parseJsonObject(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const rawCode =
      typeof parsedBody.data.hostCode === "string"
        ? parsedBody.data.hostCode.trim()
        : "";
    if (!rawCode) {
      return NextResponse.json(
        { error: "請輸入團主管理密碼" },
        { status: 400 },
      );
    }

    const upperCode = rawCode.toUpperCase();
    const isMatch =
      verifySecret(rawCode, room.hostCodeHash) ||
      (upperCode !== rawCode && verifySecret(upperCode, room.hostCodeHash));

    if (!isMatch) {
      return NextResponse.json(
        { error: "團主管理密碼錯誤" },
        { status: 401 },
      );
    }

    const response = NextResponse.json({ ok: true }, { status: 200 });
    setAccessCookie(response, room.roomId, "host");
    return response;
  } catch (error) {
    return serverErrorResponse(error, "團主驗證失敗");
  }
}
