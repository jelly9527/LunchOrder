import { NextRequest, NextResponse } from "next/server";
import { setAccessCookie } from "@/lib/auth";
import { verifySecret } from "@/lib/crypto";
import {
  findActiveRoomOrNotFound,
  hasRoomPassword,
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

    if (!hasRoomPassword(room)) {
      const response = NextResponse.json({ ok: true }, { status: 200 });
      setAccessCookie(response, room.roomId, "room");
      return response;
    }

    const password =
      typeof parsedBody.data.password === "string"
        ? parsedBody.data.password
        : "";
    if (!password.trim()) {
      return NextResponse.json(
        { error: "請輸入房間密碼" },
        { status: 400 },
      );
    }

    if (!verifySecret(password, room.roomPasswordHash)) {
      return NextResponse.json(
        { error: "房間密碼錯誤" },
        { status: 401 },
      );
    }

    const response = NextResponse.json({ ok: true }, { status: 200 });
    setAccessCookie(response, room.roomId, "room");
    return response;
  } catch (error) {
    return serverErrorResponse(error, "房間密碼驗證失敗");
  }
}
