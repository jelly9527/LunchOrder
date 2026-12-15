import { NextResponse } from "next/server";
import { serverErrorResponse } from "@/lib/rooms-dto";
import { getRepository } from "@/lib/sheets/repository";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const repo = getRepository();
    const restaurants = await repo.listKnownRestaurants();
    return NextResponse.json({ restaurants }, { status: 200 });
  } catch (error) {
    return serverErrorResponse(error, "無法讀取歷史店家列表");
  }
}
