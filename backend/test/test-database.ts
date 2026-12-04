/**
 * The one place the unit suite decides which database it owns. `prepare-db.ts`
 * (DROP + CREATE before `bun test`) and `preload.ts` (DATABASE_URL for every app
 * module) both read it, so the database that gets reset is always the database
 * the suite then runs against. Honouring TEST_DATABASE_URL here is what lets two
 * people share one Postgres server without one suite dropping the other's data.
 */
export const DEFAULT_TEST_DATABASE_URL = "postgres://postgres@localhost:5432/useagent_test";

export function testDatabaseUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  return env.TEST_DATABASE_URL?.trim() || DEFAULT_TEST_DATABASE_URL;
}

/** The database name from the URL path. It is interpolated into DROP/CREATE
 *  DATABASE, so anything but a plain identifier is refused up front. */
export function testDatabaseName(url: string): string {
  let name: string;
  try {
    name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    throw new Error(`TEST_DATABASE_URL is not a valid URL: "${url}"`);
  }
  if (!/^[a-z_][a-z0-9_]{0,62}$/i.test(name)) {
    throw new Error(`TEST_DATABASE_URL must name a plain database identifier, got "${name}"`);
  }
  return name;
}

/** Actionable guidance for a test database that cannot be reached. */
export function postgresConnectionHelp(hosts: readonly string[], ports: readonly number[]): string {
  const endpoints = hosts.map((host, index) => {
    const displayHost = host.includes(":") && !(host.startsWith("[") && host.endsWith("]"))
      ? `[${host}]`
      : host;
    return `${displayHost}:${ports[index]}`;
  }).join(", ");
  return [
    `Backend tests could not reach Postgres at ${endpoints}.`,
    "Start a local Postgres with pgvector. If you created the useagent-pg container before:",
    "  docker start useagent-pg",
    "Otherwise create it:",
    "  docker run -d --name useagent-pg -p 127.0.0.1:5432:5432 \\",
    "    -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:pg16",
    "Or point the tests at another Postgres server:",
    "  TEST_ADMIN_URL     the admin connection that creates the test database",
    "  TEST_DATABASE_URL  the database the suite runs against",
  ].join("\n");
}
