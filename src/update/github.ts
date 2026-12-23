import { CliError } from "../cli/error.ts";
import { describeCause, type FetchLike, withNetworkError } from "./fetch.ts";

const RELEASE_API_URL =
  "https://api.github.com/repos/ishibashi-futos/overbake/releases/latest";

export interface ReleaseAsset {
  name: string;
  browserDownloadUrl: string;
  /** GitHub Releases API が返す sha256 ダイジェスト（"sha256:<64hex>" 形式、存在する場合） */
  digest?: string;
}

export interface LatestRelease {
  /** 例: "v0.2.0" */
  tagName: string;
  /** tagName から先頭 "v" を除いた値。例: "0.2.0" */
  version: string;
  assets: ReleaseAsset[];
}

interface GitHubReleaseResponse {
  tag_name?: unknown;
  assets?: unknown;
}

const REQUEST_HEADERS: Record<string, string> = {
  "User-Agent": "overbake-bake-updater",
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
};

/**
 * GitHub の最新リリースを取得する。
 * ネットワーク失敗・リリース未公開・パース失敗はいずれも CliError(exitCode=1)。
 */
export async function fetchLatestRelease(
  fetchImpl: FetchLike = fetch,
): Promise<LatestRelease> {
  const failure = "最新リリースを取得できませんでした";
  const response = await withNetworkError(failure, RELEASE_API_URL, () =>
    fetchImpl(RELEASE_API_URL, { headers: REQUEST_HEADERS }),
  );

  if (response.status === 404) {
    throw new CliError("リリースがまだ公開されていません", 1);
  }
  if (!response.ok) {
    throw new CliError(
      `GitHub API がエラーを返しました (HTTP ${response.status})`,
      1,
    );
  }

  // 本文の受信失敗（通信）と JSON の解析失敗（内容）を区別するため、分けて行う。
  const text = await withNetworkError(failure, RELEASE_API_URL, () =>
    response.text(),
  );
  let body: GitHubReleaseResponse;
  try {
    body = JSON.parse(text) as GitHubReleaseResponse;
  } catch (error) {
    throw new CliError(
      `GitHub API のレスポンスを解析できませんでした: ${describeCause(error)}`,
      1,
    );
  }

  const tagName = body.tag_name;
  if (typeof tagName !== "string" || tagName.length === 0) {
    throw new CliError("GitHub API のレスポンスに tag_name がありません", 1);
  }

  const rawAssets = Array.isArray(body.assets) ? body.assets : [];
  const assets: ReleaseAsset[] = [];
  for (const asset of rawAssets) {
    const record = asset as {
      name?: unknown;
      browser_download_url?: unknown;
      digest?: unknown;
    };
    const name = record.name;
    const url = record.browser_download_url;
    if (typeof name === "string" && typeof url === "string") {
      const digest =
        typeof record.digest === "string" &&
        /^sha256:[0-9a-f]{64}$/i.test(record.digest)
          ? record.digest.slice("sha256:".length).toLowerCase()
          : undefined;
      assets.push({
        name,
        browserDownloadUrl: url,
        ...(digest !== undefined ? { digest } : {}),
      });
    }
  }

  return {
    tagName,
    version: tagName.replace(/^v/, ""),
    assets,
  };
}
