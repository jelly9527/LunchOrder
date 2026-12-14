import { NextRequest, NextResponse } from "next/server";
import type { LunchOrderRepository } from "@/lib/sheets/repository";
import type { RoomPublic, RoomRecord } from "@/lib/types";

/**
 * Returns whether the given room requires a room password to view order items.
 */
export function hasRoomPassword(
  room: Pick<RoomRecord, "roomPasswordHash">,
): boolean {
  return room.roomPasswordHash.trim().length > 0;
}

export interface ToPublicRoomOptions {
  itemCount?: number;
  participantCount?: number;
  redactDetails?: boolean;
}

/**
 * Projects an internal `RoomRecord` into a public DTO with `roomPasswordHash`
 * and `hostCodeHash` stripped and `hasPassword` derived.
 * When `options.redactDetails` is true, sensitive room metadata (`menuNote`,
 * `hostNotes`, `orderedGroups`, `customFields`) is redacted.
 */
export function toPublicRoom(
  room: RoomRecord,
  options?: ToPublicRoomOptions,
): RoomPublic {
  const {
    roomPasswordHash,
    hostCodeHash: _hostCodeHash,
    ...publicFields
  } = room;

  const publicRoom: RoomPublic = {
    ...publicFields,
    ...(options?.redactDetails
      ? {
          menuNote: "",
          hostNotes: "",
          orderedGroups: {},
          customFields: [],
        }
      : {}),
    hasPassword: roomPasswordHash.trim().length > 0,
  };

  if (options?.itemCount !== undefined) {
    publicRoom.itemCount = options.itemCount;
  }
  if (options?.participantCount !== undefined) {
    publicRoom.participantCount = options.participantCount;
  }

  return publicRoom;
}

/**
 * Parses a request body as a non-null plain JSON object, returning a 400 response otherwise.
 */
export async function parseJsonObject(
  request: NextRequest,
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: NextResponse }
> {
  try {
    const parsed: unknown = await request.json();
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "請求格式無效" },
          { status: 400 },
        ),
      };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "請求格式無效" }, { status: 400 }),
    };
  }
}

/**
 * Loads a room by `roomId` and returns a 404 response if missing or archived.
 */
export async function findActiveRoomOrNotFound(
  repo: LunchOrderRepository,
  roomId: string,
): Promise<
  | { ok: true; room: RoomRecord }
  | { ok: false; response: NextResponse }
> {
  const room = await repo.getRoomById(roomId);
  if (!room || room.status === "archived") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "找不到此開團房間" },
        { status: 404 },
      ),
    };
  }
  return { ok: true, room };
}

/**
 * Formats an unexpected server or Google Sheets error as a 500 JSON response.
 */
export function serverErrorResponse(
  error: unknown,
  fallbackMessage: string,
): NextResponse {
  const message =
    error instanceof Error && error.message.trim()
      ? error.message
      : fallbackMessage;
  return NextResponse.json({ error: message }, { status: 500 });
}
