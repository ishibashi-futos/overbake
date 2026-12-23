import { describe, expect, test } from "bun:test";
import { CliError } from "../../src/cli/error.ts";
import type { LatestRelease } from "../../src/update/github.ts";
import { resolveAssetName } from "../../src/update/platform.ts";
import { runUpdate, type UpdateDeps } from "../../src/update/update.ts";
import { BAKE_VERSION } from "../../src/version.ts";
import { brokenBodyResponse } from "../support/response.ts";
import { useConsoleCapture } from "../support/sandbox.ts";

// 現在の実行プラットフォームに対応するアセット名（テストを環境非依存にする）。
const ASSET = resolveAssetName();

const DUMMY_SHA256 = "a".repeat(64);

function release(
  tagName: string,
  withAsset = true,
  digest: string | null = DUMMY_SHA256,
): LatestRelease {
  return {
    tagName,
    version: tagName.replace(/^v/, ""),
    assets: withAsset
      ? [
          {
            name: ASSET,
            browserDownloadUrl: `https://github.com/ishibashi-futos/overbake/releases/download/${tagName}/${ASSET}`,
            ...(digest !== null ? { digest } : {}),
          },
        ]
      : [],
  };
}

interface InstallCall {
  url: string;
  target: string;
  expectedSha256?: string;
}

function makeDeps(
  rel: LatestRelease,
  calls: InstallCall[],
  overrides: Partial<UpdateDeps> = {},
): Partial<UpdateDeps> {
  return {
    fetchLatestRelease: async () => rel,
    installBinary: async (url, target, deps) => {
      calls.push({ url, target, expectedSha256: deps?.expectedSha256 });
    },
    currentBinaryPath: () => "/fake/path/bake",
    isStandalone: () => true,
    ...overrides,
  };
}

describe("runUpdate", () => {
  const { logs } = useConsoleCapture();

  test("--check reports an available update without installing", async () => {
    const calls: InstallCall[] = [];
    const code = await runUpdate(
      { check: true, force: false },
      makeDeps(release("v9.9.9"), calls),
    );

    expect(code).toBe(0);
    expect(calls).toHaveLength(0);
    expect(logs.some((l) => l.includes("v9.9.9"))).toBe(true);
  });

  test("reports up-to-date when no newer release exists", async () => {
    const calls: InstallCall[] = [];
    const code = await runUpdate(
      { check: false, force: false },
      makeDeps(release(`v${BAKE_VERSION}`), calls),
    );

    expect(code).toBe(0);
    expect(calls).toHaveLength(0);
    expect(logs.some((l) => l.includes("最新です"))).toBe(true);
  });

  test("installs the platform asset when a newer release exists", async () => {
    const calls: InstallCall[] = [];
    const code = await runUpdate(
      { check: false, force: false },
      makeDeps(release("v9.9.9"), calls),
    );

    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      `https://github.com/ishibashi-futos/overbake/releases/download/v9.9.9/${ASSET}`,
    );
    expect(calls[0]?.target).toBe("/fake/path/bake");
    expect(calls[0]?.expectedSha256).toBe(DUMMY_SHA256);
  });

  test("rejects self-update when not running as a standalone binary", async () => {
    const calls: InstallCall[] = [];
    await expect(
      runUpdate(
        { check: false, force: false },
        makeDeps(release("v9.9.9"), calls, { isStandalone: () => false }),
      ),
    ).rejects.toThrow("スタンドアロンバイナリ");
    expect(calls).toHaveLength(0);
  });

  test("resolves sha256 from checksums.txt when asset digest is absent", async () => {
    const calls: InstallCall[] = [];
    const rel = release("v9.9.9", true, null);
    rel.assets.push({
      name: "checksums.txt",
      browserDownloadUrl:
        "https://github.com/ishibashi-futos/overbake/releases/download/v9.9.9/checksums.txt",
    });

    const code = await runUpdate(
      { check: false, force: false },
      makeDeps(rel, calls, {
        fetch: async () => new Response(`${"b".repeat(64)}  ${ASSET}\n`),
      }),
    );

    expect(code).toBe(0);
    expect(calls[0]?.expectedSha256).toBe("b".repeat(64));
  });

  test("reports the cause when the checksum file cannot be fetched", async () => {
    const calls: InstallCall[] = [];
    const rel = release("v9.9.9", true, null);
    rel.assets.push({
      name: "checksums.txt",
      browserDownloadUrl:
        "https://github.com/ishibashi-futos/overbake/releases/download/v9.9.9/checksums.txt",
    });
    const failures: UpdateDeps["fetch"][] = [
      async () => {
        throw new TypeError("ECONNRESET");
      },
      async () => brokenBodyResponse("ECONNRESET"),
    ];

    for (const fetch of failures) {
      await expect(
        runUpdate(
          { check: false, force: false },
          makeDeps(rel, calls, { fetch }),
        ),
      ).rejects.toThrow(
        /ネットワークエラー: チェックサムファイルを取得できませんでした[\s\S]*ECONNRESET/,
      );
    }
    expect(calls).toHaveLength(0);
  });

  test("rejects update when neither digest nor checksum asset exists", async () => {
    const calls: InstallCall[] = [];
    await expect(
      runUpdate(
        { check: false, force: false },
        makeDeps(release("v9.9.9", true, null), calls),
      ),
    ).rejects.toThrow("チェックサム情報がありません");
    expect(calls).toHaveLength(0);
  });

  test("--force installs even when not newer", async () => {
    const calls: InstallCall[] = [];
    const code = await runUpdate(
      { check: false, force: true },
      makeDeps(release(`v${BAKE_VERSION}`), calls),
    );

    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
  });

  test("throws CliError(1) when the release lacks the platform asset", async () => {
    const calls: InstallCall[] = [];
    try {
      await runUpdate(
        { check: false, force: false },
        makeDeps(release("v9.9.9", false), calls),
      );
      throw new Error("expected throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CliError);
      expect((error as CliError).exitCode).toBe(1);
    }
    expect(calls).toHaveLength(0);
  });
});
