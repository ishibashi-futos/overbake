import { beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runGlaze } from "../../src/cli/glaze.ts";
import { main } from "../../src/cli/main.ts";
import { UntrustedBakefileError } from "../../src/shared/errors.ts";
import {
  testIfPosix,
  useConsoleCapture,
  useProcessExitMock,
  useTempDir,
} from "../support/sandbox.ts";

const MESSY = `task('build',{desc:'CLI をビルド'},async({cmd})=>{await cmd('bun',['build'])})\n`;
const FORMATTED = `task("build", { desc: "CLI をビルド" }, async ({ cmd }) => {
  await cmd("bun", ["build"]);
});
`;

describe("runGlaze", () => {
  const tmp = useTempDir("overbake-glaze", { chdir: true });
  const { logs } = useConsoleCapture();
  const exitCode = useProcessExitMock();
  const read = (name = "Bakefile.ts") =>
    readFileSync(resolve(tmp.path, name), "utf-8");

  beforeEach(() => {
    writeFileSync("Bakefile.ts", MESSY);
  });

  test("Bakefile.ts だけを整形する", () => {
    writeFileSync("other.ts", MESSY);
    expect(runGlaze(undefined, false)).toBe(0);
    expect(read()).toBe(FORMATTED);
    expect(read("other.ts")).toBe(MESSY);
  });

  test("パス指定でそのファイルを整形する", () => {
    writeFileSync("other.ts", MESSY);
    expect(runGlaze("other.ts", false)).toBe(0);
    expect(read("other.ts")).toBe(FORMATTED);
    expect(read()).toBe(MESSY);
  });

  test("利用者の bunfig.toml の設定に従う", () => {
    writeFileSync("bunfig.toml", "[fmt]\nsingleQuote = true\n");
    expect(runGlaze(undefined, false)).toBe(0);
    expect(read()).toContain("task('build'");
  });

  test("package.json に fmt スクリプトがあっても実行しない", () => {
    writeFileSync("package.json", '{ "scripts": { "fmt": "exit 9" } }\n');
    expect(runGlaze(undefined, false)).toBe(0);
    expect(read()).toBe(FORMATTED);
  });

  test("--check: 未整形なら 1 を返し、ファイルは変更しない", () => {
    expect(runGlaze(undefined, true)).toBe(1);
    expect(read()).toBe(MESSY);
    expect(logs.join("\n")).toContain("bake glaze");
  });

  test("--check: 整形済みなら 0 を返す", () => {
    writeFileSync("Bakefile.ts", FORMATTED);
    expect(runGlaze(undefined, true)).toBe(0);
  });

  test("構文エラーなら 2 を返し、ファイルは変更しない", () => {
    writeFileSync("Bakefile.ts", 'task("build", {\n');
    expect(runGlaze(undefined, false)).toBe(2);
    expect(read()).toBe('task("build", {\n');
  });

  test("指定したファイルが無ければ exit 2 のエラー", () => {
    expect(() => runGlaze("missing.ts", false)).toThrow(
      expect.objectContaining({ exitCode: 2 }),
    );
  });

  test("ディレクトリを指定すると exit 2 のエラーで、配下を整形しない", () => {
    mkdirSync("sub");
    writeFileSync("sub/other.ts", MESSY);
    for (const dir of [".", "sub"]) {
      expect(() => runGlaze(dir, false)).toThrow(
        expect.objectContaining({ exitCode: 2 }),
      );
    }
    expect(read()).toBe(MESSY);
    expect(read("sub/other.ts")).toBe(MESSY);
  });

  test("- で始まるファイル名をオプションとして解釈しない", () => {
    writeFileSync("-c.ts", MESSY);
    expect(runGlaze("./-c.ts", false)).toBe(0);
    expect(read("-c.ts")).toBe(FORMATTED);
    expect(read()).toBe(MESSY);
  });

  testIfPosix("信頼できない Bakefile.ts は整形しない", () => {
    chmodSync("Bakefile.ts", 0o666);
    expect(() => runGlaze(undefined, false)).toThrow(UntrustedBakefileError);
    expect(() => runGlaze("Bakefile.ts", false)).toThrow(
      UntrustedBakefileError,
    );
    expect(read()).toBe(MESSY);
  });

  test("main 経由でも整形し、--check は exit 1", async () => {
    await main(["glaze", "--check"]);
    expect(exitCode()).toBe(1);
    await main(["glaze"]);
    expect(read()).toBe(FORMATTED);
  });
});

describe("コンパイル済みの bake", () => {
  const tmp = useTempDir("overbake-glaze-binary");

  test("PATH に bun がなくても整形できる", () => {
    const binary = resolve(tmp.path, "bake.exe");
    const build = Bun.spawnSync([
      process.execPath,
      "build",
      resolve(import.meta.dir, "../../src/cli/main.ts"),
      "--compile",
      `--outfile=${binary}`,
    ]);
    expect(build.exitCode, build.stderr.toString()).toBe(0);

    const bakefile = resolve(tmp.path, "Bakefile.ts");
    writeFileSync(bakefile, MESSY);
    const result = Bun.spawnSync([binary, "glaze"], {
      cwd: tmp.path,
      env: { ...process.env, PATH: "" },
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(readFileSync(bakefile, "utf-8")).toBe(FORMATTED);
  }, 60_000);
});

describe("runGlaze - Bakefile.ts なし", () => {
  useTempDir("overbake-glaze-empty", { chdir: true });

  test("exit 2 のエラー", () => {
    expect(() => runGlaze(undefined, false)).toThrow(
      expect.objectContaining({ exitCode: 2 }),
    );
  });
});
