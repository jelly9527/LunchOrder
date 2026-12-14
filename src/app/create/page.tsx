import type { Metadata } from "next";
import CreateRoomForm from "@/components/CreateRoomForm";

export const metadata: Metadata = {
  title: "我要開團｜公司訂午餐團購系統",
  description: "建立新的公司訂午餐團購房間，設定店家、收款方式與自訂點餐欄位",
};

export default function CreateRoomPage() {
  return <CreateRoomForm />;
}
