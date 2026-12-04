import { existsSync, mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const workspaceRoot = resolve(import.meta.dir, "..");
const sourceRoot = existsSync(resolve(workspaceRoot, "frontend"))
  ? workspaceRoot
  : resolve(workspaceRoot, "source");
const playwrightEntry = resolve(sourceRoot, "frontend/node_modules/playwright-core/index.mjs");
if (!existsSync(playwrightEntry)) {
  throw new Error(`playwright-core is missing at ${playwrightEntry}`);
}
const { chromium } = await import(pathToFileURL(playwrightEntry).href);

const baseUrl = process.env.PRODUCT_SCREENSHOT_BASE_URL ?? "http://localhost:3400";
const password = process.env.PRODUCT_SCREENSHOT_PASSWORD;
if (!password) throw new Error("PRODUCT_SCREENSHOT_PASSWORD is required");

const outputDir = resolve(sourceRoot, "docs-site/public/screenshots");
mkdirSync(outputDir, { recursive: true });

const expectedFiles = [
  "artifacts.png",
  "automations.png",
  "bots.png",
  "dashboard.png",
  "knowledge-and-wiki.png",
  "learnings.png",
  "memory-hub.png",
  "review-and-apps.png",
  "secrets.png",
  "session-view.png",
  "settings.png",
  "skills-and-playbooks.png",
  "task-composer.png",
  "tasks.png",
  "themes-and-design.png",
];
const maxBytes = 300 * 1024;

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const context = await browser.newContext({
  baseURL: baseUrl,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: "light",
  reducedMotion: "reduce",
});
await context.addInitScript(() => {
  localStorage.setItem("theme", "light");
  document.documentElement.classList.remove(
    "dark",
    "dusk",
    "aura",
    "harbor",
    "phosphor",
    "phosphor-light",
    "sakura",
    "sakura-night",
    "slate",
    "ember",
    "neobrutal",
  );
  document.documentElement.classList.add("light");
});

const page = await context.newPage();
const activeRequests = new Set();
const ignoredStreams = new Set();
const isLongLived = (request) => {
  const url = new URL(request.url());
  return request.resourceType() === "eventsource"
    || request.resourceType() === "websocket"
    || url.pathname.endsWith("/thread-events")
    || url.pathname === "/api/runs/changes";
};
page.on("request", (request) => {
  if (isLongLived(request)) ignoredStreams.add(new URL(request.url()).pathname);
  else activeRequests.add(request);
});
const requestDone = (request) => activeRequests.delete(request);
page.on("requestfinished", requestDone);
page.on("requestfailed", requestDone);

async function waitForAppNetworkIdle() {
  const deadline = Date.now() + 30_000;
  let idleSince = 0;
  while (Date.now() < deadline) {
    if (activeRequests.size === 0) {
      if (idleSince === 0) idleSince = Date.now();
      if (Date.now() - idleSince >= 750) {
        console.log(
          `[capture] network idle; ignored live streams: ${[...ignoredStreams].join(", ") || "none"}`,
        );
        return;
      }
    } else {
      idleSince = 0;
    }
    await page.waitForTimeout(100);
  }
  const pending = [...activeRequests].map((request) => request.url());
  throw new Error(`Network did not become idle. Pending requests: ${pending.join(", ")}`);
}

async function browserJson(path, init = {}) {
  return page.evaluate(
    async ({ path, init }) => {
      const response = await fetch(path, {
        method: init.method ?? "GET",
        credentials: "include",
        headers: {
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...(init.headers ?? {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      const text = await response.text();
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      return { ok: response.ok, status: response.status, body };
    },
    { path, init },
  );
}

async function api(path, init = {}, label = path) {
  const response = await browserJson(path, init);
  if (!response.ok) {
    throw new Error(`${label} failed with ${response.status}: ${JSON.stringify(response.body)}`);
  }
  console.log(`[seed] ${label}: ${response.status}`);
  return response.body;
}

await page.goto(`${baseUrl}/login`, { waitUntil: "domcontentloaded" });
const signup = await browserJson("/api/auth/sign-up/email", {
  method: "POST",
  body: { name: "Ada Lovelace", email: "ada@example.com", password },
});
if (!signup.ok) {
  throw new Error(`Made-up account sign-up failed with ${signup.status}: ${JSON.stringify(signup.body)}`);
}
const session = await api("/api/auth/get-session", {}, "verify Ada Lovelace session");
if (session?.user?.name !== "Ada Lovelace" || session?.user?.email !== "ada@example.com") {
  throw new Error("The authenticated session is not the made-up screenshot account");
}
console.log("[auth] signed in as Ada Lovelace in the personal workspace created by sign-up");

const workspaceEnvelope = await api("/api/team/workspaces", {}, "read Ada Lovelace workspace");
const activeWorkspace = workspaceEnvelope?.workspaces?.find(
  (workspace) => workspace.id === workspaceEnvelope.activeOrganizationId,
);
if (!activeWorkspace?.id || activeWorkspace.defaultName !== true) {
  throw new Error("Ada Lovelace's active workspace is not in the expected first-run state");
}
await api(
  "/api/auth/organization/update",
  {
    method: "POST",
    body: { organizationId: activeWorkspace.id, data: { name: "Ada's workspace" } },
  },
  "complete first-run workspace setup",
);
const configuredWorkspaceEnvelope = await api(
  "/api/team/workspaces",
  {},
  "verify first-run workspace setup",
);
const configuredWorkspace = configuredWorkspaceEnvelope?.workspaces?.find(
  (workspace) => workspace.id === configuredWorkspaceEnvelope.activeOrganizationId,
);
if (configuredWorkspace?.defaultName !== false || configuredWorkspace?.name !== "Ada's workspace") {
  throw new Error("The real workspace API did not clear Ada Lovelace's first-run state");
}

const runPrompts = [
  "Draft a launch checklist",
  "Summarize the README in three bullets",
  "Review the release notes for action items",
];
const runs = [];
for (const [index, prompt] of runPrompts.entries()) {
  const created = await api(
    "/api/runs",
    {
      method: "POST",
      headers: { "Idempotency-Key": `product-screenshot-run-${index + 1}` },
      body: { prompt },
    },
    `create mock run ${index + 1}`,
  );
  runs.push({ id: created.id, prompt });
}

for (const run of runs) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const body = await api(`/api/runs/${run.id}?thread=1`, {}, `poll run ${run.id}`);
    const status = body?.thread?.find((item) => item.id === run.id)?.status;
    if (status === "completed") break;
    if (status === "failed" || status === "cancelled") {
      throw new Error(`Run ${run.id} settled as ${status}`);
    }
    await page.waitForTimeout(150);
  }
  const final = await api(`/api/runs/${run.id}`, {}, `verify run ${run.id}`);
  if (final?.status !== "completed") throw new Error(`Run ${run.id} did not complete in time`);
}

async function waitForCompletedRun(runId, label) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const body = await api(`/api/runs/${runId}`, {}, `poll ${label}`);
    if (body?.status === "completed") return;
    if (body?.status === "failed" || body?.status === "cancelled") {
      throw new Error(`${label} settled as ${body.status}`);
    }
    await page.waitForTimeout(150);
  }
  throw new Error(`${label} did not complete in time`);
}

const launchSkill = await api(
  "/api/skills",
  {
    method: "POST",
    body: {
      name: "Launch review",
      kind: "skill",
      description: "Check a launch plan for owners, dates, risks, and follow-up.",
      tags: ["launch", "review"],
      sections: {
        overview: ["Read the launch goal and constraints."],
        procedure: ["Check owners and dates.", "List risks and follow-up."],
        verify: ["Confirm every action has an owner."],
      },
    },
  },
  "create launch review skill",
);
await api(
  "/api/skills",
  {
    method: "POST",
    body: {
      name: "Weekly release briefing",
      kind: "playbook",
      description: "Prepare a short weekly release briefing from finished work.",
      tags: ["release", "weekly"],
      sections: {
        overview: ["Collect finished work and open risks."],
        procedure: ["Group changes by audience.", "Write the three next actions."],
        verify: ["Keep the briefing grounded in finished work."],
      },
    },
  },
  "create weekly release playbook",
);

const botEnvelope = await api(
  "/api/bots",
  {
    method: "POST",
    body: {
      name: "Release guide",
      title: "Keeps launch work organized",
      rules: "Use short checklists. Name owners and dates. Ask before sending messages.",
      engine: "mock",
      skillIds: [launchSkill.id],
      repos: [],
      memoryScope: "org",
      avatarTone: "blue",
      avatarIcon: "robot",
    },
  },
  "create release guide bot",
);
const bot = botEnvelope.bot;
const botRun = await api(
  `/api/bots/${bot.id}/messages`,
  {
    method: "POST",
    headers: { "Idempotency-Key": "product-screenshot-bot-message" },
    body: { text: "Prepare the launch review for this week" },
  },
  "start the bot home thread",
);
await waitForCompletedRun(botRun.id, "bot home run");
await api(
  `/api/bots/${bot.id}/routines`,
  {
    method: "POST",
    body: {
      name: "Weekly launch review",
      prompt: "Review launch tasks and list the next owners",
      cron: "0 9 * * 1",
      timezone: "UTC",
      enabled: false,
    },
  },
  "create paused bot routine",
);

await api(
  "/api/automations",
  {
    method: "POST",
    body: {
      name: "Monday release summary",
      prompt: "Summarize finished release work and open risks",
      cron: "30 9 * * 1",
      timezone: "UTC",
      engine: "mock",
    },
  },
  "create paused automation",
);

const project = await api(
  "/api/projects",
  {
    method: "POST",
    body: { key: "useagent/docs", display_name: "UseAgent docs", repo_full_name: "useagent/docs" },
  },
  "create screenshot project",
);
const taskSeeds = [
  ["Draft the launch notes", "Owner: Ada. Due Friday.", "todo"],
  ["Review the Product docs", "Check every Product page has a screenshot.", "in_progress"],
  ["Confirm the release checklist", "Every item has an owner and a date.", "done"],
];
for (const [title, body, status] of taskSeeds) {
  await api(
    "/api/tasks",
    {
      method: "POST",
      body: {
        project_id: project.id,
        title,
        body,
        status,
      },
    },
    `create ${status} task`,
  );
}

const knowledgeSeeds = [
  ["Release notes use plain language", "Use short headings and name the next action."],
  ["Launch reviews need owners", "Every launch checklist item needs one named owner and a date."],
];
for (const [index, [name, content]] of knowledgeSeeds.entries()) {
  await api(
    "/api/knowledge/ingest",
    {
      method: "POST",
      body: {
        meta: {
          source_type: "document",
          external_id: `product-screenshot-knowledge-${index + 1}`,
          connector_instance_id: "manual:product-screenshots",
          created_at: new Date().toISOString(),
          domain: "UseAgent docs",
        },
        text: `${name}\n\n${content}`,
      },
    },
    `ingest knowledge entry ${index + 1}`,
  );
}

const wikiEnvelope = await api(
  "/api/knowledge/documents",
  {
    method: "POST",
    body: {
      title: "Release workflow",
      content: "# Release workflow\n\nReview the checklist, name each owner, and record the next action.",
      collection: "UseAgent docs",
      slug: "release-workflow",
      source: "product-screenshot-seed",
    },
  },
  "create wiki document",
);
await api(
  `/api/knowledge/documents/${wikiEnvelope.document.id}/publish`,
  { method: "POST", body: {} },
  "publish wiki document",
);

await api(
  "/api/secrets/DOCS_PREVIEW_TOKEN",
  { method: "PUT", body: { value: "fake-screenshot-value", kind: "env" } },
  "store fake secret metadata",
);

await api(
  "/api/artifacts",
  {
    method: "POST",
    body: {
      run_id: runs[0].id,
      thread_id: runs[0].id,
      kind: "document",
      name: "launch-checklist.docx",
    },
  },
  "create launch checklist artifact",
);
await api(
  "/api/artifacts",
  {
    method: "POST",
    body: {
      run_id: runs[1].id,
      thread_id: runs[1].id,
      kind: "spreadsheet",
      name: "release-actions.xlsx",
    },
  },
  "create release actions artifact",
);

const captureTimeStyle = `
  nextjs-portal,
  [data-nextjs-toast],
  [data-next-badge-root],
  #__next-build-watcher {
    display: none !important;
  }
`;

async function waitForHeading(spec) {
  const locator = spec.headingText
    ? page.getByText(spec.heading, { exact: true })
    : page.getByRole("heading", { name: spec.heading, exact: true });
  await locator.first().waitFor({ state: "visible", timeout: 30_000 });
  console.log(`[capture] main heading ready: ${spec.heading}`);
}

async function dismissScriptedEngineNotice(name) {
  // The dev scripted engine (mock) is not in the frontend engine catalog, so a
  // thread or bot that uses it shows the provider status notice. Dismiss only
  // that notice, with its own close button, and say so in the log.
  const buttons = page.locator('[data-session-ui="provider-status-banner"] button[aria-label^="Dismiss "][aria-label$=" status"]');
  const count = await buttons.count();
  for (let index = 0; index < count; index += 1) {
    const label = await buttons.nth(index).getAttribute("aria-label");
    await buttons.nth(index).click();
    console.log(`[capture] ${name}: dismissed the scripted engine notice (${label})`);
  }
  if (count > 0) await page.waitForTimeout(400);
}

async function dismissStartFreeNotice(name) {
  const notice = page.getByRole("region", { name: "Start free with OpenRouter", exact: true });
  if ((await notice.count()) === 0) return;
  await notice.getByRole("button", { name: "Dismiss", exact: true }).click();
  await notice.waitFor({ state: "hidden" });
  console.log(`[capture] ${name}: dismissed the Start free with OpenRouter banner with its close button`);
}

async function assertHealthyPage(name, { viewportOnly = false } = {}) {
  await dismissScriptedEngineNotice(name);
  const result = await page.evaluate(({ viewportOnly }) => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return style.visibility !== "hidden" && style.display !== "none" && box.width > 0 && box.height > 0;
    };
    const insideViewport = (element) => {
      const box = element.getBoundingClientRect();
      return box.bottom > 0 && box.right > 0
        && box.top < window.innerHeight && box.left < window.innerWidth;
    };
    const checked = (element) => visible(element) && (!viewportOnly || insideViewport(element));
    const loginForms = [...document.querySelectorAll("form")]
      // A sign-in form has a password field next to an email field; the Secrets
      // page's add form has a masked value field only, which is not a login.
      // The sign-in form is a password form whose submit button says sign in;
      // the Secrets and Settings pages have masked key fields that are not a login.
      .filter((form) => checked(form) && form.querySelector('input[type="password"]')
        && [...form.querySelectorAll('button, input[type="submit"]')]
          .some((button) => /^(sign in|log in|continue with email)/i.test((button.textContent || button.value || "").trim())))
      .map((form) => form.textContent?.trim() ?? "");
    const alerts = [...document.querySelectorAll('[role="alert"]')]
      .filter(checked)
      .map((element) => element.textContent?.trim() ?? "")
      .filter(Boolean);
    // Error-coloured text, not error-coloured controls (a red Dismiss button is fine).
    const errorClasses = [...document.querySelectorAll('[class*="text-error"]')]
      .filter((element) => !element.closest("button, a, [role=button], [role=menuitem]"))
      .filter(checked)
      .map((element) => element.textContent?.trim() ?? "")
      .filter(Boolean);
    const patterns = [
      /something went wrong/i,
      /failed to load/i,
      /backend (?:is )?(?:unavailable|unreachable)/i,
      /unable to (?:load|fetch|connect)/i,
      /an error occurred/i,
      /couldn't read/i,
      /could not/i,
      /page not found/i,
    ];
    const errorText = [...document.body.querySelectorAll("p, span, h1, h2, h3")]
      .filter((element) => checked(element) && element.children.length === 0)
      .map((element) => element.textContent?.trim() ?? "")
      .filter((text) => text && patterns.some((pattern) => pattern.test(text)));
    return {
      path: location.pathname,
      loginForms,
      alerts,
      errorClasses: [...new Set(errorClasses)],
      errorText: [...new Set(errorText)],
    };
  }, { viewportOnly });
  console.log(
    `[check] ${name}: path=${result.path}; login forms=${result.loginForms.length}; alerts=${result.alerts.length}; error classes=${result.errorClasses.length}; error text=${result.errorText.length}`,
  );
  if (result.path.startsWith("/login") || result.loginForms.length > 0) {
    throw new Error(`${name} shows the login page`);
  }
  if (result.alerts.length > 0 || result.errorClasses.length > 0 || result.errorText.length > 0) {
    throw new Error(
      `${name} shows an error state: ${[...result.alerts, ...result.errorClasses, ...result.errorText].join(" | ")}`,
    );
  }
}

