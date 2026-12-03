import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createApp } from "./app";

const appRoutes = createApp().routes;

type Route = { method: string; path: string };

const DOCS_DIR = join(import.meta.dir, "../../docs-site/docs/api");
const TABLE_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "ANY",
  "WS",
]);

function normalizeRoute(method: string, path: string): Route {
  const normalizedPath =
    path
      .replaceAll("`", "")
      .replace(/:([A-Za-z0-9_]+)\{[^}]+\}/g, ":$1")
      .replace(/:[A-Za-z0-9_]+/g, ":param")
      .replace(/\/{2,}/g, "/")
      .replace(/\/\*$/, "")
      .replace(/\/$/, "") || "/";
  return {
    method: method === "ANY" ? "ALL" : method === "WS" ? "GET" : method,
    path: normalizedPath,
  };
}

function routeKey(route: Route): string {
  return `${route.method} ${route.path}`;
}

function markdownRoutes(markdown: string): Route[] {
  const routes: Route[] = [];
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    const method = cells[0]?.toUpperCase();
    const path = cells[1]?.replaceAll("`", "");
    if (method && path?.startsWith("/") && TABLE_METHODS.has(method)) {
      routes.push(normalizeRoute(method, path));
    }
  }
  return routes;
}

// These are mounted infrastructure endpoints, not the product API reference.
// Keep every exclusion here with the reason it is outside the reference.
const SKIPPED_ROUTES = [
  {
    matches: (path: string) => path === "/api/health",
    reason: "Deployment probes own the health endpoint.",
  },
  {
    matches: (path: string) =>
      path === "/api/auth" || path.startsWith("/api/auth/"),
    reason: "Better Auth owns its handler surface.",
  },
  {
    matches: (path: string) => path.startsWith("/api/internal/"),
    reason: "Internal services authenticate these routes directly.",
  },
  {
    matches: (path: string) => path.startsWith("/api/slack/"),
    reason: "Slack owns this signed webhook surface.",
  },
  {
    matches: (path: string) => path === "/v2" || path.startsWith("/v2/"),
    reason: "Runners use the private image registry gateway.",
  },
] as const;

function skipped(path: string): boolean {
  return SKIPPED_ROUTES.some((entry) => entry.matches(path));
}

describe("API reference", () => {
  test("matches every mounted product route in both directions", async () => {
    const files = (await readdir(DOCS_DIR)).filter((file) =>
      file.endsWith(".mdx"),
    );
    const documented = new Set<string>();
    const documentedAny = new Set<string>();
    for (const file of files) {
      const markdown = await readFile(join(DOCS_DIR, file), "utf8");
      for (const route of markdownRoutes(markdown)) {
        if (skipped(route.path)) continue;
        const key = routeKey(route);
        documented.add(key);
        if (route.method === "ALL") documentedAny.add(key);
      }
    }

    // A real ALL path ending in "*" is a wildcard registration and counts only
    // when an ANY row documents it; an undocumented .all("/x/*") looks like middleware.
    const mounted = new Set(
      appRoutes
        .filter(
          ({ method, path }) =>
            method !== "ALL" ||
            !path.endsWith("*") ||
            documentedAny.has(routeKey(normalizeRoute(method, path))),
        )
        .map(({ method, path }) => normalizeRoute(method, path))
        .filter((route) => !skipped(route.path))
        .map(routeKey),
    );

    const documentedButNotMounted = [...documented]
      .filter((route) => !mounted.has(route))
      .sort();
    const mountedButNotDocumented = [...mounted]
      .filter((route) => !documented.has(route))
      .sort();

    expect({
      documentedButNotMounted,
      mountedButNotDocumented,
    }).toEqual({
      documentedButNotMounted: [],
      mountedButNotDocumented: [],
    });
  });
});
