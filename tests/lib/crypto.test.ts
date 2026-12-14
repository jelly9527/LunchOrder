import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import {
  hasRoomOrHostAccess,
  hostCookieName,
  roomCookieName,
  setAccessCookie,
} from "@/lib/auth";
import {
  generateHostCode,
  getServerSecret,
  hashSecret,
  signAccessToken,
  verifyAccessToken,
  verifySecret,
} from "@/lib/crypto";

describe("hashSecret & verifySecret", () => {
  it("hashes empty string to empty string", () => {
    expect(hashSecret("")).toBe("");
  });

  it("verifies matching secret and rejects wrong or malformed hashes", () => {
    const hash1 = hashSecret("lunch-123");
    const hash2 = hashSecret("lunch-123");

    expect(hash1).toMatch(/^[0-9a-f]+:[0-9a-f]+$/i);
    expect(hash1).not.toBe(hash2);
    expect(verifySecret("lunch-123", hash1)).toBe(true);
    expect(verifySecret("lunch-123", hash2)).toBe(true);

    expect(verifySecret("wrong-pass", hash1)).toBe(false);
    expect(verifySecret("", hash1)).toBe(false);
    expect(verifySecret("lunch-123", "")).toBe(false);
    expect(verifySecret("lunch-123", "malformed-without-colon")).toBe(false);
    expect(verifySecret("lunch-123", ":deadbeef")).toBe(false);
    expect(verifySecret("lunch-123", "salt:")).toBe(false);
    expect(verifySecret("lunch-123", "salt:not-valid-hex")).toBe(false);
    expect(verifySecret("lunch-123", "salt:abcd")).toBe(false);
  });

  it("uses provided salt deterministically", () => {
    const a = hashSecret("secret", "fixed-salt");
    const b = hashSecret("secret", "fixed-salt");
    expect(a).toBe(b);
    expect(a.startsWith("fixed-salt:")).toBe(true);
    expect(verifySecret("secret", a)).toBe(true);
  });
});

describe("generateHostCode", () => {
  it("produces 6 characters by default and avoids 0, O, 1, I", () => {
    const allowed = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]+$/;
    for (let i = 0; i < 200; i += 1) {
      const code = generateHostCode();
      expect(code).toHaveLength(6);
      expect(code).toMatch(allowed);
      expect(code).not.toMatch(/[0O1I]/);
    }
  });

  it("supports custom length", () => {
    const code = generateHostCode(10);
    expect(code).toHaveLength(10);
    expect(code).not.toMatch(/[0O1I]/);
  });
});

describe("signAccessToken & verifyAccessToken", () => {
  const secret = "test-signing-secret";

  it("validates matching roomId and role", () => {
    const exp = Date.now() + 60_000;
    const roomToken = signAccessToken({ roomId: "room-1", role: "room", exp }, secret);
    const hostToken = signAccessToken({ roomId: "room-1", role: "host", exp }, secret);

    expect(verifyAccessToken(roomToken, "room-1", "room", secret)).toBe(true);
    expect(verifyAccessToken(hostToken, "room-1", "host", secret)).toBe(true);
  });

  it("rejects mismatched roomId, mismatched role, expired exp, and tampered tokens", () => {
    const exp = Date.now() + 60_000;
    const token = signAccessToken({ roomId: "room-1", role: "room", exp }, secret);

    expect(verifyAccessToken(token, "room-2", "room", secret)).toBe(false);
    expect(verifyAccessToken(token, "room-1", "host", secret)).toBe(false);
    expect(verifyAccessToken(token, "room-1", "room", "different-secret")).toBe(false);

    const expiredToken = signAccessToken(
      { roomId: "room-1", role: "room", exp: Date.now() - 1_000 },
      secret,
    );
    expect(verifyAccessToken(expiredToken, "room-1", "room", secret)).toBe(false);

    const [payloadPart, sigPart] = token.split(".");
    const tamperedSig =
      sigPart.slice(0, -1) + (sigPart.endsWith("A") ? "B" : "A");
    expect(verifyAccessToken(`${payloadPart}.${tamperedSig}`, "room-1", "room", secret)).toBe(false);

    const forgedPayload = Buffer.from(
      JSON.stringify({ roomId: "room-1", role: "host", exp }),
      "utf8",
    ).toString("base64url");
    expect(verifyAccessToken(`${forgedPayload}.${sigPart}`, "room-1", "host", secret)).toBe(false);

    expect(verifyAccessToken("", "room-1", "room", secret)).toBe(false);
    expect(verifyAccessToken("invalid", "room-1", "room", secret)).toBe(false);
    expect(verifyAccessToken("a.b.c", "room-1", "room", secret)).toBe(false);
    expect(verifyAccessToken(".sig", "room-1", "room", secret)).toBe(false);
    expect(verifyAccessToken("payload.", "room-1", "room", secret)).toBe(false);
  });
});

