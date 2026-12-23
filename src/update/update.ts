import { CliError } from "../cli/error.ts";
import { isEmbeddedEntry } from "../daemon/spawn.ts";
import { BAKE_VERSION } from "../version.ts";
import { ATTESTATION_ASSET, attestedSha256 } from "./attestation.ts";
import { type FetchLike, withNetworkError } from "./fetch.ts";
import {
  fetchLatestRelease,
  type LatestRelease,
  type ReleaseAsset,
} from "./github.ts";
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
  attestedSha256: typeof attestedSha256;
}

const DEFAULT_DEPS: UpdateDeps = {
  fetchLatestRelease,
  installBinary,
  currentBinaryPath,
  isStandalone: () => isEmbeddedEntry(process.argv[1]),
  fetch,
  attestedSha256,
};

/** リリースからアセットを探す。添付されていなければ CliError(1)。 */
function requireAsset(release: LatestRelease, name: string): ReleaseAsset {
  const asset = release.assets.find((a) => a.name === name);
  if (!asset) {
    throw new CliError(
      `リリース ${release.tagName} に ${name} が添付されていません`,
      1,
    );
  }
  return asset;
}

/** リリースに添付された署名付き来歴を取得する。 */
async function downloadAttestation(
  release: LatestRelease,
  fetchImpl: FetchLike,
): Promise<string> {
  const url = requireAsset(release, ATTESTATION_ASSET).browserDownloadUrl;
  validateDownloadUrl(url);

  const failure = "署名ファイルを取得できませんでした";
  const response = await withNetworkError(failure, url, () =>
    fetchImpl(url, { headers: { "User-Agent": "overbake-bake-updater" } }),
  );
  if (!response.ok) {
    throw new CliError(
      `署名ファイルの取得に失敗しました (HTTP ${response.status})`,
      1,
    );
  }
  return withNetworkError(failure, url, () => response.text());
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

  const asset = requireAsset(release, assetName);
  const expectedSha256 = d.attestedSha256(
    await downloadAttestation(release, d.fetch),
    release.tagName,
    assetName,
  );

  console.log(`${release.tagName} をダウンロードしています...`);
  await d.installBinary(asset.browserDownloadUrl, d.currentBinaryPath(), {
    expectedSha256,
  });

  console.log(`bake を ${release.tagName} に更新しました`);
  return 0;
}
