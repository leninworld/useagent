import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "../http";
import type { DelegatedConnectionBackend } from "./backend";
import { integrationErrorResponse } from "./routes";
import { createIntegrationService, IntegrationServiceError } from "./service";

const mappedErrors = [
  {
    error: new IntegrationServiceError(503, "integration_backend_unavailable", "integration backend is unavailable"),
    expected: { status: 503, error: "integration backend is unavailable", code: "integration_backend_unavailable" },
  },
  {
    error: new IntegrationServiceError(409, "connect_session_consumed", "integration connect session was already consumed"),
    expected: { status: 409, error: "integration connect session was already consumed", code: "connect_session_consumed" },
  },
  {
    error: new IntegrationServiceError(409, "provider_not_connectable", "integration provider is not connectable"),
    expected: { status: 409, error: "integration provider is not connectable", code: "provider_not_connectable" },
  },
  {
    error: new IntegrationServiceError(503, "provider_oauth_not_configured", "Linear sign-in is not set up on this server. Ask an organization admin to configure it."),
    expected: { status: 503, error: "Linear sign-in is not set up on this server. Ask an organization admin to configure it.", code: "provider_oauth_not_configured" },
  },
  {
    error: new IntegrationServiceError(400, "connect_session_expired", "integration connect session is invalid, busy, or expired. Start connecting again from Settings."),
    expected: { status: 400, error: "integration connect session is invalid, busy, or expired. Start connecting again from Settings.", code: "connect_session_expired" },
  },
  {
    error: new IntegrationServiceError(400, "integration_provider_mismatch", "integration provider mismatch"),
    expected: { status: 400, error: "integration provider mismatch", code: "integration_provider_mismatch" },
  },
  {
    error: new IntegrationServiceError(404, "integration_connection_not_found", "integration connection not found"),
    expected: { status: 404, error: "integration connection not found", code: "integration_connection_not_found" },
  },
  {
    error: new IntegrationServiceError(403, "org_admin_route_required", "organization admin route required"),
    expected: { status: 403, error: "organization admin route required", code: "org_admin_route_required" },
  },
  {
    error: new IntegrationServiceError(400, "integration_not_connected", "integration connection is not connected"),
    expected: { status: 400, error: "integration connection is not connected", code: "integration_not_connected" },
  },
  {
    error: new IntegrationServiceError(400, "integration_action_not_available", "integration action is not available for this connection"),
    expected: { status: 400, error: "integration action is not available for this connection", code: "integration_action_not_available" },
  },
  {
    error: new IntegrationServiceError(400, "integration_action_disabled", "integration action is disabled by local policy"),
    expected: { status: 400, error: "integration action is disabled by local policy", code: "integration_action_disabled" },
  },
  {
    error: new IntegrationServiceError(400, "integration_action_requires_approval", "integration action requires an approval lane"),
    expected: { status: 400, error: "integration action requires an approval lane", code: "integration_action_requires_approval" },
  },
  {
    error: new IntegrationServiceError(400, "integration_action_result_too_large", "integration action result exceeds its size limit"),
    expected: { status: 400, error: "integration action result exceeds its size limit", code: "integration_action_result_too_large" },
  },
  {
    error: new IntegrationServiceError(400, "invalid_return_to", "returnTo must be a same-origin relative path"),
    expected: { status: 400, error: "returnTo must be a same-origin relative path", code: "invalid_return_to" },
  },
] as const;

describe("integration error responses", () => {
  test("maps typed service errors by status and code", async () => {
    const app = new Hono<AppEnv>();
    app.get("/:index", (c) => {
      const entry = mappedErrors[Number(c.req.param("index"))];
      if (!entry) throw new Error("missing test case");
      return integrationErrorResponse(c, entry.error);
    });

    for (const [index, entry] of mappedErrors.entries()) {
      const response = await app.request(`http://localhost/${index}`);
      expect(response.status).toBe(entry.expected.status);
      expect(await response.json()).toEqual({
        error: entry.expected.error,
        code: entry.expected.code,
      });
    }
  });

  test("answers an untyped error as a 400 without a code", async () => {
    const app = new Hono<AppEnv>();
    app.get("/", (c) => integrationErrorResponse(c, new Error("unexpected delegated backend failure")));

    const response = await app.request("http://localhost/");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "unexpected delegated backend failure" });
  });

  test("keeps an incomplete authorization pending response at 400", async () => {
    const app = new Hono<AppEnv>();
    app.get("/", (c) => integrationErrorResponse(c, new Error("integration authorization is not complete")));

    const response = await app.request("http://localhost/");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "integration authorization is not complete" });
  });
});

function stubBackend(connectableProviders: readonly string[]): DelegatedConnectionBackend {
  return {
    kind: "delegated",
    runtimeBindingId: "test:backend",
    disconnectSupported: true,
    supports: (provider) => provider === "linear",
    async listConnectableProviders() {
      return connectableProviders;
    },
    async startConnect() {
      throw new Error("startConnect must not be called");
    },
    async completeConnect() {
      throw new Error("completeConnect must not be called");
    },
    async disconnect() {
      throw new Error("disconnect must not be called");
    },
    async listActions() {
      return [];
    },
    async executeAction() {
      throw new Error("executeAction must not be called");
    },
  };
}

describe("integration connect service errors", () => {
  test("rejects an unsafe return path before backend or database access", async () => {
    const service = createIntegrationService({
      managedBackends: [],
      delegatedBackends: [stubBackend(["linear"])],
    });

    try {
      await service.startConnect({
        orgId: "org-1",
        userId: "user-1",
        provider: "linear",
        returnTo: "https://attacker.example/settings",
        owner: { type: "user", userId: "user-1" },
      });
      throw new Error("expected startConnect to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(IntegrationServiceError);
      expect(error).toMatchObject({
        name: "IntegrationServiceError",
        status: 400,
        code: "invalid_return_to",
        message: "returnTo must be a same-origin relative path",
      });
    }
  });

  test("rejects a provider with no backend before database access", async () => {
    const service = createIntegrationService({ managedBackends: [], delegatedBackends: [] });

    try {
      await service.startConnect({
        orgId: "org-1",
        userId: "user-1",
        provider: "linear",
        returnTo: "/settings#integrations",
        owner: { type: "user", userId: "user-1" },
      });
      throw new Error("expected startConnect to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(IntegrationServiceError);
      expect(error).toMatchObject({
        name: "IntegrationServiceError",
        status: 409,
        code: "provider_not_connectable",
        message: "integration provider is not connectable",
      });
    }
  });

  test("explains when provider sign-in is not configured before database access", async () => {
    const service = createIntegrationService({
      managedBackends: [],
      delegatedBackends: [stubBackend([])],
    });

    try {
      await service.startConnect({
        orgId: "org-1",
        userId: "user-1",
        provider: "linear",
        returnTo: "/settings#integrations",
        owner: { type: "user", userId: "user-1" },
      });
      throw new Error("expected startConnect to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(IntegrationServiceError);
      expect(error).toMatchObject({
        name: "IntegrationServiceError",
        status: 503,
        code: "provider_oauth_not_configured",
        message: "Linear sign-in is not set up on this server. Ask an organization admin to configure it.",
      });
    }
  });
});
