import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readTextIfExists } from "../../src/shared/read-text.ts";
import { useTempDir } from "../support/sandbox.ts";

describe("readTextIfExists", () => {
  const tmp = useTempDir("overbake-read-text");

  test("ファイルの内容を返す", () => {
    const path = join(tmp.path, "a.txt");
    writeFileSync(path, "内容");
    expect(readTextIfExists(path)).toBe("内容");
  });

  test("ファイルが無ければ null", () => {
    expect(readTextIfExists(join(tmp.path, "missing.txt"))).toBeNull();
  });

  test("無いこと以外のエラーは握りつぶさない", () => {
    expect(() => readTextIfExists(tmp.path)).toThrow();
  });
});
