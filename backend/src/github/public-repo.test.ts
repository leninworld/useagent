import { afterEach, describe, expect, test } from "bun:test";
import type { GithubRepositoryAccess } from "./auth";
import { DiscoveryError, isPublicRepo } from "./discovery";

const originalFetch = globalThis.fetch;
const access: GithubRepositoryAccess = {
  orgId: "org-test",
  token: "token-for-org-test",
  owner: "acme",
  source: "pat",
  connectionId: null,
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("isPublicRepo", () => {
  test("accepts a public repository and sends the org token", async () => {
    const authorizations: Array<string | null> = [];
    globalThis.fetch = (async (
      _input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ) => {
      authorizations.push(new Headers(init?.headers).get("authorization"));
      return Response.json({ private: false, visibility: "public" });
    }) as unknown as typeof fetch;

    expect(await isPublicRepo("pub/skills", access)).toBe(true);
    expect(authorizations).toEqual(["Bearer token-for-org-test"]);
  });

  test("accepts a public repository when visibility is absent", async () => {
    globalThis.fetch = (async () => Response.json({ private: false })) as unknown as typeof fetch;
    expect(await isPublicRepo("pub/skills", access)).toBe(true);
  });

  test("rejects a private repository", async () => {
    globalThis.fetch = (async () => Response.json({ private: true })) as unknown as typeof fetch;
    expect(await isPublicRepo("acme/hidden", access)).toBe(false);
  });

  test("rejects an internal repository", async () => {
    globalThis.fetch = (async () =>
      Response.json({ private: false, visibility: "internal" })) as unknown as typeof fetch;
    expect(await isPublicRepo("acme/internal", access)).toBe(false);
  });

  test("returns false for a missing repository", async () => {
    globalThis.fetch = (async () =>
      new Response("not found", { status: 404 })) as unknown as typeof fetch;
    expect(await isPublicRepo("pub/missing", access)).toBe(false);
  });

  test("returns false for an unexpected successful status", async () => {
    globalThis.fetch = (async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
    expect(await isPublicRepo("pub/empty", access)).toBe(false);
  });

  test("returns false for a malformed successful response", async () => {
    globalThis.fetch = (async () =>
      new Response("{", {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    expect(await isPublicRepo("pub/malformed", access)).toBe(false);
  });

  test("returns false for a non-object successful response", async () => {
    globalThis.fetch = (async () => Response.json(null)) as unknown as typeof fetch;
    expect(await isPublicRepo("pub/no-object", access)).toBe(false);
  });

  test("throws an upstream DiscoveryError for a GitHub failure", async () => {
    globalThis.fetch = (async () =>
      new Response("failed", { status: 500 })) as unknown as typeof fetch;
    try {
      await isPublicRepo("pub/failing", access);
      throw new Error("expected isPublicRepo to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(DiscoveryError);
      expect((error as DiscoveryError).kind).toBe("upstream");
    }
  });

  test("rejects a malformed repository reference before fetching", async () => {
    let fetched = false;
    globalThis.fetch = (async () => {
      fetched = true;
      return Response.json({ private: false });
    }) as unknown as typeof fetch;
    try {
      await isPublicRepo("not-a-repo", access);
      throw new Error("expected isPublicRepo to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(DiscoveryError);
      expect((error as DiscoveryError).kind).toBe("bad_request");
    }
    expect(fetched).toBe(false);
  });
});
