import {
  createHmac,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const HASH_KEY_LENGTH = 64;
const HOST_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DEV_FALLBACK_SECRET = "lunch-order-dev-fallback-secret";

/**
 * Normalizes a Service Account private key read from environment variables by
 * removing optional surrounding quotes and converting literal `\n` escapes to newlines.
 */
export function normalizePrivateKey(rawKey: string): string {
  let trimmed = rawKey.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1);
  }
  return trimmed.replace(/\\n/g, "\n");
}

/**
 * Returns the server-side HMAC signing secret.
 * Prefers `APP_SECRET`, falls back to an HMAC derived from `GOOGLE_PRIVATE_KEY`
 * (stripping optional surrounding quotes and normalizing literal `\n` escapes),
 * and uses a deterministic dev fallback if unset.
 */
export function getServerSecret(): string {
  const appSecret = process.env.APP_SECRET?.trim();
  if (appSecret) {
    return appSecret;
  }

  const rawPrivateKey = process.env.GOOGLE_PRIVATE_KEY ?? "";
  const normalizedKey = rawPrivateKey.trim()
    ? normalizePrivateKey(rawPrivateKey)
    : "";
  if (normalizedKey) {
    return createHmac("sha256", "lunch-order-server-secret")
      .update(normalizedKey)
      .digest("hex");
  }

  return DEV_FALLBACK_SECRET;
}

/**
 * Hashes a plain secret using scrypt with a 16-byte random salt (or provided salt).
 * Returns `""` when `plain` is `""`.
 */
export function hashSecret(plain: string, salt?: string): string {
  if (plain === "") {
    return "";
  }

  const effectiveSalt =
    salt && salt.length > 0 ? salt : randomBytes(16).toString("hex");
  const derivedHex = scryptSync(plain, effectiveSalt, HASH_KEY_LENGTH).toString(
    "hex",
  );
  return `${effectiveSalt}:${derivedHex}`;
}

/**
 * Verifies a plain secret against a `salt:hexHash` string using constant-time comparison.
 */
export function verifySecret(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash) {
    return false;
  }

  const parts = storedHash.split(":");
  if (parts.length !== 2) {
    return false;
  }

  const [salt, expectedHex] = parts;
  if (
    !salt ||
    !expectedHex ||
    expectedHex.length !== HASH_KEY_LENGTH * 2 ||
    !/^[0-9a-f]+$/i.test(expectedHex)
  ) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = scryptSync(plain, salt, HASH_KEY_LENGTH);
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Generates an unambiguous uppercase alphanumeric host code (excluding 0, O, 1, I).
 */
export function generateHostCode(length = 6): string {
  if (length <= 0) {
    return "";
  }

  let code = "";
  for (let i = 0; i < length; i += 1) {
    code += HOST_CODE_ALPHABET[randomInt(0, HOST_CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * Signs a base64url-encoded `{ roomId, role, exp }` (exp in ms) token with HMAC-SHA256.
 */
export function signAccessToken(
  payload: { roomId: string; role: "room" | "host"; exp: number },
  secret?: string,
): string {
  const signingSecret = secret ?? getServerSecret();
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", signingSecret)
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies a signed access token's HMAC signature, roomId, role, and millisecond expiration.
 */
export function verifyAccessToken(
  token: string,
  expectedRoomId: string,
  expectedRole: "room" | "host",
  secret?: string,
): boolean {
  if (!token || typeof token !== "string") {
    return false;
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return false;
  }

  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) {
    return false;
  }

  const signingSecret = secret ?? getServerSecret();
  const expectedSignature = createHmac("sha256", signingSecret)
    .update(encodedPayload)
    .digest("base64url");

  const actualSigBuf = Buffer.from(signature, "utf8");
  const expectedSigBuf = Buffer.from(expectedSignature, "utf8");
  if (
    actualSigBuf.length !== expectedSigBuf.length ||
    !timingSafeEqual(actualSigBuf, expectedSigBuf)
  ) {
    return false;
  }

  try {
    const json = Buffer.from(encodedPayload, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== "object" || parsed === null) {
      return false;
    }

    const candidate = parsed as Record<string, unknown>;
    return (
      candidate.roomId === expectedRoomId &&
      candidate.role === expectedRole &&
      typeof candidate.exp === "number" &&
      Number.isFinite(candidate.exp) &&
      candidate.exp > Date.now()
    );
  } catch {
    return false;
  }
}