describe("getServerSecret", () => {
  const originalAppSecret = process.env.APP_SECRET;
  const originalPrivateKey = process.env.GOOGLE_PRIVATE_KEY;

  afterEach(() => {
    if (originalAppSecret === undefined) {
      delete process.env.APP_SECRET;
    } else {
      process.env.APP_SECRET = originalAppSecret;
    }

    if (originalPrivateKey === undefined) {
      delete process.env.GOOGLE_PRIVATE_KEY;
    } else {
      process.env.GOOGLE_PRIVATE_KEY = originalPrivateKey;
    }
  });

  it("uses APP_SECRET when provided", () => {
    process.env.APP_SECRET = "explicit-app-secret";
    process.env.GOOGLE_PRIVATE_KEY = "ignored";
    expect(getServerSecret()).toBe("explicit-app-secret");
  });

  it("handles GOOGLE_PRIVATE_KEY containing literal \\n escapes and optional surrounding quotes consistently", () => {
    delete process.env.APP_SECRET;
    process.env.GOOGLE_PRIVATE_KEY =
      "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\\n-----END PRIVATE KEY-----\\n";

    const derivedWithTrailingNewline = getServerSecret();
    expect(derivedWithTrailingNewline).toBeTruthy();
    expect(derivedWithTrailingNewline).not.toContain("BEGIN PRIVATE KEY");

    process.env.GOOGLE_PRIVATE_KEY =
      '"-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\\n-----END PRIVATE KEY-----\\n"';
    expect(getServerSecret()).toBe(derivedWithTrailingNewline);

    process.env.GOOGLE_PRIVATE_KEY =
      "'-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\\n-----END PRIVATE KEY-----\\n'";
    expect(getServerSecret()).toBe(derivedWithTrailingNewline);

    process.env.GOOGLE_PRIVATE_KEY =
      "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\n-----END PRIVATE KEY-----";
    const derivedActualNewlines = getServerSecret();

    process.env.GOOGLE_PRIVATE_KEY =
      '"-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\\n-----END PRIVATE KEY-----"';
    expect(getServerSecret()).toBe(derivedActualNewlines);
  });

  it("returns deterministic dev fallback when neither env var is set or key is empty quotes", () => {
    delete process.env.APP_SECRET;
    delete process.env.GOOGLE_PRIVATE_KEY;

    const fallback1 = getServerSecret();
    const fallback2 = getServerSecret();
    expect(fallback1).toBeTruthy();
    expect(fallback1).toBe(fallback2);

    process.env.GOOGLE_PRIVATE_KEY = '""';
    expect(getServerSecret()).toBe(fallback1);
  });
});

describe("auth cookie helpers", () => {
  it("sets HTTP-only cookies and evaluates room/host access", () => {
    const roomId = "room-abc";
    expect(roomCookieName(roomId)).not.toBe(hostCookieName(roomId));

    const resRoom = NextResponse.json({ ok: true });
    setAccessCookie(resRoom, roomId, "room");
    const roomCookie = resRoom.cookies.get(roomCookieName(roomId));
    expect(roomCookie).toBeDefined();
    expect(roomCookie?.httpOnly).toBe(true);
    expect(roomCookie?.sameSite).toBe("lax");
    expect(roomCookie?.path).toBe("/");
    expect(roomCookie?.maxAge).toBe(30 * 24 * 60 * 60);

    const resHost = NextResponse.json({ ok: true });
    setAccessCookie(resHost, roomId, "host");
    const hostCookie = resHost.cookies.get(hostCookieName(roomId));
    expect(hostCookie).toBeDefined();

    // Unauthenticated request
    const noCookieReq = new NextRequest(`http://localhost/api/rooms/${roomId}`);
    expect(hasRoomOrHostAccess(noCookieReq, roomId, false)).toEqual({
      hasRoomAccess: true,
      isHost: false,
    });
    expect(hasRoomOrHostAccess(noCookieReq, roomId, true)).toEqual({
      hasRoomAccess: false,
      isHost: false,
    });

    // Room cookie request
    const roomCookieReq = new NextRequest(`http://localhost/api/rooms/${roomId}`, {
      headers: {
        cookie: `${roomCookieName(roomId)}=${roomCookie!.value}`,
      },
    });
    expect(hasRoomOrHostAccess(roomCookieReq, roomId, true)).toEqual({
      hasRoomAccess: true,
      isHost: false,
    });

    // Host cookie also grants room access
    const hostCookieReq = new NextRequest(`http://localhost/api/rooms/${roomId}`, {
      headers: {
        cookie: `${hostCookieName(roomId)}=${hostCookie!.value}`,
      },
    });
    expect(hasRoomOrHostAccess(hostCookieReq, roomId, true)).toEqual({
      hasRoomAccess: true,
      isHost: true,
    });

    // Tampered cookie is rejected
    const tamperedReq = new NextRequest(`http://localhost/api/rooms/${roomId}`, {
      headers: {
        cookie: `${hostCookieName(roomId)}=${hostCookie!.value}tampered`,
      },
    });
    expect(hasRoomOrHostAccess(tamperedReq, roomId, true)).toEqual({
      hasRoomAccess: false,
      isHost: false,
    });
  });
});
