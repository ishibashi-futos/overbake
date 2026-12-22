import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertTrustedBakefile,
  discoverBakefile,
} from "../../src/bakefile/discover.ts";
import {
  BakefileNotFoundError,
  UntrustedBakefileError,
} from "../../src/shared/errors.ts";
import { useTempDir } from "../support/sandbox.ts";

describe("discoverBakefile", () => {
  const tmp = useTempDir("overbake-test");

  test("finds Bakefile.ts in current directory", () => {
    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    writeFileSync(bakefilePath, "// test");

    process.chdir(tmp.path);
    const result = discoverBakefile();
    expect(realpathSync(result)).toBe(realpathSync(bakefilePath));
  });

  test("searches upward for Bakefile.ts", () => {
    const bakefilePath = resolve(tmp.path, "Bakefile.ts");
    writeFileSync(bakefilePath, "// test");

    const subDir = resolve(tmp.path, "sub", "deep");
    mkdirSync(subDir, { recursive: true });

    process.chdir(subDir);
    const result = discoverBakefile();
    expect(realpathSync(result)).toBe(realpathSync(bakefilePath));
  });

  test("throws BakefileNotFoundError when Bakefile.ts does not exist", () => {
    process.chdir(tmp.path);
    expect(() => discoverBakefile()).toThrow(BakefileNotFoundError);
  });

  test("rejects Bakefile.ts owned by another user or world-writable", () => {
    expect(() =>
      assertTrustedBakefile("/tmp/proj/Bakefile.ts", {
        getUid: () => 1000,
        stat: () => ({ uid: 2000, mode: 0o100644 }),
      }),
    ).toThrow(UntrustedBakefileError);

    expect(() =>
      assertTrustedBakefile("/tmp/proj/Bakefile.ts", {
        getUid: () => 1000,
        stat: () => ({ uid: 1000, mode: 0o100666 }),
      }),
    ).toThrow(UntrustedBakefileError);

    expect(() =>
      assertTrustedBakefile("/tmp/proj/Bakefile.ts", {
        getUid: () => 1000,
        stat: (p) =>
          p.endsWith("Bakefile.ts")
            ? { uid: 1000, mode: 0o100644 }
            : { uid: 1000, mode: 0o040777 },
      }),
    ).toThrow(UntrustedBakefileError);
  });
});
