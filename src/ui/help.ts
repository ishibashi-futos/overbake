import { describePattern, SERVICE_DEFAULTS } from "../service/config.ts";
import type { ServiceReady, ServiceRetry, TaskDefinition } from "../types.ts";

// platforms / cron の付加情報をタスク名・説明の後ろに付ける文字列を組み立てる。
// ungrouped / グループ表示の両方から呼ばれる共通ロジック。
function formatTaskSuffix(task: TaskDefinition): string {
  const platforms = task.options?.platforms;
  const platformsStr =
    platforms && platforms.length > 0 ? ` (${platforms.join(", ")} only)` : "";
  const cron = task.options?.cron;
  const cronStr = cron ? ` (cron: ${cron.schedule})` : "";
  return `${platformsStr}${cronStr}`;
}

export function renderTaskList(tasks: TaskDefinition[]): string {
  if (tasks.length === 0) {
    return "No tasks found.";
  }

  const lines = ["Available tasks:"];
  const maxNameLength = Math.max(...tasks.map((t) => t.name.length));

  // `:` を含まないタスクとグループ別タスクに分類
  const ungrouped: TaskDefinition[] = [];
  const groups = new Map<string, TaskDefinition[]>();

  for (const task of tasks) {
    const colonIdx = task.name.indexOf(":");
    if (colonIdx === -1) {
      ungrouped.push(task);
    } else {
      const prefix = task.name.slice(0, colonIdx);
      if (!groups.has(prefix)) {
        groups.set(prefix, []);
      }
      groups.get(prefix)?.push(task);
    }
  }

  // `:` なしのタスクをフラット表示
  for (const task of ungrouped) {
    const paddedName = task.name.padEnd(maxNameLength);
    const desc = task.options?.desc ? ` - ${task.options.desc}` : "";
    lines.push(`  ${paddedName}${desc}${formatTaskSuffix(task)}`);
  }

  // `:` プレフィックスでグループ表示
  for (const [prefix, groupTasks] of groups) {
    lines.push(`${prefix}:`);
    for (const task of groupTasks) {
      const paddedName = task.name.padEnd(maxNameLength);
      const desc = task.options?.desc ? ` - ${task.options.desc}` : "";
      lines.push(`  ${paddedName}${desc}${formatTaskSuffix(task)}`);
    }
  }

  return lines.join("\n");
}

export function renderGlobalHelp(): string {
  return `Usage: bake [command] [options]

Commands:
  init                   Initialize a new Bakefile
  init --type            Update only Bakefile.d.ts and bundled Bun types
  -l, list               List available tasks
  doctor                 Validate Bakefile.ts without running tasks
  glaze [path]           Format ./Bakefile.ts (or path) with the bundled bun fmt
  glaze --check [path]   Check formatting without writing
  --help                 Show this help message
  --help <task>          Show help for a specific task
  completions <shell>    Output shell completion script (zsh/bash/fish/powershell)
  update                 Update bake to the latest GitHub release
  update --check         Check for a newer release without installing
  update --force         Reinstall even when already up to date
  ps                     List running daemons
  stop <task>            Stop a running daemon
  stop --all             Stop all running daemons
  logs <task>            Show the last 50 lines of a daemon log
  logs <task> -n <N>     Show the last N lines of a daemon log
  logs <task> -f         Follow a daemon log
  docs                   Print the usage guide for AI agents (SKILL.md)
  -v, --version          Print the bake version

Options (for run):
  --dry-run              Print tasks without executing
  --explain              Show task details and dependencies
  --watch                Watch input files and re-run on changes
  --graph[=mermaid|dot]  Print dependency graph without executing
  --no-summary           Skip the execution summary output
  --keep-going           Continue past task failures
  --quiet                Suppress task output
  --verbose              Show detailed logs
  --no-color             Disable colored output
  --yes, -y              Skip confirmation prompts
  -d, --daemon           Run the task as a background daemon (single task only)

AI agents: run 'bake docs' to read the full guide (SKILL.md) before editing Bakefile.ts.
`;
}

// service.ready の probe 種別を 1 行に整形する（timeoutMs 指定時のみ末尾に添える）
function formatReadyLine(ready: ServiceReady): string {
  const probe =
    "log" in ready
      ? `log ${describePattern(ready.log)}`
      : "port" in ready
        ? `port ${ready.host ?? SERVICE_DEFAULTS.host}:${ready.port}`
        : "check";
  const timeout =
    ready.timeoutMs !== undefined ? ` (timeout ${ready.timeoutMs}ms)` : "";
  return `Ready: ${probe}${timeout}`;
}

// service.retry を 1 行に整形する（delayMs / factor / maxDelayMs は指定されたものだけ添える）
function formatRetryLine(retry: ServiceRetry): string {
  const parts: string[] = [];
  if (retry.delayMs !== undefined) parts.push(`delayMs ${retry.delayMs}ms`);
  if (retry.factor !== undefined) parts.push(`factor ${retry.factor}`);
  if (retry.maxDelayMs !== undefined)
    parts.push(`maxDelayMs ${retry.maxDelayMs}ms`);
  const detail = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  return `Retry: ${retry.attempts} attempts${detail}`;
}

export function renderTaskHelp(task: TaskDefinition): string {
  const lines = [`Task: ${task.name}`];

  if (task.options?.desc) {
    lines.push(`Description: ${task.options.desc}`);
  }

  const deps = task.options?.deps ?? [];
  lines.push(`Dependencies: ${deps.length > 0 ? deps.join(", ") : "(none)"}`);

  const inputs = task.options?.inputs ?? [];
  lines.push(`Inputs: ${inputs.length > 0 ? inputs.join(", ") : "(none)"}`);

  const outputs = task.options?.outputs ?? [];
  lines.push(`Outputs: ${outputs.length > 0 ? outputs.join(", ") : "(none)"}`);

  const env = task.options?.env ?? [];
  lines.push(`Environment: ${env.length > 0 ? env.join(", ") : "(none)"}`);

  const platforms = task.options?.platforms ?? [];
  lines.push(
    `Platforms: ${platforms.length > 0 ? platforms.join(", ") : "(all)"}`,
  );

  if (task.options?.cron) {
    lines.push(`Schedule: ${task.options.cron.schedule}`);
  }

  const compose = task.options?.compose;
  if (compose && compose.length > 0) {
    lines.push(
      `Services: ${compose.map((stage) => stage.join(", ")).join(" → ")}`,
    );
  }

  const service = task.options?.service;
  if (service?.ready) {
    lines.push(formatReadyLine(service.ready));
  }
  if (service?.failOn !== undefined) {
    lines.push(`Fail on: ${describePattern(service.failOn)}`);
  }
  if (service?.retry) {
    lines.push(formatRetryLine(service.retry));
  }

  return lines.join("\n");
}

export function renderTaskNotFound(
  taskName: string,
  availableTasks: TaskDefinition[],
): string {
  const lines = [`Task not found: ${taskName}`];

  const prefix = taskName.split("-")[0] || "";
  const matches = availableTasks.filter(
    (t) =>
      t.name.includes(taskName) ||
      taskName.includes(t.name) ||
      t.name.startsWith(prefix),
  );

  if (matches.length > 0) {
    lines.push("\nDid you mean one of these?");
    for (const task of matches) {
      lines.push(`  ${task.name}`);
    }
  } else {
    lines.push("\nUse 'bake --help' to see available commands.");
  }

  return lines.join("\n");
}
