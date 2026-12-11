// Fail-closed matching for interpreters and task runners. These programs can
// execute code that the control plane cannot inspect before approving it.

export const SAFE_OPS_INTERPRETER_PROGRAMS = [
  "python", "python3", "pypy", "pypy3", "node", "nodejs", "perl", "ruby", "php", "deno",
] as const;

export const SAFE_OPS_TASK_RUNNER_PROGRAMS = [
  "npm", "pnpm", "yarn", "bun", "cargo", "go", "make", "just", "npx", "bunx",
  "deno", "pip", "poetry", "uv", "gradle", "gradlew", "mvn", "rake", "composer",
] as const;

export const SAFE_OPS_REMOTE_COMMAND_PROGRAMS = ["ssh"] as const;
export const SAFE_OPS_AWK_PROGRAMS = ["awk", "gawk", "mawk", "nawk"] as const;

const METADATA_FLAGS = new Set(["--version", "-V", "-v", "--help", "-h"]);
const VERSIONED_INTERPRETER = /^(?:python|pypy|ruby|php|perl)\d*(?:\.\d+)*$/;
const VERSIONED_PIP = /^pip\d*(?:\.\d+)*$/;

export function safeOpsRunnerProgramMatches(ruleId: string, program: string): boolean {
  if (ruleId === "execute.interpreter") {
    return VERSIONED_INTERPRETER.test(program) ||
      (SAFE_OPS_INTERPRETER_PROGRAMS as readonly string[]).includes(program);
  }
  if (ruleId === "execute.remote-command") {
    return (SAFE_OPS_REMOTE_COMMAND_PROGRAMS as readonly string[]).includes(program);
  }
  if (ruleId === "execute.awk") {
    return (SAFE_OPS_AWK_PROGRAMS as readonly string[]).includes(program);
  }
  if (ruleId !== "execute.task-runner") return false;
  return VERSIONED_PIP.test(program) ||
    (SAFE_OPS_TASK_RUNNER_PROGRAMS as readonly string[]).includes(program);
}

function awkProgramTexts(args: readonly string[]): readonly string[] {
  const programs: string[] = [];
  let hasExplicitProgram = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "-e" || arg === "--source") {
      if (args[index + 1] !== undefined) programs.push(args[++index]!);
      hasExplicitProgram = true;
      continue;
    }
    if (arg.startsWith("--source=")) {
      programs.push(arg.slice("--source=".length));
      hasExplicitProgram = true;
      continue;
    }
    if (["-f", "--file", "-F", "--field-separator", "-v", "--assign", "-W"].includes(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    if (!hasExplicitProgram) programs.push(arg);
    break;
  }
  return programs;
}

function safeOpsAwkInvocationMatches(args: readonly string[]): boolean {
  const opaqueSyntax = ["system(", "| \"", "|&", "> \"", ">> \""];
  return awkProgramTexts(args).some((program) => opaqueSyntax.some((syntax) => program.includes(syntax)));
}

export function safeOpsProgramMatches(
  ruleId: string,
  rulePrograms: readonly string[],
  program: string,
): boolean {
  return rulePrograms.some((name) => name.endsWith("*")
    ? program.startsWith(name.slice(0, -1))
    : name === program) || safeOpsRunnerProgramMatches(ruleId, program);
}

export function safeOpsRunnerInvocationMatches(
  ruleId: string,
  program: string,
  args: readonly string[],
): boolean {
  if (!safeOpsRunnerProgramMatches(ruleId, program)) return false;
  if (args.length === 1 && METADATA_FLAGS.has(args[0]!)) return false;
  if (ruleId === "execute.remote-command") return true;
  if (ruleId === "execute.awk") return safeOpsAwkInvocationMatches(args);
  if (ruleId === "execute.interpreter") return true;
  if (program === "deno") return args[0] === "task";
  if (VERSIONED_PIP.test(program)) return args[0] === "install";
  if (program === "poetry" || program === "uv") return args[0] === "run";
  return true;
}
