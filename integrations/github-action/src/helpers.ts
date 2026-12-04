import type { SettledStatus } from "@useagent/agent-client/fleet";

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

/** Remove one exact leading command word, then remove surrounding whitespace. */
export function promptForRun(input: string): string {
  const withoutCommand = input.replace(/^\/useagent(?=\s|$)/, "");
  const prompt = withoutCommand.trim();
  if (!prompt) throw new Error("The UseAgent prompt is empty.");
  return prompt;
}

/** Escape a single-line GitHub command value before appending it to GITHUB_OUTPUT. */
export function githubOutputValue(value: string): string {
  return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

export function actionShouldFail(status: SettledStatus, commentFailed: boolean): boolean {
  return commentFailed || status !== "completed";
}

function statusLine(status: SettledStatus): string {
  if (status === "completed") return "UseAgent run completed.";
  if (status === "failed") return "UseAgent run failed.";
  return "UseAgent run did not finish in time.";
}

function takeCharacters(value: string, count: number): string {
  return Array.from(value).slice(0, Math.max(0, count)).join("");
}

/** Render one bounded comment. The trim note is part of the same limit. */
export function commentBody(status: SettledStatus, summary: string, url: string): string {
  const answer = summary.trim() || "No summary was returned.";
  const prefix = `${statusLine(status)}\n\n${answer}`;
  const suffix = `\n\nThread: ${url}`;
  const full = prefix + suffix;
  if (Array.from(full).length < GITHUB_COMMENT_LIMIT) return full;

  const note = "\n\nSummary trimmed to fit GitHub's comment limit.";
  const fixed = `${statusLine(status)}\n\n${note}${suffix}`;
  const room = GITHUB_COMMENT_LIMIT - 1 - Array.from(fixed).length;
  return `${statusLine(status)}\n\n${takeCharacters(answer, room)}${note}${suffix}`;
}
