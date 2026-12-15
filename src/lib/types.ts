export type RoomStatus = "open" | "closed" | "archived";

export type CustomFieldType = "text" | "select";

export interface CustomFieldDef {
  id: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
}

export interface RoomRecord {
  roomId: string;
  hostNickname: string;
  orderDate: string;
  restaurantName: string;
  paymentMethod: string;
  menuNote: string;
  customFields: CustomFieldDef[];
  roomPasswordHash: string;
  hostCodeHash: string;
  status: RoomStatus;
  hostNotes: string;
  orderedGroups: Record<string, boolean>;
  createdAt: string;
  closedAt: string;
  archivedAt: string;
}

export type RoomPublic = Omit<RoomRecord, "roomPasswordHash" | "hostCodeHash"> & {
  hasPassword: boolean;
  itemCount?: number;
  participantCount?: number;
};

export interface OrderItemRecord {
  itemId: string;
  roomId: string;
  nickname: string;
  itemName: string;
  unitPrice: number;
  quantity: number;
  customValues: Record<string, string>;
  customValuesReadable: string;
  paidByJoiner: boolean;
  confirmedByHost: boolean;
  paidMethod: string;
  createdAt: string;
  updatedAt: string;
}

export interface MenuCatalogItem {
  restaurantName: string;
  itemName: string;
  unitPrice: number;
  lastOrderedAt: string;
}

export interface ItemSuggestion {
  itemName: string;
  unitPrice: number;
  source: "current" | "history";
}

export interface SummaryGroup {
  groupKey: string;
  itemName: string;
  unitPrice: number;
  customValues: Record<string, string>;
  customReadable: string;
  totalQuantity: number;
  subtotal: number;
  ordered: boolean;
  participants: Array<{ nickname: string; quantity: number }>;
}

export interface OrderSummary {
  groups: SummaryGroup[];
  totalQuantity: number;
  totalAmount: number;
  hostNotes: string;
}
