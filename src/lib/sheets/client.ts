import { google } from "googleapis";

/**
 * Abstraction over Google Sheets API v4 operations used by LunchOrderRepository.
 * Row numbers passed to `deleteRow` and encoded in A1 ranges are 1-based (row 1 is headers).
 */
export interface SheetsAdapter {
  getSheetTitles(): Promise<string[]>;
  createSheets(titles: string[]): Promise<void>;
  getValues(range: string): Promise<string[][]>;
  appendValues(range: string, values: string[][]): Promise<void>;
  updateValues(range: string, values: string[][]): Promise<void>;
  deleteRow(sheetTitle: string, rowNumber: number): Promise<void>;
}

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

  return {
    async getSheetTitles(): Promise<string[]> {
      const response = await sheets.spreadsheets.get({
        spreadsheetId,
        fields: "sheets.properties(title)",
      });
      return (response.data.sheets ?? [])
        .map((sheet) => sheet.properties?.title)
        .filter((title): title is string => Boolean(title));
    },

    async createSheets(titles: string[]): Promise<void> {
      if (titles.length === 0) return;

      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: titles.map((title) => ({
            addSheet: {
              properties: { title },
            },
          })),
        },
      });
    },

    async getValues(range: string): Promise<string[][]> {
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range,
      });
      return (response.data.values ?? []).map((row) =>
        row.map((cell) => (cell == null ? "" : String(cell))),
      );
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

      const meta = await sheets.spreadsheets.get({
        spreadsheetId,
        fields: "sheets.properties(sheetId,title)",
      });
      const target = (meta.data.sheets ?? []).find(
        (sheet) => sheet.properties?.title === sheetTitle,
      );
      const sheetId = target?.properties?.sheetId;
      if (sheetId === undefined || sheetId === null) {
        throw new Error(`找不到試算表分頁：${sheetTitle}`);
      }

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
    },
  };
}
