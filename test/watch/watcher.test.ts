import { afterEach, describe, expect, jest, mock, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { buildPlan, executePlan } from "../../src/runtime/executor.ts";
import {
  collectWatchPaths,
  startWatch,
  type WatchPath,
} from "../../src/watch/watcher.ts";
import { useTempDir, waitUntil } from "../support/sandbox.ts";

describe("collectWatchPaths", () => {
  const tmp = useTempDir("overbake-watch-test");

  test("inputs が指定されている場合は絶対パス化して返す", () => {
    const srcDir = resolve(tmp.path, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(resolve(srcDir, "a.ts"), "");
    writeFileSync(resolve(srcDir, "b.ts"), "");

    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    const tasks = [
      {
        name: "a",
        fn: () => {},
        options: { inputs: ["src/a.ts", "src/b.ts"] },
      },
      {
        name: "b",
        fn: () => {},
        options: { inputs: ["src/b.ts", "src/c.ts"] },
      },
    ];
    const result = collectWatchPaths(tasks, bakefilePath);

    // 相対パスが絶対パスに変換される
    expect(result).toContain(srcDir);
    expect(result.every((p) => isAbsolute(p))).toBe(true);
  });

  test("inputs が全タスクで未指定なら Bakefile.ts を返す", () => {
    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    writeFileSync(bakefilePath, "");

    const tasks = [
      { name: "a", fn: () => {}, options: {} },
      { name: "b", fn: () => {}, options: {} },
    ];
    const result = collectWatchPaths(tasks, bakefilePath);
    expect(result).toEqual([bakefilePath]);
  });

  test("inputs の重複は除去される", () => {
    const srcDir = resolve(tmp.path, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(resolve(srcDir, "shared.ts"), "");

    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    const tasks = [
      { name: "a", fn: () => {}, options: { inputs: ["src/shared.ts"] } },
      { name: "b", fn: () => {}, options: { inputs: ["src/shared.ts"] } },
    ];
    const result = collectWatchPaths(tasks, bakefilePath);
    expect(result.length).toBe(1);
    expect(result[0]).toBe(srcDir);
  });

  test("glob パターン src/**/*.ts は src ディレクトリを監視対象にする", () => {
    const srcDir = resolve(tmp.path, "src");
    mkdirSync(srcDir, { recursive: true });

    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    const tasks = [
      { name: "build", fn: () => {}, options: { inputs: ["src/**/*.ts"] } },
    ];
    const result = collectWatchPaths(tasks, bakefilePath);

    expect(result).toEqual([srcDir]);
  });

  test("glob より前のディレクトリが存在しない場合はルートを監視対象にする", () => {
    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    const tasks = [
      {
        name: "build",
        fn: () => {},
        options: { inputs: ["nonexistent/**/*.ts"] },
      },
    ];
    const result = collectWatchPaths(tasks, bakefilePath);

    expect(result).toEqual([tmp.path]);
  });

  test("途中のディレクトリが無い場合は最も深い既存の祖先を監視対象にする", () => {
    const srcDir = resolve(tmp.path, "src");
    mkdirSync(resolve(srcDir, "deep"), { recursive: true });

    const tasks = [
      {
        name: "build",
        fn: () => {},
        options: { inputs: ["src/missing/deep/*.ts"] },
      },
    ];
    const result = collectWatchPaths(tasks, resolve(tmp.path, "Bakefile.ts"));

    expect(result).toEqual([srcDir]);
  });

  test("ルートのパスに glob のメタ文字が含まれていても監視対象を特定できる", () => {
    const root = resolve(tmp.path, "[app]");
    const srcDir = resolve(root, "src");
    mkdirSync(srcDir, { recursive: true });

    const tasks = [
      { name: "build", fn: () => {}, options: { inputs: ["src/**/*.ts"] } },
    ];
    const result = collectWatchPaths(tasks, resolve(root, "Bakefile.ts"));

    expect(result).toEqual([srcDir]);
  });

  test("OS の区切り文字で書かれた glob と絶対パスの glob も扱える", () => {
    const nestedDir = resolve(tmp.path, "src", "nested");
    mkdirSync(nestedDir, { recursive: true });

    const tasks = [
      {
        name: "build",
        fn: () => {},
        options: {
          inputs: [
            join("src", "nested", "*.ts"),
            join(nestedDir, "**", "*.ts"),
          ],
        },
      },
    ];
    const result = collectWatchPaths(tasks, resolve(tmp.path, "Bakefile.ts"));

    expect(result).toEqual([nestedDir]);
  });

  test("サブディレクトリから実行した場合も絶対パスで正規化される", () => {
    const srcDir = resolve(tmp.path, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(resolve(srcDir, "main.ts"), "");

    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    writeFileSync(bakefilePath, "");

    const subDir = resolve(tmp.path, "work");
    mkdirSync(subDir, { recursive: true });

    // サブディレクトリから実行すると仮定
    const originalCwd = process.cwd();
    process.chdir(subDir);

    const tasks = [
      { name: "build", fn: () => {}, options: { inputs: ["src/main.ts"] } },
    ];

    try {
      const result = collectWatchPaths(tasks, bakefilePath);

      // 相対パスの src/main.ts が bakefilePath ルート基準の /p/src に正規化される
      expect(result).toEqual([srcDir]);
      expect(result[0]).toStrictEqual(srcDir);
    } finally {
      process.chdir(originalCwd);
    }
  });
});

describe("startWatch", () => {
  const tmp = useTempDir("overbake-watch-test");

  /** OS のイベント配送に依存せず、任意のパスの変更を同期的に起こせる監視のフェイク */
  function fakeWatch() {
    const listeners = new Map<string, () => void>();
    const watchFn: WatchPath = (path, listener) => {
      listeners.set(path, listener);
      return { close: () => listeners.delete(path) };
    };
    const change = (path: string) => {
      const listener = listeners.get(path);
      if (!listener) throw new Error(`監視されていないパス: ${path}`);
      listener();
    };
    return { watchFn, change, watched: () => [...listeners.keys()].sort() };
  }

  /** 疑似タイマーの下で監視を開始し、callback の呼び出し回数を数える */
  function startFake(paths: string[]) {
    jest.useFakeTimers();
    const fake = fakeWatch();
    const callback = mock(async () => {});
    const stop = startWatch(paths, callback, 50, fake.watchFn);
    return { ...fake, callback, stop };
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  test("変更から debounce 時間が経つと callback が 1 回呼ばれる", () => {
    const file = resolve(tmp.path, "watched.ts");
    writeFileSync(file, "");
    const { change, callback } = startFake([file]);

    change(file);
    jest.advanceTimersByTime(49);
    expect(callback).toHaveBeenCalledTimes(0);
    jest.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  test("debounce 中の連続した変更は 1 回にまとめられる", () => {
    const file = resolve(tmp.path, "watched.ts");
    writeFileSync(file, "");
    const { change, callback } = startFake([file]);

    change(file);
    jest.advanceTimersByTime(30);
    change(file);
    jest.advanceTimersByTime(30);
    expect(callback).toHaveBeenCalledTimes(0);
    jest.advanceTimersByTime(20);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  test("stop() は監視を閉じ、debounce 待ちの callback も取り消す", () => {
    const file = resolve(tmp.path, "stopped.ts");
    writeFileSync(file, "");
    const { change, watched, callback, stop } = startFake([file]);

    change(file);
    stop();
    jest.advanceTimersByTime(1000);

    expect(callback).toHaveBeenCalledTimes(0);
    expect(watched()).toEqual([]);
  });

  test("サブディレクトリも監視し、後から作られたものも監視対象に加える", () => {
    const srcDir = resolve(tmp.path, "src");
    const nestedDir = resolve(srcDir, "nested");
    mkdirSync(nestedDir, { recursive: true });
    const { change, watched, callback } = startFake([srcDir]);
    expect(watched()).toEqual([srcDir, nestedDir]);

    const addedDir = resolve(srcDir, "added");
    mkdirSync(addedDir);
    change(srcDir);
    expect(watched()).toEqual([srcDir, addedDir, nestedDir]);

    jest.advanceTimersByTime(50);
    change(addedDir);
    jest.advanceTimersByTime(50);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  test("実ファイルの変更が OS の監視を通じて callback に届く", async () => {
    const nestedDir = resolve(tmp.path, "src", "nested");
    mkdirSync(nestedDir, { recursive: true });
    const file = resolve(nestedDir, "file.ts");

    let called = false;
    const stop = startWatch(
      [resolve(tmp.path, "src")],
      async () => {
        called = true;
      },
      0,
    );

    try {
      // 監視開始直後の変更は OS が通知しないことがあるため、届くまで変更を繰り返す
      let revision = 0;
      await waitUntil(() => {
        writeFileSync(file, String(revision++));
        return called;
      });
    } finally {
      stop();
    }
  });

  test("同じ plan を複数回実行できる（watch 再実行用）", async () => {
    const bakefileContent = `
task("step1", async (ctx) => {
  ctx.log("step1 done");
});

task("step2", { deps: ["step1"] }, async (ctx) => {
  ctx.log("step2 done");
});
`;

    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    writeFileSync(bakefilePath, bakefileContent);

    const originalCwd = process.cwd();
    process.chdir(tmp.path);

    const logs: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => logs.push(a.join(" "));

    try {
      const plan = await buildPlan("step2");

      // plan を複数回実行できることを確認
      // 初回実行
      await executePlan(plan);
      const firstRunLogs = logs.length;

      // 再実行
      await executePlan(plan);
      const secondRunLogs = logs.length - firstRunLogs;

      // 両回で同じタスク数が実行されることを確認
      expect(secondRunLogs).toBe(firstRunLogs);

      // 各ステップが複数回実行されたことを確認
      const step1Logs = logs.filter((l) => l.includes("step1 done"));
      const step2Logs = logs.filter((l) => l.includes("step2 done"));

      expect(step1Logs.length).toBeGreaterThanOrEqual(2);
      expect(step2Logs.length).toBeGreaterThanOrEqual(2);
    } finally {
      console.log = orig;
      process.chdir(originalCwd);
    }
  });
});
