import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { CliError } from "../../src/cli/error.ts";
import type { FetchLike } from "../../src/update/fetch.ts";
import { installBinary } from "../../src/update/installer.ts";
import { brokenBodyResponse } from "../support/response.ts";
import { testIfPosix, useTempDir } from "../support/sandbox.ts";

const GITHUB_URL =
  "https://github.com/ishibashi-futos/overbake/releases/download/v2.0.0/bake";

function bytesFetch(text: string, status = 200): FetchLike {
  return async () => new Response(new TextEncoder().encode(text), { status });
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("installBinary", () => {
  const tmp = useTempDir("overbake-installer");

  test("replaces the target file with the downloaded bytes", async () => {
    const target = join(tmp.path, "bake");
    writeFileSync(target, "old binary");

    await installBinary(GITHUB_URL, target, {
      fetch: bytesFetch("new binary v2"),
      expectedSha256: sha256Hex("new binary v2"),
    });

    expect(readFileSync(target, "utf8")).toBe("new binary v2");
  });

  testIfPosix("makes the installed binary executable (0o755)", async () => {
    const target = join(tmp.path, "bake");
    writeFileSync(target, "old");

    await installBinary(GITHUB_URL, target, {
      fetch: bytesFetch("new"),
      expectedSha256: sha256Hex("new"),
    });

    expect(statSync(target).mode & 0o777).toBe(0o755);
  });

  test("leaves no temp directory behind on download failure", async () => {
    const target = join(tmp.path, "bake");
    writeFileSync(target, "old");

    try {
      await installBinary(GITHUB_URL, target, {
        fetch: bytesFetch("", 500),
        expectedSha256: sha256Hex("new"),
      });
      throw new Error("expected throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CliError);
    }

    const leftovers = readdirSync(tmp.path).filter((f) =>
      f.startsWith(".bake-update-"),
    );
    expect(leftovers).toEqual([]);
    // 既存バイナリは保持される
    expect(readFileSync(target, "utf8")).toBe("old");
  });

  test("reports the cause of connection and body failures and keeps the old binary", async () => {
    const target = join(tmp.path, "bake");
    writeFileSync(target, "old");
    const failures: FetchLike[] = [
      async () => {
        throw new TypeError("ECONNRESET");
      },
      async () => brokenBodyResponse("ECONNRESET"),
    ];

    for (const fetch of failures) {
      await expect(
        installBinary(GITHUB_URL, target, {
          fetch,
          expectedSha256: sha256Hex("new"),
        }),
      ).rejects.toThrow(
        /ネットワークエラー: バイナリをダウンロードできませんでした[\s\S]*ECONNRESET/,
      );
    }

    expect(readFileSync(target, "utf8")).toBe("old");
  });

  test("leaves no temp directory behind on success", async () => {
    const target = join(tmp.path, "bake");
    writeFileSync(target, "old");

    await installBinary(GITHUB_URL, target, {
      fetch: bytesFetch("new"),
      expectedSha256: sha256Hex("new"),
    });

    expect(readdirSync(tmp.path)).toEqual(["bake"]);
  });

  test("removes the downloaded file and temp directory when placement fails", async () => {
    // ディレクトリへはファイルを rename できないため、ダウンロード後の配置だけが失敗する
    const target = join(tmp.path, "bake");
    mkdirSync(target);

    await expect(
      installBinary(GITHUB_URL, target, {
        fetch: bytesFetch("new"),
        expectedSha256: sha256Hex("new"),
        platform: "linux",
      }),
    ).rejects.toThrow();

    expect(readdirSync(tmp.path)).toEqual(["bake"]);
  });

  test("rejects when expectedSha256 is missing or mismatches", async () => {
    const target = join(tmp.path, "bake");
    writeFileSync(target, "old");

    await expect(
      installBinary(GITHUB_URL, target, {
        fetch: bytesFetch("new binary"),
      }),
    ).rejects.toThrow(CliError);

    await expect(
      installBinary(GITHUB_URL, target, {
        fetch: bytesFetch("tampered binary"),
        expectedSha256: sha256Hex("expected binary"),
      }),
    ).rejects.toThrow("チェックサム検証に失敗");

    expect(readFileSync(target, "utf8")).toBe("old");
  });

  test("rejects non-HTTPS or disallowed download hosts", async () => {
    const target = join(tmp.path, "bake");
    writeFileSync(target, "old");

    await expect(
      installBinary("http://github.com/ishibashi-futos/overbake/bake", target, {
        fetch: bytesFetch("new"),
        expectedSha256: sha256Hex("new"),
      }),
    ).rejects.toThrow("安全でないプロトコル");

    await expect(
      installBinary("https://evil.example.com/bake", target, {
        fetch: bytesFetch("new"),
        expectedSha256: sha256Hex("new"),
      }),
    ).rejects.toThrow("許可されていないダウンロード元ホスト");
  });

  // Windows 分岐は platform を注入して Unix 上でも検証する
  // （実行中 .exe への上書き rename ができないため、退避 → 配置の順で置換する）。
  describe("win32", () => {
    test("replaces the target via rename-then-place", async () => {
      const target = join(tmp.path, "bake.exe");
      writeFileSync(target, "old binary");

      await installBinary(`${GITHUB_URL}.exe`, target, {
        fetch: bytesFetch("new binary v2"),
        expectedSha256: sha256Hex("new binary v2"),
        platform: "win32",
      });

      expect(readFileSync(target, "utf8")).toBe("new binary v2");
      // 退避ファイルを削除できる環境では残さない
      const backups = readdirSync(tmp.path).filter((f) => f.includes(".old-"));
      expect(backups).toEqual([]);
    });

    test("installs when the target does not exist yet", async () => {
      const target = join(tmp.path, "bake.exe");

      await installBinary(`${GITHUB_URL}.exe`, target, {
        fetch: bytesFetch("fresh"),
        expectedSha256: sha256Hex("fresh"),
        platform: "win32",
      });

      expect(readFileSync(target, "utf8")).toBe("fresh");
    });

    test("cleans up backups left by a previous update", async () => {
      const target = join(tmp.path, "bake.exe");
      writeFileSync(target, "old binary");
      // 実行中ロックで消せずに残った前回の退避ファイル
      const stale = join(tmp.path, "bake.exe.old-999");
      writeFileSync(stale, "two versions ago");
      // 別バイナリの退避ファイルには触れない
      const other = join(tmp.path, "other.exe.old-999");
      writeFileSync(other, "not ours");

      await installBinary(`${GITHUB_URL}.exe`, target, {
        fetch: bytesFetch("new binary v2"),
        expectedSha256: sha256Hex("new binary v2"),
        platform: "win32",
      });

      expect(existsSync(stale)).toBe(false);
      expect(existsSync(other)).toBe(true);
      expect(readFileSync(target, "utf8")).toBe("new binary v2");
    });
  });
});
