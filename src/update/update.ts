import { CliError } from "../cli/error.ts";
import { isEmbeddedEntry } from "../daemon/spawn.ts";
import { BAKE_VERSION } from "../version.ts";
import { type FetchLike, withNetworkError } from "./fetch.ts";
import { fetchLatestRelease, type LatestRelease } from "./github.ts";
import {
  currentBinaryPath,
  installBinary,
  validateDownloadUrl,
} from "./installer.ts";
import { resolveAssetName } from "./platform.ts";
import { isNewer } from "./semver.ts";

export interface UpdateOptions {
  /** --check: 確認のみ、インストールしない */
  check: boolean;
  /** --force: 同一/新しいバージョンでも再インストール */
  force: boolean;
}

/** テスト用に差し替え可能な依存。既定は実関数。 */
export interface UpdateDeps {
  fetchLatestRelease: typeof fetchLatestRelease;
  installBinary: typeof installBinary;
  currentBinaryPath: typeof currentBinaryPath;
  isStandalone: () => boolean;
  fetch: FetchLike;
}

const DEFAULT_DEPS: UpdateDeps = {
  fetchLatestRelease,
  installBinary,
  currentBinaryPath,
  isStandalone: () => isEmbeddedEntry(process.argv[1]),
  fetch,
};

const CHECKSUM_FILENAMES = [
  "checksums.txt",
  "SHA256SUMS",
  "SHA256SUMS.txt",
] as const;

/**
 * チェックサムテキストから対象アセットの SHA-256（64桁16進）を抽出する。
 * `sha256sum` 形式（`<hex>  <filename>` / `<hex> *<filename>`）と、
 * 単一ハッシュのみの `.sha256` ファイルの両方に対応する。
 */
export function parseChecksumForAsset(
  text: string,
  assetName: string,
): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  for (const line of lines) {
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line);
    if (match?.[1] && match[2]?.trim() === assetName) {
      return match[1].toLowerCase();
    }
  }

  if (lines.length === 1 && /^[0-9a-f]{64}$/i.test(lines[0] ?? "")) {
    return (lines[0] as string).toLowerCase();
  }

  return null;
}

/**
 * リリース情報から対象アセットの期待 SHA-256 を解決する。
 * 1. asset.digest（GitHub API が返すダイジェスト）
 * 2. `<assetName>.sha256` または `checksums.txt` 等のチェックサムアセット
 */
async function resolveExpectedSha256(
  release: LatestRelease,
  assetName: string,
  digest: string | undefined,
  fetchImpl: FetchLike,
): Promise<string> {
  if (digest && /^[0-9a-f]{64}$/i.test(digest)) {
    return digest.toLowerCase();
  }

  const candidates = [`${assetName}.sha256`, ...CHECKSUM_FILENAMES];
  const checksumAsset = candidates
    .map((name) => release.assets.find((a) => a.name === name))
    .find((a) => a !== undefined);

  if (!checksumAsset) {
    throw new CliError(
      `リリース ${release.tagName} にチェックサム情報がありません。安全のため更新を中止します。`,
      1,
    );
  }

  const checksumUrl = checksumAsset.browserDownloadUrl;
  validateDownloadUrl(checksumUrl);

  const failure = "チェックサムファイルを取得できませんでした";
  const response = await withNetworkError(failure, checksumUrl, () =>
    fetchImpl(checksumUrl, {
      headers: { "User-Agent": "overbake-bake-updater" },
    }),
  );

  if (!response.ok) {
    throw new CliError(
      `チェックサムファイルの取得に失敗しました (HTTP ${response.status})`,
      1,
    );
  }

  const text = await withNetworkError(failure, checksumUrl, () =>
    response.text(),
  );
  const parsed = parseChecksumForAsset(text, assetName);
  if (!parsed) {
    throw new CliError(
      `チェックサムファイルに ${assetName} のハッシュが見つかりません`,
      1,
    );
  }
  return parsed;
}

/**
 * `bake update` の実体。
 * 戻り値は終了コード（0: 成功/最新、1: 実行時失敗、2: 設定エラー）。
 * CliError は呼び出し側 main.ts の catch が exitCode を尊重する。
 */
export async function runUpdate(
  options: UpdateOptions,
  deps: Partial<UpdateDeps> = {},
): Promise<number> {
  const d = { ...DEFAULT_DEPS, ...deps };

  // 非対応プラットフォームは CliError(2) を投げる（main.ts の catch が処理）。
  const assetName = resolveAssetName();

  const release = await d.fetchLatestRelease();

  if (!isNewer(release.version, BAKE_VERSION) && !options.force) {
    console.log(`bake は最新です (v${BAKE_VERSION})`);
    return 0;
  }

  if (options.check) {
    console.log(
      `新しいバージョンが利用可能です: ${release.tagName} (現在: v${BAKE_VERSION})`,
    );
    console.log("`bake update` で更新できます。");
    return 0;
  }

  if (!d.isStandalone()) {
    throw new CliError(
      "スタンドアロンバイナリとして実行されていないため自己更新できません（`bun run build` 等で再ビルドしてください）",
      2,
    );
  }

  const asset = release.assets.find((a) => a.name === assetName);
  if (!asset) {
    throw new CliError(
      `リリース ${release.tagName} に ${assetName} が添付されていません`,
      1,
    );
  }

  const expectedSha256 = await resolveExpectedSha256(
    release,
    assetName,
    asset.digest,
    d.fetch,
  );

  console.log(`${release.tagName} をダウンロードしています...`);
  await d.installBinary(asset.browserDownloadUrl, d.currentBinaryPath(), {
    expectedSha256,
  });

  console.log(`bake を ${release.tagName} に更新しました`);
  return 0;
}