async function writeBoundedScreenshot(spec) {
  const path = resolve(outputDir, spec.file);
  const height = spec.height ?? 800;
  await page.setViewportSize({ width: 1280, height });
  if (spec.fullPage) {
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    if (pageHeight > 2400) {
      throw new Error(`${spec.file} is ${pageHeight}px tall, above the 2400px full-page limit`);
    }
    await page.screenshot({ path, type: "png", animations: "disabled", fullPage: true });
  } else {
    await page.screenshot({ path, type: "png", animations: "disabled" });
  }
  const bytes = statSync(path).size;
  console.log(`[capture] ${spec.file}: ${bytes} bytes at 1280x${height}`);
  if (bytes > maxBytes) throw new Error(`${spec.file} is larger than 300 KB`);
}

const pages = [
  { file: "task-composer.png", path: "/agent/new", heading: "What do you want done?" },
  {
    file: "dashboard.png",
    path: "/dashboard",
    heading: "Welcome back",
    height: 2400,
    fullPage: true,
    afterLoad: async () => {
      const required = [
        ["Recent runs table", page.locator('[aria-label="Recent runs"]').first()],
        ["Fleet by project section", page.getByRole("heading", { name: "Fleet by project", exact: true })],
      ];
      for (const [label, locator] of required) {
        await locator.waitFor({ state: "visible" });
        const insideViewport = await locator.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= window.innerHeight;
        });
        if (!insideViewport) throw new Error(`dashboard.png does not show the full ${label}`);
      }
    },
  },
  {
    file: "session-view.png",
    path: `/session/${runs[0].id}`,
    heading: "Draft a launch checklist",
    headingText: true,
  },
  {
    file: "bots.png",
    path: `/bots/${bot.id}`,
    heading: "Release guide",
    headingText: true,
    height: 1100,
    afterLoad: async () => {
      await page.getByRole("button", { name: "Bot details" }).click();
      const drawer = page.getByRole("dialog");
      const panelHeader = drawer.getByRole("heading", { name: "Release guide", exact: true });
      const routinesHeading = drawer.getByRole("heading", { name: "Routines", exact: true });
      const routineRow = routinesHeading
        .locator("xpath=ancestor::section[1]")
        .locator(":scope > div.rounded-2xl")
        .filter({ hasText: "Weekly launch review" });
      await routineRow.waitFor({ state: "visible" });
      await drawer.evaluate((element) => {
        for (const candidate of [element, ...element.querySelectorAll("*")]) {
          if (candidate.scrollHeight > candidate.clientHeight) candidate.scrollTop = 0;
        }
      });
      await page.waitForTimeout(300);
      for (const [label, locator] of [
        ["panel header", panelHeader],
        ["Routines heading", routinesHeading],
        ["Weekly launch review routine", routineRow],
      ]) {
        const insideViewport = await locator.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return box.top >= 0 && box.left >= 0
            && box.bottom <= window.innerHeight && box.right <= window.innerWidth;
        });
        if (!insideViewport) throw new Error(`bots.png does not show the full ${label}`);
      }
    },
  },
  { file: "skills-and-playbooks.png", path: "/skills", heading: "Skills" },
  { file: "knowledge-and-wiki.png", path: "/knowledge", heading: "Knowledge" },
  { file: "memory-hub.png", path: "/memory", heading: "Memory" },
  { file: "learnings.png", path: "/learnings", heading: "Learnings" },
  { file: "artifacts.png", path: "/artifacts", heading: "Artifacts" },
  { file: "automations.png", path: "/agent/automations", heading: "Automations" },
  { file: "tasks.png", path: "/tasks?project=useagent%2Fdocs", heading: "Tasks" },
  { file: "secrets.png", path: "/secrets", heading: "Secrets" },
  {
    file: "settings.png",
    path: "/settings",
    heading: "Settings",
    height: 700,
    viewportOnlyErrors: true,
  },
  { file: "review-and-apps.png", path: "/apps", heading: "Apps" },
  {
    file: "themes-and-design.png",
    path: "/agent/new",
    heading: "What do you want done?",
    afterLoad: async () => {
      await page.getByRole("button", { name: "Change theme" }).click();
      await page.getByRole("menu", { name: "Theme" }).waitFor({ state: "visible" });
    },
  },
];

