import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { useTempDir } from "../support/sandbox.ts";

const CLI = resolve(import.meta.dir, "../../src/cli/main.ts");
const TIMEOUT_MS = 60_000;

/** PATH 上で `bake` として呼び出せる、ソースの CLI を起動するだけのコマンドを置く */
function installBake(dir: string): void {
  if (process.platform === "win32") {
    writeFileSync(
      resolve(dir, "bake.cmd"),
      `@"${process.execPath}" "${CLI}" %*\r\n`,
    );
    return;
  }
  writeFileSync(
    resolve(dir, "bake"),
    `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`,
    { mode: 0o755 },
  );
}

/** README の手順で補完を読み込み、各入力の末尾で Tab を押したときの候補を返す */
async function complete(
  shell: string,
  dir: string,
  inputs: string[],
): Promise<Record<string, string[]>> {
  const resultPath = resolve(dir, "result.json");
  const script = `
$ErrorActionPreference = 'Stop'
bake completions powershell | Out-String | Invoke-Expression
$result = @{}
foreach ($line in @(${inputs.map((input) => `'${input}'`).join(", ")})) {
  $completion = TabExpansion2 -inputScript $line -cursorColumn $line.Length
  $result[$line] = @($completion.CompletionMatches | ForEach-Object { $_.CompletionText })
}
[IO.File]::WriteAllText('${resultPath}', (ConvertTo-Json $result))
`;
  // -EncodedCommand は UTF-16LE の base64 を受け取る（引用符のエスケープと実行ポリシーを避けられる）
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const proc = Bun.spawn(
    [shell, "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stderr, code] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`${shell} exited with ${code}: ${stderr}`);
  return JSON.parse(readFileSync(resultPath, "utf-8"));
}

// pwsh は PowerShell 7 以降。powershell は Windows では 5.1、それ以外の OS では 7 以降の別名
describe.each(["powershell", "pwsh"])("PowerShell 補完 (%s)", (shell) => {
  const tmp = useTempDir("overbake-powershell-completion");

  beforeEach(() => {
    installBake(tmp.path);
    writeFileSync(
      resolve(tmp.path, "Bakefile.ts"),
      `task("build", () => {});
task("build:prod", () => {});
task("配布", () => {});`,
    );
  });

  test.skipIf(!Bun.which(shell))(
    "サブコマンド・タスク名・フラグ・シェル名を補完する",
    async () => {
      const result = await complete(shell, tmp.path, [
        "bake ",
        "bake bu",
        "bake 配",
        "bake do",
        "bake stop build:",
        "bake --gr",
        "bake --graph=m",
        "bake -",
        "bake --",
        "bake completions ",
        "bake completions p",
      ]);

      expect(result["bake "]).toEqual(
        expect.arrayContaining(["init", "--help", "build", "配布"]),
      );
      expect(result["bake bu"]).toEqual(["build", "build:prod"]);
      expect(result["bake 配"]).toEqual(["配布"]);
      expect(result["bake do"]).toEqual(["doctor", "docs"]);
      expect(result["bake stop build:"]).toEqual(["build:prod"]);
      expect(result["bake --gr"]).toEqual([
        "--graph",
        "--graph=mermaid",
        "--graph=dot",
      ]);
      expect(result["bake --graph=m"]).toEqual(["--graph=mermaid"]);
      if (shell === "powershell" && process.platform === "win32") {
        // 5.1 は「-」「--」だけの入力では登録済みの補完を呼ばない（PowerShell 6.0 で対応）
        expect(result["bake -"]).toEqual([]);
        expect(result["bake --"]).toEqual([]);
      } else {
        expect(result["bake -"]).toEqual(
          expect.arrayContaining(["--help", "-y", "-d"]),
        );
        expect(result["bake --"]).toEqual(
          expect.arrayContaining(["--help", "--dry-run"]),
        );
      }
      expect(result["bake completions "]).toEqual([
        "zsh",
        "bash",
        "fish",
        "powershell",
      ]);
      expect(result["bake completions p"]).toEqual(["powershell"]);
    },
    TIMEOUT_MS,
  );
});
