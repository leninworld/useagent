import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createFleetClient } from "@useagent/agent-client/fleet";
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

function writeOutputs(env: Env, values: { runId: string; status: string; url: string }): void {
  const path = required(env, "GITHUB_OUTPUT");
  appendFileSync(
    path,
    `run-id=${githubOutputValue(values.runId)}\nstatus=${githubOutputValue(values.status)}\nurl=${githubOutputValue(values.url)}\n`,
  );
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
  const dispatched = await client.dispatch({
    prompt,
    engine: optional(env.USEAGENT_ENGINE),
    model: optional(env.USEAGENT_MODEL),
  });
  console.log(`Started UseAgent run ${dispatched.runId}.`);

  const settled = await client.awaitSettled(dispatched.runId);
  writeOutputs(env, {
    runId: settled.runId,
    status: settled.status,
    url: settled.url,
  });

  let commentFailed = false;
  if (issueNumber !== null) {
    try {
      await postComment(env, issueNumber, commentBody(settled.status, settled.answer, settled.url));
      console.log(`Posted the UseAgent result on GitHub issue or pull request ${issueNumber}.`);
    } catch (error) {
      commentFailed = true;
      console.error(`Could not post the GitHub comment: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (actionShouldFail(settled.status, commentFailed)) process.exitCode = 1;
}

if (import.meta.main) {
  try {
    await run();
  } catch (error) {
    console.error(`UseAgent action failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
