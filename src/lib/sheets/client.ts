import { google } from "googleapis";
import { normalizePrivateKey } from "@/lib/crypto";

export { normalizePrivateKey };

/**
 * Abstraction over Google Sheets API v4 operations used by LunchOrderRepository.
 * Row numbers passed to `deleteRow` and encoded in A1 ranges are 1-based (row 1 is headers).
 */
export interface SheetsAdapter {
  getSheetTitles(): Promise<string[]>;
  createSheets(titles: string[]): Promise<void>;
  getValues(range: string): Promise<string[][]>;
  batchGetValues?(ranges: string[]): Promise<Record<string, string[][]>>;
  appendValues(range: string, values: string[][]): Promise<void>;
  updateValues(range: string, values: string[][]): Promise<void>;
  deleteRow(sheetTitle: string, rowNumber: number): Promise<void>;
}

/**
 * Creates a live Google Sheets v4 adapter authenticated via a Service Account JWT.
 * Throws a Traditional Chinese error if required environment variables are missing.
 */
export function createGoogleSheetsAdapter(): SheetsAdapter {
  const spreadsheetId = process.env.GOOGLE_SHEET_ID?.trim() ?? "";
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() ?? "";
  const rawKey = process.env.GOOGLE_PRIVATE_KEY ?? "";
  const key = rawKey.trim() ? normalizePrivateKey(rawKey) : "";

  const missing: string[] = [];
  if (!spreadsheetId) missing.push("GOOGLE_SHEET_ID");
  if (!email) missing.push("GOOGLE_SERVICE_ACCOUNT_EMAIL");
  if (!key) missing.push("GOOGLE_PRIVATE_KEY");

  if (missing.length > 0) {
    throw new Error(
      `缺少 Google Sheets 環境變數設定：${missing.join("、")}。請確認 .env.local 或部署環境變數是否已正確填入。`,
    );
  }

  const auth = new google.auth.JWT({
    email,
    key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  const sheets = google.sheets({ version: "v4", auth });
  const sheetIdCache = new Map<string, number>();

  const normalizeRows = (values?: unknown[][] | null): string[][] =>
    (values ?? []).map((row) =>
      row.map((cell) => (cell == null ? "" : String(cell))),
    );

  return {
    async getSheetTitles(): Promise<string[]> {
      const response = await sheets.spreadsheets.get({
        spreadsheetId,
        fields: "sheets.properties(sheetId,title)",
      });
      const titles: string[] = [];
      for (const sheet of response.data.sheets ?? []) {
        const title = sheet.properties?.title;
        const sheetId = sheet.properties?.sheetId;
        if (title) {
          titles.push(title);
          if (sheetId !== undefined && sheetId !== null) {
            sheetIdCache.set(title, sheetId);
          }
        }
      }
      return titles;
    },

    async createSheets(titles: string[]): Promise<void> {
      if (titles.length === 0) return;

      const response = await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: titles.map((title) => ({
            addSheet: {
              properties: { title },
            },
          })),
        },
      });
      for (const reply of response.data.replies ?? []) {
        const props = reply.addSheet?.properties;
        if (props?.title && props.sheetId !== undefined && props.sheetId !== null) {
          sheetIdCache.set(props.title, props.sheetId);
        }
      }
    },

    async getValues(range: string): Promise<string[][]> {
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range,
      });
      return normalizeRows(response.data.values);
    },

    async batchGetValues(ranges: string[]): Promise<Record<string, string[][]>> {
      const result: Record<string, string[][]> = {};
      if (ranges.length === 0) return result;

      const response = await sheets.spreadsheets.values.batchGet({
        spreadsheetId,
        ranges,
      });
      const valueRanges = response.data.valueRanges ?? [];
      for (let index = 0; index < ranges.length; index += 1) {
        result[ranges[index]] = normalizeRows(valueRanges[index]?.values);
      }
      return result;
    },

    async appendValues(range: string, values: string[][]): Promise<void> {
      if (values.length === 0) return;

      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range,
        valueInputOption: "RAW",
        insertDataOption: "INSERT_ROWS",
        requestBody: { values },
      });
    },

    async updateValues(range: string, values: string[][]): Promise<void> {
      if (values.length === 0) return;

      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range,
        valueInputOption: "RAW",
        requestBody: { values },
      });
    },

    async deleteRow(sheetTitle: string, rowNumber: number): Promise<void> {
      if (!Number.isInteger(rowNumber) || rowNumber < 1) {
        throw new Error(`無效的試算表列號：${rowNumber}`);
      }

      let sheetId = sheetIdCache.get(sheetTitle);
      if (sheetId === undefined) {
        const meta = await sheets.spreadsheets.get({
          spreadsheetId,
          fields: "sheets.properties(sheetId,title)",
        });
        for (const sheet of meta.data.sheets ?? []) {
          const title = sheet.properties?.title;
          const id = sheet.properties?.sheetId;
          if (title && id !== undefined && id !== null) {
            sheetIdCache.set(title, id);
          }
        }
        sheetId = sheetIdCache.get(sheetTitle);
      }

      if (sheetId === undefined) {
        throw new Error(`找不到試算表分頁：${sheetTitle}`);
      }

      try {
        await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: {
            requests: [
              {
                deleteDimension: {
                  range: {
                    sheetId,
                    dimension: "ROWS",
                    startIndex: rowNumber - 1,
                    endIndex: rowNumber,
                  },
                },
              },
            ],
          },
        });
      } catch (err) {
        sheetIdCache.delete(sheetTitle);
        throw err;
      }
    },
  };
}
