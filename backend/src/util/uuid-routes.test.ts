import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { artifactRoutes } from "../artifacts/routes";
import type { AppEnv } from "../http";
import { knowledgeRoutes } from "../knowledge/routes";
import { projectsRoutes } from "../projects/routes";
import { schedulesRoutes } from "../schedules/routes";
import { skillsRoutes } from "../skills/routes";
import { tasksRoutes } from "../tasks/routes";
import { uploadRoutes } from "../uploads/routes";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";

function appFor(routes: Hono<AppEnv>): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("orgId", "test-org");
    c.set("userId", "test-user");
    c.set("identitySource", "dev");
    await next();
  });
  app.route("/", routes);
  return app;
}

async function expectResponse(response: Response, status: number, body: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.text()).toBe(body);
}

describe("route UUID guards", () => {
  test("tasks reject a malformed project filter before querying", async () => {
    const response = await appFor(tasksRoutes).request("/?project_id=not-a-uuid");
    await expectResponse(response, 404, '{"error":"not_found"}');
  });

  test("projects reject a malformed project id before querying", async () => {
    const response = await appFor(projectsRoutes).request("/not-a-uuid", { method: "PATCH" });
    await expectResponse(response, 404, '{"error":"project not found"}');
  });

  test("skills reject malformed ids before querying", async () => {
    const app = appFor(skillsRoutes);
    for (const method of ["PATCH", "DELETE"]) {
      const response = await app.request("/not-a-uuid", { method });
      await expectResponse(response, 404, '{"error":"skill not found"}');
    }
  });

  test("schedules reject malformed ids without swallowing preview", async () => {
    const app = appFor(schedulesRoutes);
    for (const [method, path] of [
      ["PATCH", "/not-a-uuid"],
      ["POST", "/not-a-uuid/run-now"],
      ["GET", "/not-a-uuid/history"],
    ] as const) {
      const response = await app.request(path, { method });
      await expectResponse(response, 404, '{"error":"schedule not found"}');
    }

    const preview = await app.request("/preview");
    await expectResponse(preview, 400, '{"error":"cron must be a valid 5-field expression"}');
  });

  test("artifacts reject malformed ids and preserve the runs route", async () => {
    const app = appFor(artifactRoutes);
    await expectResponse(await app.request("/not-a-uuid"), 404, '{"error":"not found"}');
    await expectResponse(
      await app.request("/not-a-uuid/content"),
      404,
      '{"error":"not found"}',
    );
    await expectResponse(
      await app.request("/not-a-uuid/content", { method: "HEAD" }),
      404,
      "",
    );
    await expectResponse(
      await app.request(`/${VALID_UUID}/proposals/not-a-uuid/accept`, { method: "POST" }),
      404,
      '{"error":"not found"}',
    );
    await expectResponse(
      await app.request("/runs/not-a-uuid/archive"),
      404,
      '{"error":"no artifacts to archive"}',
    );
  });

  test("uploads reject malformed ids before querying", async () => {
    const app = appFor(uploadRoutes);
    await expectResponse(
      await app.request("/not-a-uuid", { method: "DELETE" }),
      404,
      '{"error":"not found"}',
    );
    await expectResponse(
      await app.request("/not-a-uuid/content"),
      404,
      '{"error":"not found"}',
    );
  });

  test("knowledge rejects malformed ids without swallowing search", async () => {
    const app = appFor(knowledgeRoutes);
    for (const [method, path, body] of [
      ["GET", "/documents/not-a-uuid", undefined],
      ["POST", "/documents/not-a-uuid/publish", undefined],
      ["PATCH", "/not-a-uuid", JSON.stringify({ pinned: true })],
      ["DELETE", "/not-a-uuid", undefined],
    ] as const) {
      const response = await app.request(path, { method, body });
      const expected = path.startsWith("/documents/")
        ? '{"error":"document not found"}'
        : '{"error":"record not found"}';
      await expectResponse(response, 404, expected);
    }

    const search = await app.request("/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    await expectResponse(search, 400, '{"error":"`query` is required"}');
  });
});
