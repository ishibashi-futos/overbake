import { readFileSync } from "node:fs";

/**
 * テキストファイルを読む。無ければ null。
 * 存在確認と読み取りを分けると、その間に別プロセスが消したり改名したりして失敗するため、
 * 読み取りの結果だけで判断する。
 */
export function readTextIfExists(path: string): string | null {
  try {
    return readFileSync(path, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
