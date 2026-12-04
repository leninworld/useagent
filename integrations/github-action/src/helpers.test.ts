import { describe, expect, test } from "bun:test";
import {
  actionShouldFail,
  commentBody,
  commentNumberForEvent,
  githubOutputValue,
  promptForRun,
} from "./helpers";

describe("commentNumberForEvent", () => {
  test("selects issue numbers for issue events", () => {
    expect(commentNumberForEvent("issues", { issue: { number: 17 } })).toBe(17);
    expect(commentNumberForEvent("issue_comment", { issue: { number: 18 } })).toBe(18);
  });

  test("selects pull request numbers for both pull request events", () => {
    expect(commentNumberForEvent("pull_request", { pull_request: { number: 21 } })).toBe(21);
    expect(commentNumberForEvent("pull_request_target", { pull_request: { number: 22 } })).toBe(22);
  });

  test("uses the issue number when issue_comment belongs to a pull request", () => {
    expect(
      commentNumberForEvent("issue_comment", {
        issue: { number: 23, pull_request: { url: "https://api.github.test/pulls/23" } },
      }),
    ).toBe(23);
  });

  test("rejects unsupported, malformed, zero, and missing numbers", () => {
    expect(commentNumberForEvent("push", { issue: { number: 1 } })).toBeNull();
    expect(commentNumberForEvent("issues", null)).toBeNull();
    expect(commentNumberForEvent("issues", [])).toBeNull();
    expect(commentNumberForEvent("issues", { issue: { number: 0 } })).toBeNull();
    expect(commentNumberForEvent("issues", { issue: { number: -1 } })).toBeNull();
    expect(commentNumberForEvent("issues", { issue: { number: 1.5 } })).toBeNull();
    expect(commentNumberForEvent("issues", { issue: { number: "9" } })).toBeNull();
    expect(commentNumberForEvent("pull_request", {})).toBeNull();
  });
});

describe("promptForRun", () => {
  test("removes one exact leading command word", () => {
    expect(promptForRun("/useagent fix the typo")).toBe("fix the typo");
    expect(promptForRun("/useagent\nfix the typo")).toBe("fix the typo");
  });

  test("does not remove a different case, prefix, or non-leading command", () => {
    expect(promptForRun("/UseAgent fix it")).toBe("/UseAgent fix it");
    expect(promptForRun("/useagentfix it")).toBe("/useagentfix it");
    expect(promptForRun("please /useagent fix it")).toBe("please /useagent fix it");
  });

  test("removes only one command", () => {
    expect(promptForRun("/useagent /useagent fix it")).toBe("/useagent fix it");
  });

  test("rejects empty text before dispatch", () => {
    expect(() => promptForRun("   ")).toThrow("The UseAgent prompt is empty.");
    expect(() => promptForRun("/useagent   ")).toThrow("The UseAgent prompt is empty.");
  });
});

test("githubOutputValue escapes command separators", () => {
  expect(githubOutputValue("one%\r\ntwo")).toBe("one%25%0D%0Atwo");
});

test("actionShouldFail covers completed, failed, timed out, and comment failure", () => {
  expect(actionShouldFail("completed", false)).toBe(false);
  expect(actionShouldFail("completed", true)).toBe(true);
  expect(actionShouldFail("failed", false)).toBe(true);
  expect(actionShouldFail("timeout", false)).toBe(true);
});

describe("commentBody", () => {
  test("renders each status with a summary and thread link", () => {
    expect(commentBody("completed", "Done.", "https://useagent.test/session/1")).toBe(
      "UseAgent run completed.\n\nDone.\n\nThread: https://useagent.test/session/1",
    );
    expect(commentBody("failed", "Broken.", "https://useagent.test/session/2")).toContain(
      "UseAgent run failed.",
    );
    expect(commentBody("timeout", "Still working.", "https://useagent.test/session/3")).toContain(
      "UseAgent run did not finish in time.",
    );
  });

  test("states plainly that no summary was returned", () => {
    expect(commentBody("completed", "", "https://useagent.test/session/4")).toContain(
      "No summary was returned.",
    );
  });

  test("trims a huge Unicode summary below the GitHub limit and keeps the link", () => {
    const body = commentBody("completed", "🧪".repeat(70_000), "https://useagent.test/session/5");
    expect(Array.from(body).length).toBeLessThan(65_536);
    expect(body).toContain("Summary trimmed to fit GitHub's comment limit.");
    expect(body).toEndWith("Thread: https://useagent.test/session/5");
  });
});
