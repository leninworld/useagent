import { appendFileSync, existsSync, readFileSync } from "node:fs";
import {
  createFleetClient,
  type DispatchedRun,
  type SettledRun,
} from "@useagent/agent-client/fleet";
import {
  actionShouldFail,
  commentBody,
  commentNumberForEvent,
  githubOutputValue,
  promptForRun,
} from "./helpers";

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function optional(value: string | undefined): string | undefined {
  return value?.trim() || undefined;
}

function timeoutMs(value: string | undefined): number | undefined {
  const input = optional(value);
  if (input === undefined) return undefined;
  const minutes = Number(input);
  const milliseconds = minutes * 60_000;
  if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(milliseconds)) {
    throw new Error("timeout-minutes must be a positive number.");
  }
  return milliseconds;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function eventPayload(env: Env): unknown | null {
  const path = env.GITHUB_EVENT_PATH;
  if (!path || !existsSync(path)) {
    console.log("No GitHub event payload was available, so no comment will be posted.");
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    console.log("The GitHub event payload could not be read, so no comment will be posted.");
    return null;
  }
}

function writeOutputs(env: Env, values: Readonly<Record<string, string>>): void {
  const path = required(env, "GITHUB_OUTPUT");
  appendFileSync(path, Object.entries(values).map(([name, value]) => githubOutputValue(name, value)).join(""));
}

async function postComment(env: Env, issueNumber: number, body: string): Promise<void> {
  const apiUrl = required(env, "GITHUB_API_URL").replace(/\/+$/, "");
  const repository = required(env, "GITHUB_REPOSITORY");
  if (!/^[^/]+\/[^/]+$/.test(repository)) throw new Error("GITHUB_REPOSITORY must be owner/name.");
  const token = required(env, "GITHUB_TOKEN");
  const response = await fetch(`${apiUrl}/repos/${repository}/issues/${issueNumber}/comments`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28",
    },
    body: JSON.stringify({ body }),
  });
  if (!response.ok) throw new Error(`GitHub comment request failed with HTTP ${response.status}.`);
}

export async function run(env: Env = process.env): Promise<void> {
  const apiKey = required(env, "USEAGENT_API_KEY");
  const prompt = promptForRun(required(env, "USEAGENT_PROMPT"));
  const settleTimeoutMs = timeoutMs(env.USEAGENT_TIMEOUT_MINUTES);
  const payload = eventPayload(env);
  const eventName = env.GITHUB_EVENT_NAME?.trim() ?? "";
  const issueNumber = payload === null ? null : commentNumberForEvent(eventName, payload);
  if (payload !== null && issueNumber === null) {
    console.log(`GitHub event ${eventName || "unknown"} has no issue or pull request to comment on.`);
  }

  const client = createFleetClient({
    apiKey,
    baseUrl: optional(env.USEAGENT_BASE_URL),
  });
  let dispatched: DispatchedRun;
  try {
    dispatched = await client.dispatch({
      prompt,
      engine: optional(env.USEAGENT_ENGINE),
      model: optional(env.USEAGENT_MODEL),
    });
  } catch (error) {
    if (issueNumber !== null && optional(env.GITHUB_TOKEN)) {
      try {
        await postComment(
          env,
          issueNumber,
          `UseAgent run could not be started.\n\nReason: ${reason(error)}`,
        );
      } catch (commentError) {
        console.error(`Could not post the GitHub comment: ${reason(commentError)}`);
      }
    }
    console.error(`UseAgent run could not be started: ${reason(error)}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Started UseAgent run ${dispatched.runId}.`);
  writeOutputs(env, { "run-id": dispatched.runId, url: dispatched.url });

  let settled: SettledRun;
  try {
    settled = await client.awaitSettled(dispatched.runId, { timeoutMs: settleTimeoutMs });
  } catch (error) {
    writeOutputs(env, { status: "unknown" });
    if (issueNumber !== null) {
      try {
        await postComment(
          env,
          issueNumber,
          `UseAgent run result could not be confirmed.\n\nReason: ${reason(error)}\n\nThe run may still be going.\n\nThread: ${dispatched.url}`,
        );
      } catch (commentError) {
        console.error(`Could not post the GitHub comment: ${reason(commentError)}`);
      }
    }
    console.error(`UseAgent run result could not be confirmed: ${reason(error)}`);
    process.exitCode = 1;
    return;
  }
  writeOutputs(env, { status: settled.status });

  let commentFailed = false;
  if (issueNumber !== null) {
    try {
      await postComment(env, issueNumber, commentBody(settled.status, settled.answer, settled.url));
      console.log(`Posted the UseAgent result on GitHub issue or pull request ${issueNumber}.`);
    } catch (error) {
      commentFailed = true;
      console.error(`Could not post the GitHub comment: ${reason(error)}`);
    }
  }

  if (actionShouldFail(settled.status, commentFailed)) process.exitCode = 1;
}

if (import.meta.main) {
  try {
    await run();
  } catch (error) {
    console.error(`UseAgent action failed: ${reason(error)}`);
    process.exitCode = 1;
  }
}