try {
  for (const spec of pages) {
    ignoredStreams.clear();
    await page.setViewportSize({ width: 1280, height: spec.height ?? 800 });
    await page.goto(`${baseUrl}${spec.path}`, { waitUntil: "domcontentloaded" });
    await waitForHeading(spec);
    await waitForAppNetworkIdle();
    await dismissScriptedEngineNotice(spec.file);
    await dismissStartFreeNotice(spec.file);
    if (spec.afterLoad) await spec.afterLoad();
    if (spec.afterLoad) await waitForAppNetworkIdle();
    await page.waitForTimeout(200);
    await assertHealthyPage(spec.file, { viewportOnly: spec.viewportOnlyErrors });
    if (spec.path === "/agent/new" && (await page.getByTestId("first-run-card").count()) > 0) {
      throw new Error(`${spec.file} still shows the first-run workspace notice after API setup`);
    }
    await page.addStyleTag({ content: captureTimeStyle });
    await writeBoundedScreenshot(spec);
  }

  const problems = [];
  for (const file of expectedFiles) {
    const path = resolve(outputDir, file);
    if (!existsSync(path)) problems.push(`${file} is missing`);
    else if (statSync(path).size > maxBytes) problems.push(`${file} is larger than 300 KB`);
  }
  console.log(`[check] expected screenshots checked: ${expectedFiles.length}`);
  if (problems.length > 0) throw new Error(problems.join("; "));
} finally {
  await context.close();
  await browser.close();
}

console.log(`[capture] wrote ${expectedFiles.length} checked screenshots to ${outputDir}`);
