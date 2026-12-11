import type { ExpectedSandboxBinding } from "../sandboxes/expected-binding";
import { matchSafeOps, safeOpsCredentialPath } from "./safe-ops";
import { scanSafeOpsCommand } from "./safe-ops-scanner";
import type { RuntimeApprovalReply, RuntimeApprovalRequest } from "./runtime-approval";
import { runtimeFilePaths } from "./runtime-step-io";
import { RUNTIME_DETAIL_LIMIT } from "./runtime-v2-view";
import type { EmitStep } from "./types";

const FILE_CHANGE_ACTIONS = new Set(["change", "create", "edit", "patch", "update", "write"]);
const LABELLED_DETAIL = /^[A-Za-z_][A-Za-z0-9_-]*(?: [A-Za-z_][A-Za-z0-9_-]*){0,2}:\s(.*)$/s;

function isCutDetail(detail: string): boolean {
  return detail.trimEnd().endsWith("…") || detail.length >= RUNTIME_DETAIL_LIMIT - 1;
}

function fileChangePaths(detail: string): readonly string[] | null {
  const projected = runtimeFilePaths(undefined, detail);
  if (projected.length) return projected;
  const parsed = scanSafeOpsCommand(detail);
  if (parsed.malformed || parsed.nested.length || parsed.commands.length !== 1) return null;
  const segment = parsed.commands[0]!;
  const words = segment.words.filter((_, index) => !segment.operatorWords[index]);
  const unsafe = segment.unsafeWords.filter((_, index) => !segment.operatorWords[index]);
  if (unsafe.some(Boolean)) return null;
  if (words.length === 1) return words;
  if (words.length === 2 && FILE_CHANGE_ACTIONS.has(words[0]!.toLowerCase())) return [words[1]!];
  return null;
}

function commandIsPlainAndOutsidePolicy(detail: string): boolean {
  const trimmed = detail.trim();
  if (!trimmed || isCutDetail(detail) || trimmed.startsWith("{") || trimmed.startsWith("[")) return false;
  const labelled = LABELLED_DETAIL.exec(trimmed);
  const candidates = labelled ? [trimmed, labelled[1]!.trim()] : [trimmed];
  if (candidates.some((candidate) => !candidate || candidate.startsWith("{") || candidate.startsWith("["))) {
    return false;
  }
  return candidates.every((candidate) => matchSafeOps(candidate) === null);
}

/** The automatic answer for one request in Safe operations mode. Commands
 * without usable text fail closed so a member can decide them. */
export function safeOpsApprovalDecision(
  request: Pick<RuntimeApprovalRequest, "requestKind" | "detail">,
): "accept" | null {
  if (request.requestKind === "file-read") return "accept";
  if (request.requestKind === "other") return null;
  if (typeof request.detail !== "string" || !request.detail.trim() || isCutDetail(request.detail)) return null;
  if (request.requestKind === "command") {
    return commandIsPlainAndOutsidePolicy(request.detail) ? "accept" : null;
  }
  const trimmed = request.detail.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return null;
  const paths = fileChangePaths(trimmed);
  if (!paths?.length || paths.some(safeOpsCredentialPath)) return null;
  return "accept";
}

/** Answer one Safe operations request through the native reply path. The
 * caller-owned set prevents repeated snapshots from answering the same request
 * twice; the reply path's durable receipt provides the restart boundary. */
export async function answerSafeOpsRequest(
  input: {
    readonly runId: string;
    readonly threadId: string;
    readonly sessionId: string;
    readonly request: RuntimeApprovalRequest;
    readonly signal: AbortSignal;
    readonly expectedSandbox: ExpectedSandboxBinding | null;
  },
  answeredRequests: Set<string>,
  reply: RuntimeApprovalReply,
): Promise<{ alreadyAnswered: boolean; step: EmitStep } | null> {
  if (answeredRequests.has(input.request.id)) return null;
  const decision = safeOpsApprovalDecision(input.request);
  if (!decision) return null;
  const result = await reply({
    runId: input.runId,
    threadId: input.threadId,
    sessionId: input.sessionId,
    requestId: input.request.id,
    decision,
    signal: input.signal,
    expectedSandbox: input.expectedSandbox,
    permissionMode: "safe-operations",
  });
  answeredRequests.add(input.request.id);
  const detail = input.request.detail?.trim() || input.request.requestKind.replace("-", " ");
  return {
    ...result,
    step: { kind: "task", label: `Allowed by Safe operations: ${detail}`, chip: "safe-operations" },
  };
}

