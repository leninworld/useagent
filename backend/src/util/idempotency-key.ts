import { reservedIdempotencyKeyPrefixes } from "../bots/handoff-keys";

type IdempotencyKeyError =
  | "idempotency_key_required"
  | "invalid_idempotency_key"
  | "idempotency_key_invalid"
  | "reserved_idempotency_key";

interface IdempotencyKeyRequiredRule {
  readonly maxLength?: number;
}

interface InvalidIdempotencyKeyRule {
  readonly maxLength: number;
}

interface ReservedIdempotencyKeyRule {
  readonly optional?: boolean;
}

function reservedPrefixes(): string {
  const prefixes = [...reservedIdempotencyKeyPrefixes()];
  const last = prefixes.pop();
  return prefixes.length > 0 ? `${prefixes.join(", ")} or ${last}` : last ?? "";
}

export function idempotencyKeyRefusal(
  error: "idempotency_key_required",
  rule?: IdempotencyKeyRequiredRule,
): { error: string; message: string };
export function idempotencyKeyRefusal(
  error: "invalid_idempotency_key" | "idempotency_key_invalid",
  rule: InvalidIdempotencyKeyRule,
): { error: string; message: string };
export function idempotencyKeyRefusal(
  error: "reserved_idempotency_key",
  rule?: ReservedIdempotencyKeyRule,
): { error: string; message: string };
export function idempotencyKeyRefusal(
  error: IdempotencyKeyError,
  rule: IdempotencyKeyRequiredRule & ReservedIdempotencyKeyRule = {},
): { error: string; message: string } {
  if (error === "idempotency_key_required") {
    const limit = rule.maxLength === undefined
      ? ""
      : ` It can be up to ${rule.maxLength} characters.`;
    return {
      error,
      message: "Send an Idempotency-Key header with a unique value for this request, such as a UUID, and reuse it only to retry the same request." + limit,
    };
  }
  if (error === "invalid_idempotency_key" || error === "idempotency_key_invalid") {
    return {
      error,
      message: `Send an Idempotency-Key header of 1 to ${rule.maxLength} characters.`,
    };
  }
  return {
    error,
    message: `Idempotency keys that start with ${reservedPrefixes()} are reserved. Use a different key.${rule.optional ? " You can also leave the Idempotency-Key header out." : ""}`,
  };
}
