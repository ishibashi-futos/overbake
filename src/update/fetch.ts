import { CliError } from "../cli/error.ts";

/**
 * `fetch` の構造的サブセット型。
 * グローバル `fetch` はこの型に代入可能で、テストでは引数の少ない fake を渡せる。
 */
export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<Response>;

/** HTTPS 通信で Bun の fetch が参照するプロキシ設定の環境変数。 */
const PROXY_ENV_NAMES = [
  "HTTPS_PROXY",
  "https_proxy",
  "ALL_PROXY",
  "all_proxy",
] as const;

/** 例外を「メッセージ (コード)」の 1 行にする。コードがメッセージに含まれる場合は繰り返さない。 */
export function describeCause(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && !error.message.includes(code)
    ? `${error.message} (${code})`
    : error.message;
}

/**
 * 通信処理（接続・本文の受信）を実行し、失敗を原因付きの CliError(1) に変換する。
 *
 * プロキシ経由の失敗は例外だけでは直接接続の失敗と区別できないため、設定の有無も示す。
 * プロキシ URL は認証情報を含み得るので、値は出さず変数名だけを出す。
 */
export async function withNetworkError<T>(
  failure: string,
  url: string,
  operation: () => Promise<T>,
  env: Record<string, string | undefined> = process.env,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const lines = [
      `ネットワークエラー: ${failure}`,
      `  接続先: ${url}`,
      `  原因: ${describeCause(error)}`,
    ];
    const proxyNames = PROXY_ENV_NAMES.filter((name) => env[name]);
    if (proxyNames.length > 0) {
      lines.push(`  プロキシ設定: ${proxyNames.join(", ")}`);
    }
    throw new CliError(lines.join("\n"), 1);
  }
}
