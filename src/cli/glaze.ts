import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { assertTrustedBakefile } from "../bakefile/discover.ts";
import { CliError } from "./error.ts";

/**
 * `bake glaze [<path>]` — 同梱の Bun の `bun fmt` で Bakefile.ts を整形する。
 *
 * - `path` 省略時はカレントディレクトリ直下の `Bakefile.ts` が対象（上方向探索はしない）。
 * - `check` が true のときはファイルを書き換えず、整形が必要なら 1 を返す（CI 用）。
 *
 * `BUN_BE_BUN=1` を付けると、コンパイル済みの bake 自身が bun の CLI として動くため、
 * Bun をインストールしていない環境でも使える（開発時の execPath は bun なので影響しない）。
 *
 * @returns 終了コード（0: 整形済み or 整形完了 / 1: --check で未整形 / 2: 構文エラーなど）
 */
export function runGlaze(filePath: string | undefined, check: boolean): number {
  const display = filePath ?? "Bakefile.ts";
  const target = resolve(display);

  // ディレクトリを渡すと bun fmt が配下を全て整形するため、ファイルだけを受け付ける
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
    if (filePath) {
      throw new CliError(`ファイルが見つかりません: ${display}`, 2);
    }
    throw new CliError(
      "Bakefile.ts が見つかりません（`bake init` で作成できます）",
      2,
    );
  }
  // bun fmt はプロジェクトの JS 設定（prettier.config.mjs など）を実行するため、読み込み時と同じ確認をする
  assertTrustedBakefile(target);

  const args = ["fmt", "--no-script"];
  // --check は「Run bun fmt」と案内するため、ファイル名だけを出す --list-different を使う
  if (check) args.push("--list-different");

  // "-" で始まるファイル名がオプションとして解釈されないよう "./" を付ける
  args.push(`./${basename(target)}`);

  const result = spawnSync(process.execPath, args, {
    cwd: dirname(target),
    env: { ...process.env, BUN_BE_BUN: "1" },
    stdio: "inherit",
  });
  if (result.error) throw result.error;

  if (check && result.status === 1) {
    console.log(`${display} needs glazing (run \`bake glaze\`)`);
  }
  // シグナルで終了した場合は status が null になる
  return result.status ?? 1;
}
