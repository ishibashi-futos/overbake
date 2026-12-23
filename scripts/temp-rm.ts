import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
for (const opts of [{}, { maxRetries: 10, retryDelay: 100 }, { maxRetries: 20, retryDelay: 100 }]) {
  const dir = mkdtempSync(join(tmpdir(), "rmtest-"));
  spawn("bun", ["-e", "setTimeout(()=>{}, 700)"], { cwd: dir, stdio: "ignore", detached: true }).unref();
  const t = performance.now();
  let r = "ok";
  try { rmSync(dir, { recursive: true, ...opts }); } catch (e) { r = String(e); }
  console.log("RMTEST", JSON.stringify(opts), r, Math.round(performance.now() - t), "ms");
}
