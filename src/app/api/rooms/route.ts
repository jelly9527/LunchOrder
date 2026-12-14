import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { setAccessCookie } from "@/lib/auth";
import { generateHostCode, hashSecret } from "@/lib/crypto";
import {
  hasRoomPassword,
  parseJsonObject,
  serverErrorResponse,
  toPublicRoom,
} from "@/lib/rooms-dto";
import { getRepository } from "@/lib/sheets/repository";
import type { CustomFieldDef, RoomRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

function readRequiredText(
  body: Record<string, unknown>,
  field: string,
  errorMessage: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const raw = body[field];
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: errorMessage };
  }
  return { ok: true, value: raw.trim() };
}

function parseCustomFieldsInput(
  raw: unknown,
): { ok: true; fields: CustomFieldDef[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, fields: [] };
  }

  if (!Array.isArray(raw)) {
    return { ok: false, error: "自訂欄位格式無效" };
  }

  const fields: CustomFieldDef[] = [];
  const seenLabels = new Set<string>();
  const seenIds = new Set<string>();
  let autoIdCounter = 1;

  for (const entry of raw) {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      if (typeof obj.id === "string" && obj.id.trim()) {
        const explicitId = obj.id.trim();
        if (seenIds.has(explicitId)) {
          return { ok: false, error: `自訂欄位識別碼不可重複：${explicitId}` };
        }
        seenIds.add(explicitId);
      }
    }
  }

  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { ok: false, error: "自訂欄位項目格式無效" };
    }

    const obj = entry as Record<string, unknown>;
    if (typeof obj.label !== "string" || !obj.label.trim()) {
      return { ok: false, error: "自訂欄位名稱不可為空" };
    }
    const label = obj.label.trim();

    if (seenLabels.has(label)) {
      return { ok: false, error: `自訂欄位名稱不可重複：${label}` };
    }
    seenLabels.add(label);

    if (obj.type !== "text" && obj.type !== "select") {
      return { ok: false, error: `「${label}」的自訂欄位類型無效` };
    }

    if (obj.required !== undefined && typeof obj.required !== "boolean") {
      return { ok: false, error: `「${label}」的必填設定格式無效` };
    }

    if (obj.id !== undefined && typeof obj.id !== "string") {
      return { ok: false, error: `「${label}」的識別碼格式無效` };
    }

    let id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id) {
      do {
        id = `field_${autoIdCounter}`;
        autoIdCounter += 1;
      } while (seenIds.has(id));
      seenIds.add(id);
    }

    let options: string[] = [];
    if (obj.type === "select") {
      if (!Array.isArray(obj.options)) {
        return { ok: false, error: `「${label}」下拉選單選項格式無效` };
      }
      if (obj.options.some((opt) => typeof opt !== "string")) {
        return { ok: false, error: `「${label}」下拉選單選項須為文字` };
      }
      const dedupedOptions = Array.from(
        new Set(
          (obj.options as string[])
            .map((opt) => opt.trim())
            .filter(Boolean),
        ),
      );
      if (dedupedOptions.length === 0) {
        return {
          ok: false,
          error: `「${label}」下拉選單至少需要一個選項`,
        };
      }
      options = dedupedOptions;
    } else if (obj.options !== undefined && !Array.isArray(obj.options)) {
      return { ok: false, error: `「${label}」選項格式無效` };
    }

    fields.push({
      id,
      label,
      type: obj.type,
      options,
      required: Boolean(obj.required),
    });
  }

  return { ok: true, fields };
}

export async function GET(): Promise<NextResponse> {
  try {
    const repo = getRepository();
    const activeRooms = await repo.listActiveRooms();
    const rooms = activeRooms.map(({ room, itemCount, participantCount }) =>
      toPublicRoom(room, {
        itemCount,
        participantCount,
        redactDetails: hasRoomPassword(room),
      }),
    );
    return NextResponse.json({ rooms }, { status: 200 });
  } catch (error) {
    return serverErrorResponse(error, "無法取得開團清單");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const parsedBody = await parseJsonObject(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }
  const body = parsedBody.data;

  const hostNickname = readRequiredText(
    body,
    "hostNickname",
    "請填寫團主暱稱",
  );
  if (!hostNickname.ok) {
    return NextResponse.json({ error: hostNickname.error }, { status: 400 });
  }

  const orderDate = readRequiredText(body, "orderDate", "請填寫訂餐日期");
  if (!orderDate.ok) {
    return NextResponse.json({ error: orderDate.error }, { status: 400 });
  }

  const restaurantName = readRequiredText(
    body,
    "restaurantName",
    "請填寫店家名稱",
  );
  if (!restaurantName.ok) {
    return NextResponse.json({ error: restaurantName.error }, { status: 400 });
  }

  const paymentMethod = readRequiredText(
    body,
    "paymentMethod",
    "請填寫收款方式",
  );
  if (!paymentMethod.ok) {
    return NextResponse.json({ error: paymentMethod.error }, { status: 400 });
  }

  if (
    body.menuNote !== undefined &&
    body.menuNote !== null &&
    typeof body.menuNote !== "string"
  ) {
    return NextResponse.json(
      { error: "菜單備註格式無效" },
      { status: 400 },
    );
  }
  const menuNote = typeof body.menuNote === "string" ? body.menuNote.trim() : "";

  const rawPassword =
    body.roomPassword !== undefined ? body.roomPassword : body.password;
  if (
    rawPassword !== undefined &&
    rawPassword !== null &&
    typeof rawPassword !== "string"
  ) {
    return NextResponse.json(
      { error: "房間密碼格式無效" },
      { status: 400 },
    );
  }
  const normalizedPassword =
    typeof rawPassword === "string" && rawPassword.trim() !== ""
      ? rawPassword
      : "";

  const customFieldsResult = parseCustomFieldsInput(body.customFields);
  if (!customFieldsResult.ok) {
    return NextResponse.json(
      { error: customFieldsResult.error },
      { status: 400 },
    );
  }

  try {
    const repo = getRepository();
    const roomId = randomBytes(5).toString("hex");
    const hostCode = generateHostCode();
    const now = new Date().toISOString();

    const newRoom: RoomRecord = {
      roomId,
      hostNickname: hostNickname.value,
      orderDate: orderDate.value,
      restaurantName: restaurantName.value,
      paymentMethod: paymentMethod.value,
      menuNote,
      customFields: customFieldsResult.fields,
      roomPasswordHash: hashSecret(normalizedPassword),
      hostCodeHash: hashSecret(hostCode),
      status: "open",
      hostNotes: "",
      orderedGroups: {},
      createdAt: now,
      closedAt: "",
      archivedAt: "",
    };

    const created = await repo.createRoom(newRoom);
    const response = NextResponse.json(
      {
        room: toPublicRoom(created),
        hostCode,
      },
      { status: 201 },
    );
    setAccessCookie(response, created.roomId, "host");
    return response;
  } catch (error) {
    return serverErrorResponse(error, "建立開團失敗");
  }
}
