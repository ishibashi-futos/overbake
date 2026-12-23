// ローテーション中のログを readLogTail で読み続け、読み手のエラーと書き手の異常終了を数える
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readLogTail } from "../src/daemon/control.ts";
import { ensureDaemonDirs, logFile } from "../src/daemon/paths.ts";

const label = process.argv[2];
if (label === "writer") {
  const { rotateIfNeeded } = await import("../src/daemon/rotate.ts");
  const path = process.argv[3] as string;
  const end = Date.now() + 10_000;
  let rotations = 0;
  const config = { maxBytes: 4096, keep: 2, checkIntervalMs: 1 };
  while (Date.now() < end) {
    appendFileSync(path, `${"L".repeat(200)}\n`.repeat(30));
    if (rotateIfNeeded(path, config)) rotations++;
    await Bun.sleep(2);
  }
  console.log(`rotations=${rotations}`);
} else {
  const root = mkdtempSync(join(tmpdir(), "rot-"));
  ensureDaemonDirs(root);
  const writer = Bun.spawn(
    ["bun", resolve(import.meta.path), "writer", logFile(root, "x")],
    { stdout: "pipe", stderr: "pipe" },
  );
  const errors = new Map<string, number>();
  let reads = 0;
  while (writer.exitCode === null) {
    try {
      readLogTail(root, "x", 1000, {
        maxBytes: 4096,
        keep: 2,
        checkIntervalMs: 1,
      });
      reads++;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? String(e);
      errors.set(code, (errors.get(code) ?? 0) + 1);
    }
    await Bun.sleep(0);
  }
  const out = (await new Response(writer.stdout).text()).trim();
  const err =
    (await new Response(writer.stderr).text()).match(
      /^.*E[A-Z]{3,}.*$/m,
    )?.[0] ?? "";
  console.log(
    "ROTATE",
    label,
    `reads=${reads} errors=${JSON.stringify([...errors])} writerExit=${writer.exitCode} ${out} ${err}`,
  );
}
