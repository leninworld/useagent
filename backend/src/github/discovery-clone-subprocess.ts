import { readdir, stat } from "node:fs/promises";
import { cloneSkillFilesAtHead } from "../wiki-gen/clone";

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

const [remoteUrl, maxCandidatesText, maxFetchBytesText] = Bun.argv.slice(2);
if (!remoteUrl || !maxCandidatesText) {
  throw new Error("expected remote URL and candidate limit");
}
const maxFetchBytes = maxFetchBytesText ? Number.parseInt(maxFetchBytesText, 10) : undefined;

async function directorySize(path: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = `${path}/${entry.name}`;
    if (entry.isDirectory()) total += await directorySize(child);
    else total += (await stat(child)).size;
  }
  return total;
}

const maxCandidates = Number.parseInt(maxCandidatesText, 10);
if (!Number.isSafeInteger(maxCandidates) || maxCandidates < 1) {
  throw new Error("candidate limit must be a positive integer");
}

const cloned = await cloneSkillFilesAtHead(
  "local/fixture",
  {
    orgId: "org-test",
    token: null,
    owner: "local",
    source: "pat",
    connectionId: null,
  },
  maxCandidates,
  remoteUrl,
  undefined,
  maxFetchBytes,
);

let result: Record<string, unknown>;
try {
  result = {
    checkoutDir: cloned.dir,
    paths: cloned.paths,
    truncated: cloned.truncated,
    files: cloned.files,
    topLevelEntries: (await readdir(cloned.dir)).sort(),
    scratchSizeBytes: await directorySize(cloned.dir),
  };
} finally {
  await cloned.cleanup();
}

process.stdout.write(
  JSON.stringify({
    ...result,
    cleanedUp: !(await exists(cloned.dir)),
  }),
);
