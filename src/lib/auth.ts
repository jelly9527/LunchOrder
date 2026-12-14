import type { NextRequest, NextResponse } from "next/server";
import { signAccessToken, verifyAccessToken } from "@/lib/crypto";

const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** Returns the HTTP-only cookie name for room-level password access. */
export function roomCookieName(roomId: string): string {
  return `lunch_room_${roomId}`;
}

/** Returns the HTTP-only cookie name for host-level access. */
export function hostCookieName(roomId: string): string {
  return `lunch_host_${roomId}`;
}

/** Signs an access token and sets an HTTP-only cookie on the Next.js response. */
export function setAccessCookie(
  response: NextResponse,
  roomId: string,
  role: "room" | "host",
): void {
  const token = signAccessToken({
    roomId,
    role,
    exp: Date.now() + COOKIE_MAX_AGE_SECONDS * 1000,
  });
  const name =
    role === "host" ? hostCookieName(roomId) : roomCookieName(roomId);

  response.cookies.set(name, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

/**
 * Checks whether the request has valid room and/or host access for `roomId`.
 * A valid host cookie always implies `hasRoomAccess: true`.
 */
export function hasRoomOrHostAccess(
  request: NextRequest,
  roomId: string,
  requiresRoomPassword: boolean,
): { hasRoomAccess: boolean; isHost: boolean } {
  const hostToken = request.cookies.get(hostCookieName(roomId))?.value;
  const isHost = hostToken
    ? verifyAccessToken(hostToken, roomId, "host")
    : false;

  if (!requiresRoomPassword || isHost) {
    return { hasRoomAccess: true, isHost };
  }

  const roomToken = request.cookies.get(roomCookieName(roomId))?.value;
  const hasRoomAccess = roomToken
    ? verifyAccessToken(roomToken, roomId, "room")
    : false;

  return { hasRoomAccess, isHost: false };
}
