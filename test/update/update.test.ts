import { describe, expect, test } from "bun:test";
import { CliError } from "../../src/cli/error.ts";
import { ATTESTATION_ASSET } from "../../src/update/attestation.ts";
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
  assetNames: string[] = [ASSET, ATTESTATION_ASSET],
): LatestRelease {
  return {
    tagName,
    version: tagName.replace(/^v/, ""),
    assets: assetNames.map((name) => ({
      name,
      browserDownloadUrl: `https://github.com/ishibashi-futos/overbake/releases/download/${tagName}/${name}`,
    })),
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
    fetch: async (url) => new Response(`bundle from ${url}`),
    attestedSha256: () => DUMMY_SHA256,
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

  test("verifies the attestation attached to the release being installed", async () => {
    const calls: InstallCall[] = [];
    const verified: string[][] = [];
    await runUpdate(
      { check: false, force: false },
      makeDeps(release("v9.9.9"), calls, {
        attestedSha256: (...args) => {
          verified.push(args);
          return "b".repeat(64);
        },
      }),
    );

    expect(verified).toEqual([
      [
        `bundle from https://github.com/ishibashi-futos/overbake/releases/download/v9.9.9/${ATTESTATION_ASSET}`,
        "v9.9.9",
        ASSET,
      ],
    ]);
    expect(calls[0]?.expectedSha256).toBe("b".repeat(64));
  });

  test("installs nothing when the attestation is not trusted", async () => {
    const calls: InstallCall[] = [];
    // 既定の attestedSha256（実際の検証）に、署名ではない内容を渡す。
    const { attestedSha256: _, ...deps } = makeDeps(release("v9.9.9"), calls);
    await expect(
      runUpdate({ check: false, force: false }, deps),
    ).rejects.toThrow("署名を検証できませんでした");
    expect(calls).toHaveLength(0);
  });

  test("reports the cause when the attestation cannot be fetched", async () => {
    const calls: InstallCall[] = [];
    const failures: [UpdateDeps["fetch"], RegExp][] = [
      [
        async () => {
          throw new TypeError("ECONNRESET");
        },
        /ネットワークエラー: 署名ファイルを取得できませんでした[\s\S]*ECONNRESET/,
      ],
      [
        async () => brokenBodyResponse("ECONNRESET"),
        /ネットワークエラー: 署名ファイルを取得できませんでした[\s\S]*ECONNRESET/,
      ],
      [async () => new Response("", { status: 503 }), /HTTP 503/],
    ];

    for (const [fetch, message] of failures) {
      await expect(
        runUpdate(
          { check: false, force: false },
          makeDeps(release("v9.9.9"), calls, { fetch }),
        ),
      ).rejects.toThrow(message);
    }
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

  test.each([
    [ASSET, [ATTESTATION_ASSET]],
    [ATTESTATION_ASSET, [ASSET]],
  ])("throws CliError(1) when the release lacks %s", async (missing, names) => {
    const calls: InstallCall[] = [];
    const error = await runUpdate(
      { check: false, force: false },
      makeDeps(release("v9.9.9", names), calls),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).exitCode).toBe(1);
    expect((error as CliError).message).toContain(missing);
    expect(calls).toHaveLength(0);
  });
});
