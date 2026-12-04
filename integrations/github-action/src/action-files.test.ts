import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

function readRequired(relativePath: string): string {
  const path = resolve(root, relativePath);
  expect(existsSync(path)).toBe(true);
  return readFileSync(path, "utf8");
}

test("action metadata pins Bun, installs its lockfile, and passes inputs through env", () => {
  const action = readRequired("action.yml");
  expect(action).toContain("using: composite");
  expect(action).toContain("uses: oven-sh/setup-bun@v2");
  expect(action).toContain("bun-version: 1.3.14");
  expect(action).toContain("working-directory: ${{ github.action_path }}/../..");
  expect(action).toContain("run: bun scripts/install-package.ts agent-client");
  expect(action).toContain("run: bun install --frozen-lockfile");
  expect(action).toContain("USEAGENT_API_KEY: ${{ inputs.api-key }}");
  expect(action).toContain("USEAGENT_PROMPT: ${{ inputs.prompt }}");
  expect(action).toContain("GITHUB_EVENT_PATH: ${{ github.event_path }}");

  for (const line of action.split("\n").filter((value) => value.trimStart().startsWith("run:"))) {
    expect(line).not.toContain("${{ inputs.");
    expect(line).not.toContain("${{ github.event.");
  }

  const clientInstall = action.indexOf("run: bun scripts/install-package.ts agent-client");
  const actionInstall = action.indexOf("run: bun install --frozen-lockfile");
  expect(clientInstall).toBeGreaterThan(-1);
  expect(actionInstall).toBeGreaterThan(clientInstall);
});

test("package and documented files exist", () => {
  const packageJson = readRequired("package.json");
  expect(packageJson).toContain('"@useagent/agent-client": "file:../../packages/agent-client"');
  const readme = readRequired("README.md");
  expect(readme).toContain("**API key name**");
  expect(readme).toContain("**Create key**");
  expect(readme).toContain("It is not shown again.");
  expect(readme).toContain("useagenthq/useagent/integrations/github-action@main");
  const labeledExample = readRequired("examples/issue-labeled.yml");
  expect(labeledExample).toContain("github.event.label.name == 'agent'");
  expect(labeledExample).toContain("useagenthq/useagent/integrations/github-action@main");
  const commentExample = readRequired("examples/issue-comment.yml");
  expect(commentExample).toContain("startsWith(github.event.comment.body, '/useagent')");
  expect(commentExample).toContain('"OWNER", "MEMBER", "COLLABORATOR"');
  expect(commentExample).toContain("useagenthq/useagent/integrations/github-action@main");
});
