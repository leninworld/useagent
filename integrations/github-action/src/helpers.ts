import type { SettledStatus } from "@useagent/agent-client/fleet";
import { randomUUID } from "node:crypto";

export const GITHUB_COMMENT_LIMIT = 65_536;

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

function positiveInteger(value: unknown): number | null {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : null;
}

/** Return the issue-shaped number that accepts a GitHub comment. Pull requests use
 * the issues comment endpoint too, including pull requests in issue_comment events. */
export function commentNumberForEvent(eventName: string, payload: unknown): number | null {
  const root = object(payload);
  if (!root) return null;

  if (eventName === "issues" || eventName === "issue_comment") {
    return positiveInteger(object(root.issue)?.number);
  }
  if (eventName === "pull_request" || eventName === "pull_request_target") {
    return positiveInteger(object(root.pull_request)?.number);
  }
  return null;
}

/** Remove one leading command word, then remove surrounding whitespace. */
export function promptForRun(input: string): string {
  const withoutCommand = input.replace(/^\/useagent(?=\s|$)/i, "");
  const prompt = withoutCommand.trim();
  if (!prompt) throw new Error("The UseAgent prompt is empty.");
  return prompt;
}

/** Render a GitHub output with a random delimiter that cannot end the value early. */
export function githubOutputValue(
  name: string,
  value: string,
  delimiterCandidate: () => string = () => `useagent_${randomUUID()}`,
): string {
  let delimiter = delimiterCandidate();
  while (value.includes(delimiter)) delimiter = delimiterCandidate();
  return `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
}

export function actionShouldFail(status: SettledStatus, commentFailed: boolean): boolean {
  return commentFailed || status !== "completed";
}

function statusLine(status: SettledStatus): string {
  if (status === "completed") return "UseAgent run completed.";
  if (status === "failed") return "UseAgent run failed.";
  return "UseAgent run did not finish in time.";
}

function takeCodeUnits(value: string, count: number): string {
  let result = value.slice(0, Math.max(0, count));
  const last = result.charCodeAt(result.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) result = result.slice(0, -1);
  return result;
}

function closesFence(value: string): string {
  const fences = value.match(/```/g)?.length ?? 0;
  return fences % 2 === 1 ? "\n```" : "";
}

/** Render one bounded comment. The trim note is part of the same limit. */
export function commentBody(status: SettledStatus, summary: string, url: string): string {
  const answer = summary.trim() || "No summary was returned.";
  const prefix = `${statusLine(status)}\n\n${answer}`;
  const suffix = `\n\nThread: ${url}`;
  const full = prefix + suffix;
  if (full.length < GITHUB_COMMENT_LIMIT) return full;

  const note = "\n\nSummary trimmed to fit GitHub's comment limit.";
  const heading = `${statusLine(status)}\n\n`;
  const room = GITHUB_COMMENT_LIMIT - 1 - (heading + note + suffix).length;
  let trimmed = takeCodeUnits(answer, room);
  let fence = closesFence(trimmed);
  if (fence) {
    trimmed = takeCodeUnits(answer, room - fence.length);
    fence = closesFence(trimmed);
  }
  return `${heading}${trimmed}${fence}${note}${suffix}`;
}
