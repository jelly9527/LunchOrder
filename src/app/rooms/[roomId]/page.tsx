import type { Metadata } from "next";
import RoomClient from "@/components/RoomClient";

export const metadata: Metadata = {
  title: "點餐房間｜公司訂午餐團購系統",
  description: "查看團購菜單、填寫點餐明細與對帳付款狀態",
};

export default async function RoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const { roomId } = await params;
  return <RoomClient roomId={roomId} />;
}
