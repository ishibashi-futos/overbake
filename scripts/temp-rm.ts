import { spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const start = (ms: number) => {
  const dir = mkdtempSync(join(tmpdir(), "rmtest-"));
  const fd = openSync(join(dir, "a.log"), "a");
  const child = spawn("bun", ["-e", `setTimeout(()=>{}, ${ms})`], {
    cwd: dir,
    stdio: ["ignore", fd, fd],
    detached: true,
  });
  child.unref();
  closeSync(fd);
  return { dir, pid: child.pid as number, child };
};
const tryRm = (dir: string, opts = {}) => {
  const t = performance.now();
  try {
    rmSync(dir, { recursive: true, ...opts });
    return `ok exists=${existsSync(dir)} ${Math.round(performance.now() - t)}ms`;
  } catch (e) {
    return `${(e as NodeJS.ErrnoException).code} left=${existsSync(dir) ? readdirSync(dir).join(",") : "-"} ${Math.round(performance.now() - t)}ms`;
  }
};

const mode = process.argv[2];
if (mode === "retry") {
  for (const opts of [
    {},
    { maxRetries: 10, retryDelay: 100 },
    { force: true },
  ]) {
    const { dir } = start(700);
    console.log("RMTEST", JSON.stringify(opts), tryRm(dir, opts));
  }
} else {
  const waits: number[] = [];
  const kinds = new Map<string, number>();
  for (let i = 0; i < 40; i++) {
    const { dir, pid } = start(0);
    const t0 = performance.now();
    while (alive(pid)) await sleep(10);
    const dead = performance.now();
    let first = "";
    for (;;) {
      const r = tryRm(dir);
      first ||= r.replace(/ \d+ms$/, "");
      if (r.startsWith("ok")) break;
      if (performance.now() - dead > 10000) {
        first = `GAVEUP ${first}`;
        break;
      }
      await sleep(10);
    }
    kinds.set(first, (kinds.get(first) ?? 0) + 1);
    waits.push(performance.now() - dead);
    void t0;
  }
  waits.sort((a, b) => a - b);
  console.log(
    "RMWAIT",
    mode,
    `median=${Math.round(waits[20])}ms max=${Math.round(waits[39])}ms`,
    JSON.stringify([...kinds]),
  );
}
