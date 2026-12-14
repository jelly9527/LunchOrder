import { NextRequest, NextResponse } from "next/server";
import { hasRoomOrHostAccess } from "@/lib/auth";
import { buildItemSuggestions } from "@/lib/catalog";
import {
  findActiveRoomOrNotFound,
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

    const [items, catalogItems] = await Promise.all([
      repo.listOrderItemsByRoom(room.roomId),
      repo.listMenuCatalogByRestaurant(room.restaurantName),
    ]);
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
    if (!access.isHost) {
      return NextResponse.json(
        { error: "需要團主驗證才能進行此操作" },
        { status: 403 },
      );
    }

    const parsedBody = await parseJsonObject(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }
    const body = parsedBody.data;

    if (body.action === "close") {
      if (room.status === "closed") {
        return NextResponse.json(
          { room: toPublicRoom(room) },
          { status: 200 },
        );
      }

      const closedAt = new Date().toISOString();
      const updated = await repo.updateRoom(room.roomId, (current) => {
        if (current.status !== "open") {
          return current;
        }
        return {
          ...current,
          status: "closed",
          closedAt: current.closedAt || closedAt,
        };
      });

      if (!updated || updated.status === "archived") {
        return NextResponse.json(
          { error: "找不到此開團房間" },
          { status: 404 },
        );
      }

      return NextResponse.json(
        { room: toPublicRoom(updated) },
        { status: 200 },
      );
    }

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

      let nextHostNotes: string | undefined;
      if (hasHostNotes) {
        if (typeof body.hostNotes !== "string") {
          return NextResponse.json(
            { error: "團主備註格式無效" },
            { status: 400 },
          );
        }
        nextHostNotes = body.hostNotes;
      }

      let nextOrderedGroups: Record<string, boolean> | undefined;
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

      const updated = await repo.updateRoom(room.roomId, (current) => {
        if (current.status === "archived") {
          return current;
        }
        return {
          ...current,
          ...(nextHostNotes !== undefined ? { hostNotes: nextHostNotes } : {}),
          ...(nextOrderedGroups !== undefined
            ? { orderedGroups: nextOrderedGroups }
            : {}),
        };
      });

      if (!updated || updated.status === "archived") {
        return NextResponse.json(
          { error: "找不到此開團房間" },
          { status: 404 },
        );
      }

      return NextResponse.json(
        { room: toPublicRoom(updated) },
        { status: 200 },
      );
    }

    return NextResponse.json({ error: "無效的操作類型" }, { status: 400 });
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
    if (!access.isHost) {
      return NextResponse.json(
        { error: "需要團主驗證才能刪除開團" },
        { status: 403 },
      );
    }

    if (room.status !== "closed") {
      return NextResponse.json(
        { error: "請先結團後再封存刪除開團" },
        { status: 400 },
      );
    }

    const archivedAt = new Date().toISOString();
    const updated = await repo.updateRoom(room.roomId, (current) => {
      if (current.status !== "closed") {
        return current;
      }
      return {
        ...current,
        status: "archived",
        archivedAt,
      };
    });

    if (!updated) {
      return NextResponse.json(
        { error: "找不到此開團房間" },
        { status: 404 },
      );
    }

    if (updated.status !== "archived") {
      return NextResponse.json(
        { error: "請先結團後再封存刪除開團" },
        { status: 400 },
      );
    }

    return NextResponse.json(
      { room: toPublicRoom(updated) },
      { status: 200 },
    );
  } catch (error) {
    return serverErrorResponse(error, "封存開團失敗");
  }
}
