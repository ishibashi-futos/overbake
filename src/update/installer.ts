import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { CliError } from "../cli/error.ts";
import { type FetchLike, withNetworkError } from "./fetch.ts";

/** 旧バイナリの退避ファイル名に付ける接尾辞（`bake.exe.old-1234`）。 */
const BACKUP_SUFFIX = ".old-";

/** ダウンロード元として許可する GitHub ホスト一覧 */
export const DEFAULT_ALLOWED_DOWNLOAD_HOSTS = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
] as const;

/** テスト用に差し替え可能な依存。既定は実行環境の値。 */
export interface InstallDeps {
  fetch: FetchLike;
  platform: NodeJS.Platform;
  /** ダウンロードしたバイナリの期待 SHA-256（64桁の16進文字列）。必須。 */
  expectedSha256: string;
  /** 許可するダウンロード元ホスト一覧（既定: GitHub 公式ドメイン） */
  allowedHosts: readonly string[];
}

/**
 * 実行中の bake バイナリの絶対パス。
 * Bun standalone executable では process.execPath が bake 自身を指す。
 */
export function currentBinaryPath(): string {
  return process.execPath;
}

function isPermissionError(error: unknown): boolean {
  const code = (error as { code?: unknown }).code;
  return code === "EACCES" || code === "EPERM";
}

/**
 * 消せなくても構わないものを削除する（実行中ロック・不在はいずれも無視）。
 * ディレクトリを中身ごと消すのは、呼び出し側が recursive を指定した場合だけ。
 */
function removeQuietly(path: string, recursive = false): void {
  try {
    rmSync(path, { force: true, recursive });
  } catch {
    // Windows では実行中のファイルを削除できない。次回の更新時に掃除する。
  }
}

/**
 * 前回の Windows 更新で削除できずに残った退避ファイルを掃除する。
 * 対象は targetPath と同一ディレクトリの `<binary>.old-*` のみ。
 */
function removeStaleBackups(targetPath: string): void {
  const dir = dirname(targetPath);
  const prefix = `${basename(targetPath)}${BACKUP_SUFFIX}`;

  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.startsWith(prefix)) {
      removeQuietly(join(dir, entry));
    }
  }
}

/**
 * 一時ファイルを targetPath へ配置する。
 *
 * Unix: rename は原子的で、実行中バイナリもそのまま置換できる（旧 inode は開いたまま残る）。
 * Windows: 実行中の .exe へは上書き rename できないため、旧ファイルを退避してから
 *          新ファイルを配置する。退避ファイルは実行中ロックで削除できないことがあり、
 *          その場合は次回の更新時に removeStaleBackups が掃除する。
 */
function replaceBinary(
  tmpPath: string,
  targetPath: string,
  platform: NodeJS.Platform,
): void {
  if (platform !== "win32" || !existsSync(targetPath)) {
    renameSync(tmpPath, targetPath);
    return;
  }

  const backup = `${targetPath}${BACKUP_SUFFIX}${process.pid}`;
  renameSync(targetPath, backup);
  try {
    renameSync(tmpPath, targetPath);
  } catch (error) {
    // 新バイナリを置けなかった場合は旧バイナリを戻し、更新前の状態へ復帰する。
    renameSync(backup, targetPath);
    throw error;
  }
  removeQuietly(backup);
}

/** ダウンロード URL が HTTPS かつ許可されたホストであることを検証する。 */
export function validateDownloadUrl(
  downloadUrl: string,
  allowedHosts: readonly string[] = DEFAULT_ALLOWED_DOWNLOAD_HOSTS,
): void {
  let parsed: URL;
  try {
    parsed = new URL(downloadUrl);
  } catch {
    throw new CliError(`不正なダウンロード URL です: ${downloadUrl}`, 1);
  }

  if (parsed.protocol !== "https:") {
    throw new CliError(
      `安全でないプロトコルは許可されていません: ${parsed.protocol}`,
      1,
    );
  }

  if (!allowedHosts.includes(parsed.hostname)) {
    throw new CliError(
      `許可されていないダウンロード元ホストです: ${parsed.hostname}`,
      1,
    );
  }
}

/** バイト列の SHA-256 ダイジェストを検証し、不一致なら CliError(1) を投げる。 */
export function verifySha256(bytes: Uint8Array, expectedSha256: string): void {
  if (!/^[0-9a-f]{64}$/i.test(expectedSha256)) {
    throw new CliError(
      "チェックサム情報が不正または不足しているため更新を中止しました",
      1,
    );
  }
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new CliError(
      `バイナリのチェックサム検証に失敗しました (期待: ${expectedSha256.toLowerCase()}, 実際: ${actual})`,
      1,
    );
  }
}

/**
 * downloadUrl からバイナリを取得し、SHA-256 を検証した上で targetPath を置換する。
 *
 * 一時ディレクトリは targetPath と同一ディレクトリに `mkdtempSync` で作成する
 * （rename はファイルシステムをまたぐと原子的でなくなる/EXDEV になるため、かつ予測可能な
 * 一時ファイル名によるシンボリックリンク攻撃を防ぐため）。
 */
export async function installBinary(
  downloadUrl: string,
  targetPath: string,
  deps: Partial<InstallDeps> = {},
): Promise<void> {
  const fetchImpl = deps.fetch ?? fetch;
  const platform = deps.platform ?? process.platform;
  const allowedHosts = deps.allowedHosts ?? DEFAULT_ALLOWED_DOWNLOAD_HOSTS;
  const expectedSha256 = deps.expectedSha256 ?? "";

  validateDownloadUrl(downloadUrl, allowedHosts);
  if (!/^[0-9a-f]{64}$/i.test(expectedSha256)) {
    throw new CliError(
      "チェックサム情報が不正または不足しているため更新を中止しました",
      1,
    );
  }

  removeStaleBackups(targetPath);

  let tmpDir: string | undefined;
  try {
    const failure = "バイナリをダウンロードできませんでした";
    const response = await withNetworkError(failure, downloadUrl, () =>
      fetchImpl(downloadUrl, {
        headers: { "User-Agent": "overbake-bake-updater" },
      }),
    );

    if (!response.ok) {
      throw new CliError(
        `バイナリのダウンロードに失敗しました (HTTP ${response.status})`,
        1,
      );
    }

    const bytes = new Uint8Array(
      await withNetworkError(failure, downloadUrl, () =>
        response.arrayBuffer(),
      ),
    );
    verifySha256(bytes, expectedSha256);

    try {
      tmpDir = mkdtempSync(join(dirname(targetPath), ".bake-update-"));
      const tmpPath = join(tmpDir, "bake.tmp");
      await Bun.write(tmpPath, bytes);
      chmodSync(tmpPath, 0o755);
      replaceBinary(tmpPath, targetPath, platform);
    } catch (error) {
      if (isPermissionError(error)) {
        throw new CliError(
          `バイナリを置換する権限がありません: ${targetPath}\n` +
            "管理者権限（sudo / 管理者として実行）で再実行するか、" +
            "書き込み可能な場所へ再インストールしてください。",
          1,
        );
      }
      throw error;
    }
  } finally {
    // 失敗時・成功時ともに専用の一時ディレクトリごと後始末する。
    if (tmpDir !== undefined) {
      removeQuietly(tmpDir, true);
    }
  }
}
