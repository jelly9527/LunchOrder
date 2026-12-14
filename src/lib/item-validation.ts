import {
  type CustomValuesValidationResult,
  validateAndNormalizeCustomValues,
} from "@/lib/summary";
import type { CustomFieldDef } from "@/lib/types";

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

/**
 * Validates a required non-empty string field and returns its trimmed value.
 */
export function validateRequiredText(
  raw: unknown,
  errorMessage: string,
): ValidationResult<string> {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: errorMessage };
  }
  return { ok: true, value: raw.trim() };
}

/**
 * Validates that a unit price is a finite number greater than or equal to 0.
 */
export function validateUnitPrice(raw: unknown): ValidationResult<number> {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    return { ok: false, error: "單價須為大於或等於 0 的數字" };
  }
  return { ok: true, value: raw };
}

/**
 * Validates that an order quantity is an integer greater than or equal to 1.
 */
export function validateQuantity(raw: unknown): ValidationResult<number> {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    return { ok: false, error: "數量須為大於或等於 1 的整數" };
  }
  return { ok: true, value: raw };
}

/**
 * Validates raw `customValues` payload shape and delegates field-level rules
 * to `validateAndNormalizeCustomValues`.
 */
export function validateCustomValuesInput(
  fields: CustomFieldDef[],
  raw: unknown,
  allowMissing = false,
): CustomValuesValidationResult {
  if (raw === undefined || raw === null) {
    if (allowMissing) {
      return validateAndNormalizeCustomValues(fields, {});
    }
    return { ok: false, error: "自訂選項格式無效" };
  }

  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "自訂選項格式無效" };
  }

  const normalizedInput: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === undefined || value === null) {
      normalizedInput[key] = "";
    } else if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      normalizedInput[key] = String(value);
    } else {
      return { ok: false, error: "自訂選項欄位值格式無效" };
    }
  }

  return validateAndNormalizeCustomValues(fields, normalizedInput);
}
