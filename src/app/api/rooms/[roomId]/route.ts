import { NextRequest, NextResponse } from "next/server";
import { hasRoomOrHostAccess } from "@/lib/auth";
import { buildItemSuggestions } from "@/lib/catalog";
import {
  hasRoomPassword,
  parseJsonObject,
  serverErrorResponse,
  toPublicRoom,
} from "@/lib/rooms-dto";
import { getRepository } from "@/lib/sheets/repository";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ roomId: string }>;
};

function parseOrderedGroupsInput(
  raw: unknown,
): { ok: true; value: Record<string, boolean> } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "已訂購狀態格式無效" };
  }

  const normalized: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "boolean") {
      return { ok: false, error: "已訂購狀態欄位值須為布林值" };
    }
    normalized[key] = value;
  }
  return { ok: true, value: normalized };
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  try {
    const { roomId } = await context.params;
    const repo = getRepository();
    let access = { hasRoomAccess: false, isHost: false };

    const bundle = await repo.getRoomBundle(roomId, (room) => {
      access = hasRoomOrHostAccess(
        request,
        room.roomId,
        hasRoomPassword(room),
      );
      return access.hasRoomAccess;
    });

    if (!bundle || bundle.room.status === "archived") {
      return NextResponse.json(
        { error: "找不到此開團房間" },
        { status: 404 },
      );
    }

    const { room, items, catalogItems } = bundle;
    const publicRoom = toPublicRoom(room, {
      redactDetails: !access.hasRoomAccess,
    });

    if (!access.hasRoomAccess) {
      return NextResponse.json(
        {
          room: publicRoom,
          access,
        },
        { status: 200 },
      );
    }

    const suggestions = buildItemSuggestions(items, catalogItems);

    return NextResponse.json(
      {
        room: publicRoom,
        access,
        items,
        suggestions,
      },
      { status: 200 },
    );
  } catch (error) {
    return serverErrorResponse(error, "無法讀取開團資料");
  }
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  try {
    const { roomId } = await context.params;
    const parsedBody = await parseJsonObject(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }
    const body = parsedBody.data;

    let nextHostNotes: string | undefined;
    let nextOrderedGroups: Record<string, boolean> | undefined;
    if (body.action === "updateMeta") {
      const hasHostNotes = "hostNotes" in body && body.hostNotes !== undefined;
      const hasOrderedGroups =
        "orderedGroups" in body && body.orderedGroups !== undefined;

      if (!hasHostNotes && !hasOrderedGroups) {
        return NextResponse.json(
          { error: "請提供要更新的欄位" },
          { status: 400 },
        );
      }

      if (hasHostNotes) {
        if (typeof body.hostNotes !== "string") {
          return NextResponse.json(
            { error: "團主備註格式無效" },
            { status: 400 },
          );
        }
        nextHostNotes = body.hostNotes;
      }

      if (hasOrderedGroups) {
        const parsedGroups = parseOrderedGroupsInput(body.orderedGroups);
        if (!parsedGroups.ok) {
          return NextResponse.json(
            { error: parsedGroups.error },
            { status: 400 },
          );
        }
        nextOrderedGroups = parsedGroups.value;
      }
    }

    const repo = getRepository();
    const closedAt = new Date().toISOString();
    const result = await repo.mutateActiveRoom<NextResponse>(
      roomId,
      (current) => {
        const access = hasRoomOrHostAccess(
          request,
          current.roomId,
          hasRoomPassword(current),
        );
        if (!access.isHost) {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "需要團主驗證才能進行此操作" },
              { status: 403 },
            ),
          };
        }

        if (body.action === "close") {
          if (current.status === "closed") {
            return { ok: true, updated: current, skipWrite: true };
          }
          return {
            ok: true,
            updated: {
              ...current,
              status: "closed",
              closedAt: current.closedAt || closedAt,
            },
          };
        }

        if (body.action === "reopen") {
          if (current.status === "open") {
            return { ok: true, updated: current, skipWrite: true };
          }
          return {
            ok: true,
            updated: {
              ...current,
              status: "open",
              closedAt: "",
            },
          };
        }

        if (body.action === "updateMeta") {
          return {
            ok: true,
            updated: {
              ...current,
              ...(nextHostNotes !== undefined
                ? { hostNotes: nextHostNotes }
                : {}),
              ...(nextOrderedGroups !== undefined
                ? { orderedGroups: nextOrderedGroups }
                : {}),
            },
          };
        }

        return {
          ok: false,
          failure: NextResponse.json(
            { error: "無效的操作類型" },
            { status: 400 },
          ),
        };
      },
    );

    if (result.status === "not_found") {
      return NextResponse.json(
        { error: "找不到此開團房間" },
        { status: 404 },
      );
    }
    if (result.status === "rejected") {
      return result.failure;
    }

    return NextResponse.json(
      { room: toPublicRoom(result.room) },
      { status: 200 },
    );
  } catch (error) {
    return serverErrorResponse(error, "更新開團資料失敗");
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  try {
    const { roomId } = await context.params;
    const repo = getRepository();
    const archivedAt = new Date().toISOString();

    const result = await repo.mutateActiveRoom<NextResponse>(
      roomId,
      (current) => {
        const access = hasRoomOrHostAccess(
          request,
          current.roomId,
          hasRoomPassword(current),
        );
        if (!access.isHost) {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "需要團主驗證才能刪除開團" },
              { status: 403 },
            ),
          };
        }

        if (current.status !== "closed") {
          return {
            ok: false,
            failure: NextResponse.json(
              { error: "請先結團後再封存刪除開團" },
              { status: 400 },
            ),
          };
        }

        return {
          ok: true,
          updated: {
            ...current,
            status: "archived",
            archivedAt,
          },
        };
      },
    );

    if (result.status === "not_found") {
      return NextResponse.json(
        { error: "找不到此開團房間" },
        { status: 404 },
      );
    }
    if (result.status === "rejected") {
      return result.failure;
    }

    return NextResponse.json(
      { room: toPublicRoom(result.room) },
      { status: 200 },
    );
  } catch (error) {
    return serverErrorResponse(error, "封存開團失敗");
  }
}
