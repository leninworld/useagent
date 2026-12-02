import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { skills } from "../db/schema";
import { selectSkillList } from "./repo";

const listColumns = [
  "id",
  "org_id",
  "name",
  "kind",
  "description",
  "tags",
  "current_version",
  "source_repo",
  "source_path",
  "source_sha",
  "usage_count",
  "last_run_at",
  "created_at",
  "updated_at",
];

describe("skill list query", () => {
  test("selects every summary column without sections", () => {
    const query = selectSkillList(eq(skills.orgId, "org-1")).toSQL();

    expect(query.sql).not.toContain('"sections"');
    for (const column of listColumns) expect(query.sql).toContain(`"${column}"`);
    expect(query.sql).toContain(
      'order by "skills"."created_at" desc, "skills"."id" desc',
    );
    expect(query.params).toEqual(["org-1"]);
  });

  test("omits the where clause when no filter is provided", () => {
    const query = selectSkillList(undefined).toSQL();

    expect(query.sql).not.toContain(" where ");
    expect(query.params).toEqual([]);
  });
});
