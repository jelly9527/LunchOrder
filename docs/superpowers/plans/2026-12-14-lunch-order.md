# Lunch Order Web App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Traditional Chinese (`zh-TW`) company lunch group-ordering Next.js web application deployable on personal Vercel and backed by a personal Google Sheet (`Rooms`, `OrderItems`, `MenuCatalog`).

**Architecture:** A Next.js App Router full-stack TypeScript application where React Client/Server pages call Next.js Route Handlers, and Route Handlers authenticate room/host/joiner actions via HTTP-only HMAC-signed cookies and read/write Google Sheets via `googleapis` Service Account credentials. Business rules (password hashing, deterministic order grouping, `MenuCatalog` deduplication, and sheet row resolution by ID) live in pure testable modules under `src/lib/`.

**Tech Stack:** Next.js 15 (App Router, TypeScript), Tailwind CSS v4, `googleapis` (Google Sheets API v4), Vitest, Node.js 22 (`~/.nvm/versions/node/v22.22.1/bin`).

**Spec:** [2026-12-14-lunch-order-design.md](file:///Users/yfli2/Documents/workspace/LunchOrder/docs/superpowers/specs/2026-12-14-lunch-order-design.md)

## Global Constraints

- Hosting: Personal Vercel (Next.js App Router Full-Stack, Hobby-tier compatible).
- Database: Personal Google Sheet via Google Sheets API v4 (`googleapis`) with Service Account credentials (`GOOGLE_SHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`).
- Security: Never use `NEXT_PUBLIC_*` for secrets or credentials; never return `room_password_hash` or `host_code_hash` in API responses; verify all host-only mutations server-side (`403 Forbidden` when unauthorized).
- Locale & Timezone: All UI copy in Traditional Chinese (`zh-TW`); default order date uses `Asia/Taipei` (UTC+8).
- Sheet Mutation Safety: Never pass Google Sheet row indices from client; always resolve live row index by `room_id` / `item_id` / `(restaurant_name, item_name)` on the server before updating or deleting.
- Soft-Delete & Catalog Independence: Host "刪除本開團" only sets `status = 'archived'` and `archived_at` (never deletes sheet rows); `MenuCatalog` is independent of `Rooms` and `OrderItems` so manual cleanup of `Rooms`/`OrderItems` preserves historical restaurant items.
- Node Runtime: Local shell defaults to Node 8; prefix all `npm`/`npx` commands with `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH"` (and include `.nvmrc` with `22`).

## Review Focus

- **Custom field key-order/whitespace variance**: Two items with identical dish, price, and custom values written with different key orders (`{ a: "要", b: "小辣" }` vs `{ b: "小辣", a: "要" }`) or extra whitespace must merge into one `SummaryGroup` in `buildOrderSummary`. (Pinned in Task 3)
- **Closed-room authorization boundary**: When `status === 'closed'`, a joiner gets `403` on add/edit/delete item, can still toggle `paid_by_joiner` on their own `nickname` row, and gets `403` on `confirmed_by_host`. (Pinned in Task 6)
- **Archive guard & soft-delete filtering**: Archiving (`DELETE /api/rooms/[roomId]`) an `open` room fails with `400`; archived rooms are excluded from `listActiveRooms` while keeping rows in `Rooms`, `OrderItems`, and `MenuCatalog`. (Pinned in Task 4 & Task 5)
- **Shifted-row ID resolution & case/whitespace-insensitive catalog upsert**: Deleting or updating after another row is removed resolves the current row index by ID; `upsertMenuCatalogItem` treats `" 八方雲集 "` and `"八方雲集"` as the same restaurant. (Pinned in Task 4)
- **Malformed JSON, tampered cookies, and escaped `GOOGLE_PRIVATE_KEY`**: Corrupt JSON cells in Google Sheets fall back safely without 500 errors, tampered HMAC cookies return `null`/unauthorized, and `GOOGLE_PRIVATE_KEY` with literal `\n` parses cleanly. (Pinned in Task 2 & Task 4)

---

## File Structure

- `.nvmrc`, `.gitignore`, `.env.example`, `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `README.md` — Project config, environment template, and Vercel/Google Sheet setup guide.
- `src/lib/types.ts` — Core TypeScript interfaces (`RoomStatus`, `CustomFieldDef`, `RoomRecord`, `RoomPublic`, `OrderItemRecord`, `MenuCatalogItem`, `SummaryGroup`, `OrderSummary`).
- `src/lib/crypto.ts` — `hashSecret`, `verifySecret`, `generateHostCode`, `signAccessToken`, `verifyAccessToken`.
- `src/lib/auth.ts` — Cookie read/write helpers (`getRoomAuthCookie`, `setRoomAuthCookie`, `getHostAuthCookie`, `setHostAuthCookie`) for Next.js Route Handlers.
- `src/lib/summary.ts` — `normalizeCustomValues`, `validateCustomValues`, `formatCustomValuesReadable`, `buildGroupKey`, `buildOrderSummary`, `formatSummaryText`.
- `src/lib/catalog.ts` — `normalizeLookupKey`, `buildItemSuggestions`, `todayInTaipei`.
- `src/lib/sheets/client.ts` — Google Sheets API v4 client factory (`createSheetsAdapter`) and `SheetsAdapter` interface for dependency injection/testing.
- `src/lib/sheets/schema.ts` — Sheet tab names, header definitions, row mappers, safe JSON parsers, and `ensureSheetStructure`.
- `src/lib/sheets/repository.ts` — `LunchOrderRepository` encapsulating all CRUD, ID-based row lookup, `MenuCatalog` upsert, and soft-delete queries.
- `src/app/api/rooms/route.ts` — `GET /api/rooms`, `POST /api/rooms`.
- `src/app/api/rooms/[roomId]/route.ts` — `GET`, `PATCH`, `DELETE /api/rooms/[roomId]`.
- `src/app/api/rooms/[roomId]/verify-room/route.ts` — `POST /api/rooms/[roomId]/verify-room`.
- `src/app/api/rooms/[roomId]/verify-host/route.ts` — `POST /api/rooms/[roomId]/verify-host`.
- `src/app/api/rooms/[roomId]/items/route.ts` — `POST /api/rooms/[roomId]/items`.
- `src/app/api/rooms/[roomId]/items/[itemId]/route.ts` — `PATCH`, `DELETE /api/rooms/[roomId]/items/[itemId]`.
- `src/app/layout.tsx`, `src/app/globals.css` — Root layout (`zh-TW`) and Tailwind v4 styling.
- `src/app/page.tsx`, `src/components/HomeClient.tsx` — Home page & active group order cards.
- `src/app/create/page.tsx`, `src/components/CreateRoomForm.tsx` — Create group order form, dynamic custom fields builder, and generated `hostCode` display.
- `src/app/rooms/[roomId]/page.tsx`, `src/components/RoomClient.tsx`, `src/components/OrderSummaryModal.tsx` — Room gates (password + nickname), host verification modal, order form with dual-source item dropdown, order & payment list, and closed-order summary panel.

---

### Task 1: Project Scaffold, Git Init, Config & Shared Types

**Files:**
- Create: `.nvmrc`, `.gitignore`, `.env.example`, `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `src/app/globals.css`, `src/app/layout.tsx`, `src/lib/types.ts`

**Interfaces:**
- Produces: `src/lib/types.ts` exporting `RoomStatus`, `CustomFieldType`, `CustomFieldDef`, `RoomRecord`, `RoomPublic`, `OrderItemRecord`, `MenuCatalogItem`, `ItemSuggestion`, `SummaryGroup`, `OrderSummary`.

- [ ] **Step 1: Initialize git repo and write configuration files**

Create `.nvmrc` (`22`), `.gitignore` (ignoring `node_modules/`, `.next/`, `.env*.local`, `.vercel/`), `.env.example` (documenting `GOOGLE_SHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, optional `APP_SECRET`), `package.json` (Next 15, React 19, `googleapis`, `lucide-react`, TypeScript, Tailwind CSS v4, `@tailwindcss/postcss`, `vitest`, `@vitejs/plugin-react` — with `"engines": { "node": ">=20" }`), `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `src/app/globals.css`, and `src/app/layout.tsx` (`lang="zh-TW"`).

- [ ] **Step 2: Install dependencies and verify Node 22 + Vitest run**

Run:
```bash
export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH"
git init
npm install
npx vitest --version
```
Expected: `vitest/x.x.x` printed without errors.

- [ ] **Step 3: Write `src/lib/types.ts` with all domain interfaces**

Define exact types matching the spec:
- `RoomStatus = "open" | "closed" | "archived"`
- `CustomFieldDef = { id: string; label: string; type: "text" | "select"; options: string[]; required: boolean }`
- `RoomRecord` (all 15 `Rooms` columns from spec)
- `RoomPublic` (omits `roomPasswordHash` and `hostCodeHash`, includes `hasPassword: boolean`, `itemCount?: number`, `participantCount?: number`)
- `OrderItemRecord` (all 12 `OrderItems` columns from spec)
- `MenuCatalogItem` (`restaurantName`, `itemName`, `unitPrice`, `lastOrderedAt`)
- `ItemSuggestion` (`itemName`, `unitPrice`, `source: "current" | "history"`)
- `SummaryGroup` (`groupKey`, `itemName`, `unitPrice`, `customValues: Record<string, string>`, `customReadable: string`, `totalQuantity: number`, `subtotal: number`, `ordered: boolean`, `participants: Array<{ nickname: string; quantity: number }>`)
- `OrderSummary` (`groups: SummaryGroup[]`, `totalQuantity: number`, `totalAmount: number`, `hostNotes: string`)

- [ ] **Step 4: Verify TypeScript compiles cleanly**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx tsc --noEmit`
Expected: Exit code 0.

- [ ] **Step 5: Commit**

```bash
git add .nvmrc .gitignore .env.example package.json package-lock.json tsconfig.json next.config.ts postcss.config.mjs vitest.config.ts src/app/globals.css src/app/layout.tsx src/lib/types.ts docs/
git commit -m "chore: scaffold Next.js project and core domain types"
```

---

### Task 2: Crypto, Password Hashing & Cookie Token Helpers

**Files:**
- Create: `src/lib/crypto.ts`, `src/lib/auth.ts`
- Test: `tests/lib/crypto.test.ts`

**Interfaces:**
- Consumes: `process.env.APP_SECRET`, `process.env.GOOGLE_PRIVATE_KEY`
- Produces:
  - `src/lib/crypto.ts`:
    - `hashSecret(plain: string, salt?: string): string` (returns `salt:hexHash`, empty string if `plain === ""`)
    - `verifySecret(plain: string, storedHash: string): boolean` (constant-time `crypto.timingSafeEqual`)
    - `generateHostCode(length?: number): string` (default 6 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` — no `0/O/1/I`)
    - `signAccessToken(payload: { roomId: string; role: "room" | "host"; exp: number }, secret?: string): string`
    - `verifyAccessToken(token: string, expectedRoomId: string, expectedRole: "room" | "host", secret?: string): boolean`
    - `getServerSecret(): string` (uses `APP_SECRET` or HMAC fallback from `GOOGLE_PRIVATE_KEY` or dev fallback)
  - `src/lib/auth.ts`:
    - `roomCookieName(roomId: string): string`
    - `hostCookieName(roomId: string): string`
    - `setAccessCookie(response: NextResponse, roomId: string, role: "room" | "host"): void`
    - `hasRoomOrHostAccess(request: NextRequest, roomId: string, requiresRoomPassword: boolean): { hasRoomAccess: boolean; isHost: boolean }`

- [ ] **Step 1: Write failing tests in `tests/lib/crypto.test.ts`**

Test cases:
1. `hashSecret` & `verifySecret` return `true` for matching secret, `false` for wrong secret or malformed hash, and empty string hashes to `""`.
2. `generateHostCode` produces 6 characters avoiding `0`, `O`, `1`, `I`.
3. `signAccessToken` & `verifyAccessToken` validate matching `roomId` and `role`, reject mismatched `roomId`, mismatched `role`, expired `exp`, and tampered signatures (Review Focus: tampered cookie returns `false`).
4. `getServerSecret` handles `GOOGLE_PRIVATE_KEY` containing literal `\\n` without throwing.

- [ ] **Step 2: Run test to verify it fails**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/lib/crypto.test.ts`
Expected: FAIL because `src/lib/crypto.ts` does not exist.

- [ ] **Step 3: Implement `src/lib/crypto.ts` and `src/lib/auth.ts`**

Use Node `crypto` (`scryptSync` or `createHmac("sha256", ...)` with per-secret 16-byte random salt, `timingSafeEqual`, base64url HMAC token encoding). Set HTTP-only, `sameSite: "lax"`, `path: "/"`, `secure: process.env.NODE_ENV === "production"`, 30-day maxAge on cookies in `src/lib/auth.ts`. Note that a valid `host` cookie also grants `hasRoomAccess: true`.

- [ ] **Step 4: Run tests to verify pass**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/lib/crypto.test.ts`
Expected: PASS (all cases green).

- [ ] **Step 5: Commit**

```bash
git add src/lib/crypto.ts src/lib/auth.ts tests/lib/crypto.test.ts
git commit -m "feat: add secret hashing, host code generation, and HMAC cookie auth"
```

---

### Task 3: Summary Grouping, Custom Field Validation & Catalog Suggestions

**Files:**
- Create: `src/lib/summary.ts`, `src/lib/catalog.ts`
- Test: `tests/lib/summary.test.ts`, `tests/lib/catalog.test.ts`

**Interfaces:**
- Consumes: `src/lib/types.ts`
- Produces:
  - `src/lib/summary.ts`:
    - `validateAndNormalizeCustomValues(fields: CustomFieldDef[], input: Record<string, string>): { ok: true; values: Record<string, string>; readable: string } | { ok: false; error: string }`
    - `buildGroupKey(itemName: string, unitPrice: number, customValues: Record<string, string>): string`
    - `buildOrderSummary(items: OrderItemRecord[], fields: CustomFieldDef[], orderedGroups: Record<string, boolean>, hostNotes: string): OrderSummary`
    - `formatSummaryText(room: Pick<RoomPublic, "restaurantName" | "orderDate" | "hostNickname">, summary: OrderSummary): string`
  - `src/lib/catalog.ts`:
    - `normalizeLookupKey(value: string): string` (`trim().toLowerCase()`)
    - `todayInTaipei(): string` (`YYYY-MM-DD` in `Asia/Taipei`)
    - `buildItemSuggestions(currentItems: OrderItemRecord[], catalogItems: MenuCatalogItem[]): ItemSuggestion[]`

- [ ] **Step 1: Write failing tests in `tests/lib/summary.test.ts` and `tests/lib/catalog.test.ts`**

Test cases for `summary.test.ts`:
1. `validateAndNormalizeCustomValues` enforces required fields, validates `select` options, trims values, and builds readable text (`胡椒鹽: 要 / 辣度: 小辣`).
2. `buildOrderSummary` merges items with identical `itemName` (trimmed), `unitPrice`, and `customValues` **even when object key insertion order or extra whitespace differs** (Review Focus #1).
3. `buildOrderSummary` keeps items with different custom values (e.g. `胡椒鹽: 要` vs `胡椒鹽: 不要`) in separate groups, calculates `totalQuantity` and `totalAmount`, maps `ordered` from `orderedGroups`, and aggregates same-nickname quantities inside `participants`.
4. `formatSummaryText` formats a clean Traditional Chinese copyable order summary including restaurant, date, grouped items, grand total, and host notes.

Test cases for `catalog.test.ts`:
1. `normalizeLookupKey` trims and lowercases (`"  八方雲集 "` === `"八方雲集"`).
2. `buildItemSuggestions` lists current room items first (`source: "current"`), deduplicates identical `(normalized itemName, unitPrice)` within current items, and appends historical `MenuCatalog` items (`source: "history"`) excluding any `(normalized itemName, unitPrice)` already in current room items.

- [ ] **Step 2: Run tests to verify failure**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/lib/summary.test.ts tests/lib/catalog.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/summary.ts` and `src/lib/catalog.ts`**

Implement `buildGroupKey` using sorted `[key, value.trim()]` pairs keyed by field label/id so JSON key order never splits identical items. Use `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" })` in `todayInTaipei()`.

- [ ] **Step 4: Run tests to verify pass**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/lib/summary.test.ts tests/lib/catalog.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/summary.ts src/lib/catalog.ts tests/lib/summary.test.ts tests/lib/catalog.test.ts
git commit -m "feat: add order summary grouping, custom field validation, and catalog helpers"
```

---

### Task 4: Google Sheets Schema & Repository

**Files:**
- Create: `src/lib/sheets/client.ts`, `src/lib/sheets/schema.ts`, `src/lib/sheets/repository.ts`
- Test: `tests/lib/sheets-repository.test.ts`

**Interfaces:**
- Consumes: `googleapis`, `src/lib/types.ts`, `src/lib/catalog.ts`
- Produces:
  - `src/lib/sheets/client.ts`: `SheetsAdapter` interface (`getSheetTitles`, `createSheets`, `getValues`, `appendValues`, `updateValues`, `deleteRow`), `createGoogleSheetsAdapter(): SheetsAdapter` (handles `GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n")`).
  - `src/lib/sheets/schema.ts`: `SHEET_TABS` (`Rooms`, `OrderItems`, `MenuCatalog`), `ROOM_HEADERS`, `ORDER_ITEM_HEADERS`, `MENU_CATALOG_HEADERS`, row serialize/parse functions with safe JSON fallback (`safeJsonParse`).
  - `src/lib/sheets/repository.ts`: `LunchOrderRepository(adapter: SheetsAdapter)` with methods:
    - `ensureInitialized(): Promise<void>`
    - `listActiveRooms(): Promise<Array<{ room: RoomRecord; itemCount: number; participantCount: number }>>`
    - `getRoomById(roomId: string): Promise<RoomRecord | null>`
    - `createRoom(room: RoomRecord): Promise<RoomRecord>`
    - `updateRoom(roomId: string, updater: (current: RoomRecord) => RoomRecord): Promise<RoomRecord | null>`
    - `listOrderItemsByRoom(roomId: string): Promise<OrderItemRecord[]>`
    - `getOrderItemById(roomId: string, itemId: string): Promise<OrderItemRecord | null>`
    - `addOrderItem(item: OrderItemRecord, restaurantName: string): Promise<OrderItemRecord>`
    - `updateOrderItem(roomId: string, itemId: string, restaurantName: string, updater: (current: OrderItemRecord) => OrderItemRecord): Promise<OrderItemRecord | null>`
    - `deleteOrderItem(roomId: string, itemId: string): Promise<boolean>`
    - `listMenuCatalogByRestaurant(restaurantName: string): Promise<MenuCatalogItem[]>`
    - `upsertMenuCatalogItem(restaurantName: string, itemName: string, unitPrice: number, timestamp: string): Promise<void>`

- [ ] **Step 1: Write failing tests in `tests/lib/sheets-repository.test.ts`**

Build an in-memory `FakeSheetsAdapter` implementing `SheetsAdapter` and test:
1. `ensureInitialized` creates missing `Rooms`, `OrderItems`, `MenuCatalog` tabs and writes header rows on an empty spreadsheet, and is idempotent on subsequent calls.
2. `listActiveRooms` returns `open` and `closed` rooms (sorted newest first) with accurate `itemCount` (sum of `quantity`) and `participantCount` (unique trimmed nicknames), and excludes `archived` rooms (Review Focus #3).
3. Updating and deleting an `OrderItem` after an earlier row was deleted from the sheet resolves the shifted live row index by `item_id` (Review Focus #4).
4. `upsertMenuCatalogItem` matches `(restaurantName, itemName)` case-insensitively/trimmed (e.g. `" 八方雲集 "` updates `"八方雲集"` row instead of creating duplicates) and updates `unitPrice` + `lastOrderedAt` (Review Focus #4).
5. Corrupt JSON in `custom_fields_json` / `ordered_groups_json` / `custom_values_json` parses to safe defaults (`[]` / `{}`) without throwing (Review Focus #5).

- [ ] **Step 2: Run test to verify failure**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/lib/sheets-repository.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `client.ts`, `schema.ts`, and `repository.ts`**

Implement `createGoogleSheetsAdapter()` using `google.auth.JWT` (`email`, `key.replace(/\\n/g, "\n")`, scopes `["https://www.googleapis.com/auth/spreadsheets"]`) and `google.sheets({ version: "v4", auth })`. Implement `deleteRow` via `spreadsheets.batchUpdate` (`deleteDimension`). Provide a singleton getter `getRepository()` in `repository.ts`.

- [ ] **Step 4: Run test to verify pass**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/lib/sheets-repository.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sheets/ tests/lib/sheets-repository.test.ts
git commit -m "feat: implement Google Sheets schema, adapter, and repository"
```

---

### Task 5: Rooms API Route Handlers (Create, List, Detail, Verify, Close, Archive)

**Files:**
- Create: `src/app/api/rooms/route.ts`, `src/app/api/rooms/[roomId]/route.ts`, `src/app/api/rooms/[roomId]/verify-room/route.ts`, `src/app/api/rooms/[roomId]/verify-host/route.ts`
- Test: `tests/api/rooms.test.ts`

**Interfaces:**
- Consumes: `src/lib/sheets/repository.ts`, `src/lib/crypto.ts`, `src/lib/auth.ts`, `src/lib/summary.ts`, `src/lib/catalog.ts`
- Produces:
  - `GET /api/rooms` -> `{ rooms: RoomPublic[] }`
  - `POST /api/rooms` -> `{ room: RoomPublic, hostCode: string }` (sets host cookie; validates required `hostNickname`, `orderDate`, `restaurantName`, `paymentMethod`, and custom fields)
  - `GET /api/rooms/[roomId]` -> `{ room: RoomPublic, access: { hasRoomAccess: boolean, isHost: boolean }, items?: OrderItemRecord[], suggestions?: ItemSuggestion[] }` (`items` and `suggestions` omitted when locked and `!hasRoomAccess`)
  - `PATCH /api/rooms/[roomId]` -> host-only (`403` otherwise): handles `{ action: "close" }` or `{ action: "updateMeta", hostNotes?: string, orderedGroups?: Record<string, boolean> }`
  - `DELETE /api/rooms/[roomId]` -> host-only (`403` otherwise) and closed-only (`400` if `status !== "closed"`): sets `status = "archived"`, `archivedAt`
  - `POST /api/rooms/[roomId]/verify-room` -> verifies `{ password }`, sets room cookie
  - `POST /api/rooms/[roomId]/verify-host` -> verifies `{ hostCode }`, sets host cookie

- [ ] **Step 1: Write failing tests in `tests/api/rooms.test.ts`**

Using mocked `getRepository()` with an in-memory `FakeSheetsAdapter`, test:
1. `POST /api/rooms` validates required fields (`400` if missing `hostNickname` or `restaurantName`), returns `hostCode`, sets host cookie, and never exposes `roomPasswordHash` or `hostCodeHash` in response.
2. `GET /api/rooms/[roomId]` hides `items` and `suggestions` when room has password and request lacks valid cookie, and returns them once `POST verify-room` cookie is present.
3. `PATCH /api/rooms/[roomId]` returns `403` without host cookie, and succeeds (`status -> "closed"`, updates `hostNotes` / `orderedGroups`) with valid host cookie or after `POST verify-host`.
4. `DELETE /api/rooms/[roomId]` returns `403` without host cookie, returns `400` when room is still `"open"` (Review Focus #3), and archives (`status -> "archived"`) when `"closed"`.

- [ ] **Step 2: Run test to verify failure**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/api/rooms.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement all four room API route handlers**

Export a helper `toPublicRoom(room: RoomRecord, counts?: { itemCount: number; participantCount: number }): RoomPublic` in `src/lib/types.ts` or `src/lib/rooms-dto.ts` so every route strips password/host hashes consistently.

- [ ] **Step 4: Run test to verify pass**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/api/rooms.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/rooms/ tests/api/rooms.test.ts
git commit -m "feat: add room CRUD, password verification, close, and archive APIs"
```

---

### Task 6: OrderItems API Route Handlers (Add, Edit, Delete, Payment Toggles)

**Files:**
- Create: `src/app/api/rooms/[roomId]/items/route.ts`, `src/app/api/rooms/[roomId]/items/[itemId]/route.ts`
- Test: `tests/api/items.test.ts`

**Interfaces:**
- Consumes: `src/lib/sheets/repository.ts`, `src/lib/auth.ts`, `src/lib/summary.ts`
- Produces:
  - `POST /api/rooms/[roomId]/items` -> body `{ nickname, itemName, unitPrice, quantity, customValues }` -> creates item & upserts `MenuCatalog`. Allowed for room-verified joiners when `open`, and for host when `open` or `closed`.
  - `PATCH /api/rooms/[roomId]/items/[itemId]` -> body `{ actorNickname?, itemName?, unitPrice?, quantity?, customValues?, paidByJoiner?, confirmedByHost? }`:
    - Editing `itemName`/`unitPrice`/`quantity`/`customValues`/`nickname`: allowed for owner (`actorNickname === item.nickname`) when `open`, or host anytime (`open`/`closed`); `403` for non-host when `closed`.
    - Toggling `paidByJoiner`: allowed for owner (`actorNickname === item.nickname`) or host in both `open` and `closed`.
    - Toggling `confirmedByHost`: host-only (`403` otherwise) in both `open` and `closed`.
  - `DELETE /api/rooms/[roomId]/items/[itemId]?actorNickname=...` -> allowed for owner when `open`, or host anytime (`403` for non-host when `closed`).

- [ ] **Step 1: Write failing tests in `tests/api/items.test.ts`**

Test cases (including Review Focus #2):
1. `POST /api/rooms/[roomId]/items` requires room access (`403` if password-locked without cookie), validates `unitPrice >= 0` and integer `quantity >= 1`, validates required custom fields, creates item, and writes into `MenuCatalog`.
2. When `room.status === "closed"`, non-host `POST` item, `PATCH` item details, and `DELETE` item all return `403`, while verified host succeeds on all three.
3. When `room.status === "closed"`, joiner with matching `actorNickname` CAN `PATCH { actorNickname, paidByJoiner: true }` (`200`), gets `403` if `actorNickname` mismatches, and gets `403` if attempting `confirmedByHost: true`.
4. Verified host CAN `PATCH { confirmedByHost: true }`.

- [ ] **Step 2: Run test to verify failure**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/api/items.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `items/route.ts` and `items/[itemId]/route.ts`**

Ensure `PATCH` checks permissions cleanly before mutating, re-validates custom fields and updates `MenuCatalog` when `itemName` or `unitPrice` changes.

- [ ] **Step 4: Run test to verify pass**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx vitest run tests/api/items.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/rooms/\[roomId\]/items/ tests/api/items.test.ts
git commit -m "feat: add order item CRUD, catalog sync, and dual payment toggle APIs"
```

---

### Task 7: Home Page (`/`) & Create Room Page (`/create`) UI

**Files:**
- Create: `src/components/HomeClient.tsx`, `src/app/page.tsx`, `src/components/CreateRoomForm.tsx`, `src/app/create/page.tsx`

**Interfaces:**
- Consumes: `GET /api/rooms`, `POST /api/rooms`, `src/lib/types.ts`, `src/lib/catalog.ts` (`todayInTaipei`)
- Produces:
  - `/` Home page displaying active (`open` + `closed`) rooms (showing 訂餐日期、店家名稱、團主暱稱、狀態標籤、收款方式、已點份數與人數、鎖頭圖示) + 「我要開團」 button + manual refresh button + friendly empty/error banner (including clear hint if Google Sheet env vars aren't configured yet).
  - `/create` Create Room page with:
    - Required inputs: 團主暱稱 (auto-filled from `localStorage` key `lunch_order_nickname`), 訂餐日期 (default `todayInTaipei()`), 店家名稱, 收款方式 (quick chips: `現金`, `LINE Pay`, `銀行轉帳`, `街口支付` + text input).
    - Optional inputs: 房間密碼, 菜單備註／連結.
    - Dynamic custom fields builder: add/remove field, label, type (`text` 文字輸入 / `select` 下拉選項), comma-separated options when `select`, required checkbox.
    - On submit success: saves `hostNickname` to `localStorage.setItem("lunch_order_nickname", ...)`, displays a prominent confirmation card showing the generated **團主管理密碼** with a **一鍵複製** button and a **「前往點餐房間」** button.

- [ ] **Step 1: Implement `src/components/HomeClient.tsx` and `src/app/page.tsx`**

Use clean warm-slate + amber/emerald Tailwind UI suitable for both mobile and desktop screens. Make cards clickable links to `/rooms/${room.roomId}`.

- [ ] **Step 2: Implement `src/components/CreateRoomForm.tsx` and `src/app/create/page.tsx`**

Implement client-side validation + dynamic custom fields builder + success screen displaying `hostCode` with clipboard copy feedback.

- [ ] **Step 3: Verify TypeScript & Next.js build**

Run: `export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH" && npx tsc --noEmit`
Expected: Exit code 0.

- [ ] **Step 4: Commit**

```bash
git add src/app/page.tsx src/components/HomeClient.tsx src/app/create/page.tsx src/components/CreateRoomForm.tsx
git commit -m "feat: build home room list and create room flow UI"
```

---

### Task 8: Room Page (`/rooms/[roomId]`), Order Summary Modal, Setup README & Full Verification

**Files:**
- Create: `src/components/OrderSummaryModal.tsx`, `src/components/RoomClient.tsx`, `src/app/rooms/[roomId]/page.tsx`, `README.md`

**Interfaces:**
- Consumes: `GET/PATCH/DELETE /api/rooms/[roomId]`, `POST verify-room`, `POST verify-host`, `POST/PATCH/DELETE items`, `src/lib/summary.ts` (`buildOrderSummary`, `formatSummaryText`)

- [ ] **Step 1: Implement `src/components/OrderSummaryModal.tsx`**

Modal/panel displaying:
- Summary groups from `buildOrderSummary(...)`: checkbox in front of each group (`已訂購`, calls `PATCH /api/rooms/[roomId]` with `action: "updateMeta"`), item name, custom options summary, unit price, total quantity, subtotal, and participant breakdown (`王小明 ×2`).
- Total count & grand total (`總份數` / `總金額`).
- Editable **團主備註欄** (`hostNotes`) with save button.
- **「複製統計文字」** button using `formatSummaryText(...)`.

- [ ] **Step 2: Implement `src/components/RoomClient.tsx` and `src/app/rooms/[roomId]/page.tsx`**

Implement complete room workflow:
1. **Room Password Gate**: shown when `room.hasPassword && !access.hasRoomAccess`.
2. **Nickname Gate / Switcher**: prompts for `nickname` on entry if not in `localStorage` (`lunch_order_nickname`), and allows switching nickname anytime via header badge.
3. **Room Info Banner**: 訂餐日期、店家名稱、團主暱稱、收款方式、菜單備註／超連結（auto-linkified `https?://`）、狀態標籤 (`開團中` / `已結團`)、團主備註顯示。
4. **Host Bar**:
   - If `!access.isHost`: 「團主管理驗證」 button opening host code input modal (`POST verify-host`).
   - If `access.isHost`: badge「已驗證團主」+ when `open`:「結團」button (with confirmation); when `closed`: prominent **「顯示訂單統計」** button + **「刪除本開團」** button (with confirmation, redirects to `/`). (Also allow host to preview summary while `open` via secondary button.)
5. **Order Entry / Edit Form**:
   - Visible to all when `open`; visible only to `access.isHost` when `closed` (non-hosts see clear banner「本團已結團，無法再新增或修改品項，但仍可勾選已付款」).
   - Grouped `<select>` / quick picker for existing items:
     - `<optgroup label="本團已點品項">`
     - `<optgroup label="歷史同店家品項">`
     - Selecting an item auto-fills `itemName` & `unitPrice`; users can still type freely.
   - Inputs: `itemName`, `unitPrice`, `quantity` (default 1), dynamic custom fields (`text` or `select`), plus `targetNickname` editable by Host when adding/editing on behalf of a colleague.
6. **Order Items & Dual Payment Table/Cards**:
   - Filter toggle（「全部明細」 / 「只看我的」）.
   - Displays 暱稱、品項、自訂欄位、單價 × 數量 = 小計.
   - Edit & Delete buttons: visible for own `nickname` when `open`, and for `access.isHost` anytime.
   - Dual checkboxes:
     - 「已付款」（`paidByJoiner`）：clickable by matching `nickname` (when `open` or `closed`) or `access.isHost`.
     - 「已確認收款」（`confirmedByHost`）：clickable only by `access.isHost`.

- [ ] **Step 3: Write `README.md`**

Include step-by-step Traditional Chinese guide for:
1. Google Cloud Console：建立專案 → 啟用 Google Sheets API → 建立 Service Account → 匯出 JSON 金鑰中的 `client_email` 與 `private_key`。
2. Google Sheet：建立新試算表 → 共用編輯權限給 `client_email` → 從網址取得 `GOOGLE_SHEET_ID`（首次開啟網頁會自動建立 `Rooms`、`OrderItems`、`MenuCatalog` 三個分頁）。
3. 本地測試（`.env.local`）與 Vercel 部署（設定環境變數並一鍵部署）。

- [ ] **Step 4: Run full verification suite (tests + typecheck + production build)**

Run:
```bash
export PATH="/Users/yfli2/.nvm/versions/node/v22.22.1/bin:$PATH"
npx vitest run
npx tsc --noEmit
npm run build
```
Expected: All Vitest tests PASS, `tsc --noEmit` exits 0, `next build` succeeds with zero errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/OrderSummaryModal.tsx src/components/RoomClient.tsx src/app/rooms/ README.md
git commit -m "feat: add room ordering UI, summary modal, and setup documentation"
```

---

## Self-Review Checklist (Checked Against Spec)

1. **Spec coverage**:
   - Home page active rooms + 我要開團 + 團主暱稱 + 軟刪除隱藏: Task 5, Task 7.
   - Create room (hostNickname, orderDate, restaurantName, paymentMethod, optional roomPassword, optional menuNote, dynamic custom fields, generated hostCode): Task 2, Task 5, Task 7.
   - Joiner nickname gate: Task 8.
   - Item entry + dropdown combining current room items & `MenuCatalog` historical items: Task 3, Task 4, Task 6, Task 8.
   - Host close order, joiner edit lock, host edit capability, order summary grouping (with custom values), ordered checkbox, grand total, host notes, copy text: Task 3, Task 5, Task 6, Task 8.
   - Dual payment checkboxes (`paidByJoiner` + `confirmedByHost`): Task 6, Task 8.
   - Archive closed room + `MenuCatalog` separation for manual half-month cleanup: Task 4, Task 5, Task 8.
2. **Type consistency**: All symbols (`RoomRecord`, `RoomPublic`, `OrderItemRecord`, `MenuCatalogItem`, `SummaryGroup`, `OrderSummary`, `LunchOrderRepository`, `buildOrderSummary`, `buildItemSuggestions`) match across tasks.
3. **Review Focus coverage**: All 5 review-focus scenarios are pinned to explicit tests in Tasks 2, 3, 4, 5, and 6.
