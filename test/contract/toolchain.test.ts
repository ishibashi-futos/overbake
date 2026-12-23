import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import ts from "typescript";
import pkg from "../../package.json";

// ツールチェーンを Bun に一本化した状態が崩れないことを保証する契約テスト。
const ROOT = resolve(import.meta.dir, "../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf-8");
const parents = (path: string): string[] => {
  const parent = dirname(path);
  return parent === path ? [] : [parent, ...parents(parent)];
};
const glob = (...patterns: string[]) =>
  patterns
    .flatMap((pattern) => [
      ...new Bun.Glob(pattern).scanSync({ cwd: ROOT, dot: true }),
    ])
    .sort();

const RETIRED = /\b(biome|prettier|eslint|oxlint|oxfmt|dprint)\b/;
const RETIRED_PACKAGE = /biome|prettier|eslint|oxlint|oxfmt|dprint/;
const RETIRED_CONFIG =
  /^\.?(biome|prettier|eslint|oxlint|oxfmt|dprint)(rc|ignore|\.config|\.json)/;

// fmt は親ディレクトリの設定を読まないため、lint は CI ランナーのメモリを使い過ぎないために必須
const REQUIRED_FLAGS = {
  fmt: / --no-config\b/,
  lint: / --threads=\d+/,
};

/** シェルのコマンド行と Bakefile の cmd("bun", ["lint", ...]) を、同じ「単語の空白区切り」に揃える */
function commandLines(source: string): string[] {
  const calls: string[] = [];
  const rest = source.replace(/\bcmd\(([^)]*)\)/g, (_, args: string) => {
    calls.push(args);
    return "";
  });
  return [...calls, ...rest.replace(/#.*$/gm, "").split("\n")].map((line) =>
    line.replace(/["'`,[\]\s]+/g, " ").trim(),
  );
}

function findViolations(source: string): string[] {
  return commandLines(source).filter(
    (line) =>
      RETIRED.test(line) ||
      Object.entries(REQUIRED_FLAGS).some(
        ([command, flag]) =>
          new RegExp(`\\bbun ${command}\\b`).test(line) && !flag.test(line),
      ),
  );
}

type Workflow = {
  jobs: Record<
    string,
    { steps?: { uses?: string; with?: Record<string, unknown> }[] }
  >;
};

function setupBunVersions(source: string): unknown[] {
  const { jobs } = Bun.YAML.parse(source) as Workflow;
  return Object.values(jobs)
    .flatMap((job) => job.steps ?? [])
    .filter((step) => step.uses?.startsWith("oven-sh/setup-bun"))
    .map((step) => step.with?.["bun-version"]);
}

function duplicateKeys(source: string): string[] {
  const duplicated: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const seen = new Set<string>();
      for (const property of node.properties) {
        const key = property.name?.getText(file) ?? "";
        if (seen.has(key)) duplicated.push(key);
        seen.add(key);
      }
    }
    ts.forEachChild(node, visit);
  };
  const file = ts.parseJsonText("source.json", source);
  visit(file);
  return duplicated;
}

const workflows = glob(".github/workflows/*.yml", ".github/workflows/*.yaml");
const mise = Bun.TOML.parse(read("mise.toml")) as { tools: { bun: string } };

describe("検査関数", () => {
  test.each([
    "bunx biome check .",
    'await cmd("bunx", ["prettier", "--check", "."]);',
    "bun lint --no-script",
    "bun fmt --no-script --check",
    'await cmd("bun", ["lint",\n  "--no-script"]);',
  ])("違反を検出する: %s", (source) => {
    expect(findViolations(source)).not.toEqual([]);
  });

  test.each([
    "bun lint --no-script --threads=4",
    'await cmd("bun", ["lint",\n  "--threads=4"]);',
    "bun fmt --no-script --no-config --check",
  ])("正しいコマンドは許可する: %s", (source) => {
    expect(findViolations(source)).toEqual([]);
  });

  test.each([
    "biome.json",
    ".prettierrc",
    "eslint.config.js",
    ".oxlintrc.json",
  ])("廃止した設定ファイルを検出する: %s", (name) => {
    expect(name).toMatch(RETIRED_CONFIG);
  });

  test("setup-bun のバージョン未指定を検出する", () => {
    const source = "jobs: { a: { steps: [{ uses: oven-sh/setup-bun@v2 }] } }";
    expect(setupBunVersions(source)).toEqual([undefined]);
  });

  test("JSON の重複キーを検出する", () => {
    expect(duplicateKeys('{ "a": { "b": 1, "b": 2 } }')).toEqual(['"b"']);
  });
});

describe("ツールチェーンの契約", () => {
  test("廃止したツールのパッケージに依存しない", () => {
    const names = Object.keys({
      ...pkg.devDependencies,
      ...pkg.peerDependencies,
      ...(pkg as { dependencies?: object }).dependencies,
    });
    expect(names.filter((name) => RETIRED_PACKAGE.test(name))).toEqual([]);
  });

  test("廃止したツールの設定ファイルを置かない", () => {
    const files = glob("*");
    expect(files).toContain("package.json");
    expect(files.filter((name) => RETIRED_CONFIG.test(name))).toEqual([]);
  });

  test.each([
    "Bakefile.ts",
    "package.json",
    ...glob("scripts/*"),
    ...workflows,
  ])(
    "%s は廃止したコマンドも必須フラグのない bun fmt / bun lint も使わない",
    (path) => {
      expect(findViolations(read(path))).toEqual([]);
    },
  );

  test("廃止したツールの無視コメントを残さない", () => {
    const files = glob("src/**/*.ts", "scripts/**/*.ts", "test/**/*.ts").filter(
      (path) => resolve(ROOT, path) !== import.meta.path,
    );
    expect(files.filter((path) => /biome-ignore/.test(read(path)))).toEqual([]);
  });

  test("fmt と lint の設定はルートの bunfig.toml にある", () => {
    const config = Bun.TOML.parse(read("bunfig.toml")) as Record<
      string,
      object
    >;
    expect(config).toContainKeys(["fmt", "lint"]);
  });

  test("bun lint が読み込んでしまう設定が親ディレクトリにない", () => {
    const found = parents(ROOT).flatMap((dir) =>
      readdirSync(dir)
        .filter((name) => /^\.?(eslint|oxlint)(rc|\.config)/.test(name))
        .map((name) => resolve(dir, name)),
    );
    expect(found).toEqual([]);
  });

  test("Bun のバージョンが mise・CI・型定義で一致する", () => {
    const versions = workflows.flatMap((path) => setupBunVersions(read(path)));
    expect(mise.tools.bun).toMatch(/^\d+\.\d+\.\d+$/);
    expect(versions).not.toEqual([]);
    expect([...new Set(versions)]).toEqual([mise.tools.bun]);
    expect(pkg.devDependencies["@types/bun"]).toBe(mise.tools.bun);
  });

  test("JSON に重複キーがない", () => {
    const files = glob("*.json", ".claude/*.json");
    expect(files).toContain("package.json");
    expect(
      files.filter((path) => duplicateKeys(read(path)).length > 0),
    ).toEqual([]);
  });
});
