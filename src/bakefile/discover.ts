import { existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  BakefileNotFoundError,
  UntrustedBakefileError,
} from "../shared/errors.ts";

export interface DiscoverDeps {
  cwd: () => string;
  exists: (path: string) => boolean;
  stat: (path: string) => { uid: number; mode: number };
  getUid: (() => number) | undefined;
}

const DEFAULT_DEPS: DiscoverDeps = {
  cwd: () => process.cwd(),
  exists: existsSync,
  stat: (path) => statSync(path),
  getUid: process.getuid,
};

/**
 * 発見した Bakefile.ts が信頼できる所有者・パーミッションか検証する（POSIX のみ）。
 * 他ユーザー所有またはワールドライタブルなファイル・ディレクトリは読み込みを拒否する。
 */
export function assertTrustedBakefile(
  filePath: string,
  deps: Pick<DiscoverDeps, "stat" | "getUid"> = DEFAULT_DEPS,
): void {
  const uid = deps.getUid?.();
  if (uid === undefined) return;

  const fileStat = deps.stat(filePath);
  if (uid !== 0 && fileStat.uid !== uid) {
    throw new UntrustedBakefileError(
      filePath,
      `owned by uid ${fileStat.uid}, expected ${uid}`,
    );
  }
  if ((fileStat.mode & 0o002) !== 0) {
    throw new UntrustedBakefileError(filePath, "file is world-writable");
  }

  const dirStat = deps.stat(dirname(filePath));
  if (uid !== 0 && dirStat.uid !== uid) {
    throw new UntrustedBakefileError(
      filePath,
      `parent directory is owned by uid ${dirStat.uid}, expected ${uid}`,
    );
  }
  // sticky bit (0o1000) が無いワールドライタブルディレクトリは別ユーザーがファイルを差し替え得る
  if ((dirStat.mode & 0o002) !== 0 && (dirStat.mode & 0o1000) === 0) {
    throw new UntrustedBakefileError(
      filePath,
      "parent directory is world-writable",
    );
  }
}

export function discoverBakefile(deps: Partial<DiscoverDeps> = {}): string {
  const d = { ...DEFAULT_DEPS, ...deps };
  let current = d.cwd();

  while (true) {
    const bakefile = resolve(current, "Bakefile.ts");
    if (d.exists(bakefile)) {
      assertTrustedBakefile(bakefile, d);
      return bakefile;
    }

    const parent = dirname(current);
    if (parent === current) {
      throw new BakefileNotFoundError();
    }

    current = parent;
  }
}
