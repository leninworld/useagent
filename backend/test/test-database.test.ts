import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TEST_DATABASE_URL,
  postgresConnectionHelp,
  testDatabaseName,
  testDatabaseUrl,
} from "./test-database";

describe("test database selection", () => {
  test("prepare-db resets the database TEST_DATABASE_URL points at, not a hardcoded name", () => {
    const url = "postgres://postgres@127.0.0.1:5433/useagent_fix_test_f";
    expect(testDatabaseUrl({ TEST_DATABASE_URL: url })).toBe(url);
    expect(testDatabaseName(testDatabaseUrl({ TEST_DATABASE_URL: url }))).toBe("useagent_fix_test_f");
  });

  test("falls back to the stock local database when the variable is unset or blank", () => {
    expect(testDatabaseUrl({})).toBe(DEFAULT_TEST_DATABASE_URL);
    expect(testDatabaseUrl({ TEST_DATABASE_URL: "  " })).toBe(DEFAULT_TEST_DATABASE_URL);
    expect(testDatabaseName(DEFAULT_TEST_DATABASE_URL)).toBe("useagent_test");
  });

  test("refuses names that are not plain identifiers before they reach DROP DATABASE", () => {
    expect(() => testDatabaseName("postgres://postgres@localhost:5432/")).toThrow(/plain database identifier/);
    expect(() => testDatabaseName("postgres://postgres@localhost:5432/a%20b")).toThrow(/plain database identifier/);
    expect(() => testDatabaseName("postgres://postgres@localhost:5432/x;drop")).toThrow(/plain database identifier/);
    expect(() => testDatabaseName("not a url")).toThrow(/valid URL/);
  });
});

describe("Postgres connection guidance", () => {
  test("names every resolved host and port", () => {
    expect(postgresConnectionHelp(
      ["db-1.example.test", "db-2.example.test"],
      [5544, 5545],
    )).toBe(
      "Backend tests could not reach Postgres at db-1.example.test:5544, db-2.example.test:5545.\n" +
      "Start a local Postgres with pgvector. If you created the useagent-pg container before:\n" +
      "  docker start useagent-pg\n" +
      "Otherwise create it:\n" +
      "  docker run -d --name useagent-pg -p 127.0.0.1:5432:5432 \\\n" +
      "    -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:pg16\n" +
      "Or point the tests at another Postgres server:\n" +
      "  TEST_ADMIN_URL     the admin connection that creates the test database\n" +
      "  TEST_DATABASE_URL  the database the suite runs against",
    );
  });

  test("wraps resolved IPv6 hosts in brackets", () => {
    expect(postgresConnectionHelp(["::1"], [6432])).toContain(
      "Backend tests could not reach Postgres at [::1]:6432.",
    );
  });

  test("uses plain variable guidance without an em dash", () => {
    const help = postgresConnectionHelp(["localhost"], [5432]);
    expect(help).toContain("TEST_ADMIN_URL     the admin connection that creates the test database");
    expect(help).toContain("TEST_DATABASE_URL  the database the suite runs against");
    expect(help).not.toContain("—");
  });
});

test("prepare-db prints guidance without a stack trace when Postgres is unreachable", async () => {
  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  const unusedPort = listener.port;
  listener.stop(true);

  const child = Bun.spawn({
    cmd: [process.execPath, "run", new URL("./prepare-db.ts", import.meta.url).pathname],
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      TEST_ADMIN_URL: `postgres://postgres@127.0.0.1:${unusedPort}/postgres`,
      TEST_DATABASE_URL: `postgres://postgres@127.0.0.1:${unusedPort}/useagent_test`,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, 5_000);
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  clearTimeout(timeout);

  expect(timedOut).toBe(false);
  expect(exitCode).not.toBe(0);
  expect(stderr).toContain(`Backend tests could not reach Postgres at 127.0.0.1:${unusedPort}.`);
  expect(stderr).toContain("TEST_ADMIN_URL     the admin connection that creates the test database");
  expect(stderr).toContain("TEST_DATABASE_URL  the database the suite runs against");
  expect(`${stdout}${stderr}`).not.toContain("    at ");
}, 10_000);
