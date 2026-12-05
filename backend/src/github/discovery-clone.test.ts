import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { cloneSkillFilesAtHead } from "../wiki-gen/clone";
import { gitAuthEnv, redactGitError, skillScanGitEnv } from "../wiki-gen/clone";
import { discoverSkillFiles } from "./discovery";

const exec = promisify(execFile);
const access = {
  orgId: "org-test",
  token: null,
  owner: "local",
  source: "pat" as const,
  connectionId: null,
};

interface CloneResult {
  checkoutDir: string;
  paths: string[];
  truncated: boolean;
  files: Array<{ path: string; sizeBytes: number; text: string }>;
  topLevelEntries: string[];
  scratchSizeBytes: number;
  cleanedUp: boolean;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function runRealClone(
  remoteUrl: string,
  maxCandidates: number,
  maxFetchBytes?: number,
): CloneResult {
  const args = [
    process.execPath,
    join(import.meta.dir, "discovery-clone-subprocess.ts"),
    remoteUrl,
    String(maxCandidates),
  ];
  if (maxFetchBytes !== undefined) args.push(String(maxFetchBytes));
  const child = Bun.spawnSync(args);
  if (child.exitCode !== 0) {
    throw new Error(child.stderr.toString() || `clone subprocess exited ${child.exitCode}`);
  }
  return JSON.parse(child.stdout.toString()) as CloneResult;
}

describe("cloneSkillFilesAtHead", () => {
  test("scopes credentials and disables expansion during skill scans", () => {
    const token = "secret-token";
    const env = skillScanGitEnv(token);
    const configs = new Map(
      Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, index) => [
        env[`GIT_CONFIG_KEY_${index}`],
        env[`GIT_CONFIG_VALUE_${index}`],
      ]),
    );
    expect(configs.get("http.https://github.com/.extraHeader")).toBe(
      `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
    );
    expect(configs.has("http.extraHeader")).toBe(false);
    expect(configs.get("filter.lfs.smudge")).toBe("");
    expect(configs.get("filter.lfs.process")).toBe("");
    expect(configs.get("filter.lfs.required")).toBe("false");
    expect(configs.get("submodule.recurse")).toBe("false");
    expect(configs.get("protocol.allow")).toBe("never");
    expect(configs.get("protocol.https.allow")).toBe("always");
    expect(configs.has("protocol.file.allow")).toBe(false);
    expect(env.GIT_LFS_SKIP_SMUDGE).toBe("1");

    const testEnv = skillScanGitEnv(token, true);
    const testConfigs = new Map(
      Array.from({ length: Number(testEnv.GIT_CONFIG_COUNT) }, (_, index) => [
        testEnv[`GIT_CONFIG_KEY_${index}`],
        testEnv[`GIT_CONFIG_VALUE_${index}`],
      ]),
    );
    expect(testConfigs.get("protocol.file.allow")).toBe("always");
    expect(gitAuthEnv(token).GIT_CONFIG_KEY_0).toBe(
      "http.https://github.com/.extraHeader",
    );
  });

  test("redacts raw, basic, and authorization-header credentials", () => {
    const token = "secret-token";
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    const redacted = redactGitError(
      new Error(`Authorization: Basic ${basic}\n${basic}\nx-access-token:${token}\n${token}`),
      token,
    );
    expect(redacted).not.toContain(token);
    expect(redacted).not.toContain(basic);
    expect(redacted).not.toContain("Authorization: Basic");
  });

  test("reads only regular skill blobs from a partial clone without a worktree", async () => {
    const root = await mkdtemp(join(tmpdir(), "skill-partial-clone-test-"));
    const source = join(root, "source");
    const bare = join(root, "remote.git");
    const files: Record<string, string | Buffer> = {
      ".claude/skills/a/SKILL.md": "# Claude skill\n",
      ":!evil/SKILL.md": "# Literal skill\n",
      "SKILL.md": "# Root skill\n",
      "docs/notSKILL.md": "# Not a skill\n",
      "lower/skill.md": "# Lower skill\n",
      "target.md": "# Symlink target\n",
      "x/y/SKILL.md": "# Nested skill\n",
      "big.bin": Buffer.alloc(5 * 1024 * 1024, 0x62),
    };
    try {
      await mkdir(source, { recursive: true });
      for (const [path, contents] of Object.entries(files)) {
        const absolute = join(source, path);
        await mkdir(dirname(absolute), { recursive: true });
        await writeFile(absolute, contents);
      }
      await mkdir(join(source, "linked"), { recursive: true });
      await symlink("../target.md", join(source, "linked", "SKILL.md"));
      expect(await exists(source)).toBe(true);
      expect(await exists(join(source, "big.bin"))).toBe(true);

      await exec("git", ["init", "-q", "-b", "main", source]);
      await exec("git", ["-C", source, "config", "user.name", "Test User"]);
      await exec("git", ["-C", source, "config", "user.email", "test@example.com"]);
      await exec("git", ["-C", source, "add", "."]);
      await exec("git", ["-C", source, "commit", "-q", "-m", "fixture"]);
      await exec("git", ["clone", "-q", "--bare", source, bare]);
      await exec("git", ["-C", bare, "config", "uploadpack.allowFilter", "true"]);
      await exec("git", ["-C", bare, "config", "uploadpack.allowAnySHA1InWant", "true"]);
      expect(await exists(bare)).toBe(true);

      const expectedPaths = [
        ".claude/skills/a/SKILL.md",
        ":!evil/SKILL.md",
        "SKILL.md",
        "lower/skill.md",
        "x/y/SKILL.md",
      ].sort((a, b) => a.localeCompare(b));
      const expectedContents: Record<string, string> = {
        ".claude/skills/a/SKILL.md": "# Claude skill\n",
        ":!evil/SKILL.md": "# Literal skill\n",
        "SKILL.md": "# Root skill\n",
        "lower/skill.md": "# Lower skill\n",
        "x/y/SKILL.md": "# Nested skill\n",
      };
      const cloned = runRealClone(pathToFileURL(bare).href, 1000);
      expect(cloned.paths).toEqual(expectedPaths);
      expect(cloned.truncated).toBe(false);
      expect(cloned.files).toEqual(
        expectedPaths.map((path) => ({
          path,
          sizeBytes: Buffer.byteLength(expectedContents[path]!),
          text: expectedContents[path]!,
        })),
      );
      expect(cloned.topLevelEntries).toEqual([".git"]);
      expect(cloned.cleanedUp).toBe(true);
      expect(await exists(cloned.checkoutDir)).toBe(false);

      const limited = runRealClone(pathToFileURL(bare).href, 2);
      expect(limited.paths).toEqual(expectedPaths.slice(0, 2));
      expect(limited.truncated).toBe(true);
      expect(limited.cleanedUp).toBe(true);
      expect(await exists(limited.checkoutDir)).toBe(false);

      await expect(
        cloneSkillFilesAtHead(
          "local/fixture",
          {
            orgId: "org-test",
            token: null,
            owner: "local",
            source: "pat",
            connectionId: null,
          },
          1000,
          pathToFileURL(bare).href,
          1,
        ),
      ).rejects.toThrow("failed to clone local/fixture: timed out after 1 ms");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("deduplicates repeated blobs and enforces the aggregate fetch cap", async () => {
    const root = await mkdtemp(join(tmpdir(), "skill-repeated-blob-test-"));
    const source = join(root, "source");
    const bare = join(root, "remote.git");
    const big = Buffer.alloc(5 * 1024 * 1024, 0x62);
    const smallA = Buffer.from("# Small A\n");
    const smallB = Buffer.from("# Small B\n");
    try {
      await exec("git", ["init", "-q", "-b", "main", source]);
      const commands = [
        Buffer.from(`blob\nmark :1\ndata ${big.length}\n`),
        big,
        Buffer.from(`\nblob\nmark :2\ndata ${smallA.length}\n`),
        smallA,
        Buffer.from(`\nblob\nmark :3\ndata ${smallB.length}\n`),
        smallB,
        Buffer.from(
          `\ncommit refs/heads/main\nauthor Test User <test@example.com> 0 +0000\ncommitter Test User <test@example.com> 0 +0000\ndata 7\nfixture\n${Array.from({ length: 999 }, (_, index) => `M 100644 :1 d${index}/SKILL.md`).join("\n")}\nM 100644 :2 a-small/SKILL.md\nM 100644 :3 b-small/SKILL.md\n\ndone\n`,
        ),
      ];
      const imported = Bun.spawnSync(["git", "-C", source, "fast-import", "--quiet"], {
        stdin: Buffer.concat(commands),
      });
      expect(imported.exitCode).toBe(0);
      await exec("git", ["clone", "-q", "--bare", source, bare]);
      await exec("git", ["-C", bare, "config", "uploadpack.allowFilter", "true"]);
      await exec("git", ["-C", bare, "config", "uploadpack.allowAnySHA1InWant", "true"]);

      const cloned = runRealClone(pathToFileURL(bare).href, 1000);
      expect(cloned.paths).toHaveLength(1000);
      expect(cloned.truncated).toBe(true);
      expect(cloned.files.filter((file) => file.text === null)).toHaveLength(998);
      expect(cloned.files.find((file) => file.path === "a-small/SKILL.md")?.text).toBe(
        "# Small A\n",
      );
      expect(cloned.files.find((file) => file.path === "b-small/SKILL.md")?.text).toBe(
        "# Small B\n",
      );
      expect(cloned.files.find((file) => file.text === null)?.sizeBytes).toBe(5 * 1024 * 1024);
      expect(cloned.topLevelEntries).toEqual([".git"]);
      console.info(`repeated-blob scratch size: ${cloned.scratchSizeBytes} bytes`);
      expect(cloned.scratchSizeBytes).toBeLessThan(10 * 1024 * 1024);

      await expect(
        discoverSkillFiles("local/fixture", access, {
          remoteUrl: pathToFileURL(bare).href,
          maxFetchBytes: 1024,
        }),
      ).rejects.toMatchObject({
        kind: "too_large",
        message: "local/fixture has more SKILL.md content than one scan reads (over 64 MB).",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
