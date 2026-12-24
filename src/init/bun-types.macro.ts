// ビルド時に実行されるマクロ。node_modules の型定義を 1 つの文字列に固めて bake へ埋め込む。
import { readFileSync } from "node:fs";
import { join } from "node:path";

const NODE_MODULES = join(import.meta.dir, "../../node_modules");

/** @types/bun と、その型が参照するパッケージ */
const PACKAGES = ["@types/bun", "@types/node", "bun-types", "undici-types"];

/** 型の解決に必要なファイルとライセンス（bun-types が同梱する Markdown は除く） */
const TYPE_FILES = new Bun.Glob("**/{package.json,LICENSE*,*.d.ts}");

/** node_modules からの相対パス → 内容 の JSON を gzip + base64 にして返す */
export function packBunTypes(): string {
  const files: Record<string, string> = {};
  for (const name of PACKAGES) {
    const cwd = join(NODE_MODULES, name);
    for (const file of [...TYPE_FILES.scanSync({ cwd })].sort()) {
      files[join(name, file)] = readFileSync(join(cwd, file), "utf-8");
    }
  }
  return Buffer.from(Bun.gzipSync(JSON.stringify(files))).toString("base64");
}
