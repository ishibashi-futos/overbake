import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { OVERBAKE_DIR } from "../daemon/paths.ts";
import { packBunTypes } from "./bun-types.macro.ts" with { type: "macro" };

const PACKED_TYPES = packBunTypes();

/** 同梱した型の書き出し先。Bakefile.d.ts がここの bun.d.ts を参照する */
const TYPES_DIR = join(OVERBAKE_DIR, "types");

/** TypeScript と同じく、root から上位へ node_modules/@types/bun を探す */
function hasBunTypes(root: string): boolean {
  if (existsSync(join(root, "node_modules/@types/bun"))) return true;
  const parent = dirname(root);
  return parent !== root && hasBunTypes(parent);
}

/**
 * @types/bun のないプロジェクトに、bake が同梱する Bun / Node.js の型を書き出す。
 * 書き出したら true、プロジェクト側の @types/bun が使えるため不要なら false を返す。
 *
 * bun.d.ts からの参照は .overbake/types/node_modules で解決される。プロジェクト直下に
 * node_modules を作らないのは、Bun の auto-install が無効になるのを避けるため。
 */
export function writeBunTypes(root: string): boolean {
  if (hasBunTypes(root)) return false;

  const typesDir = join(root, TYPES_DIR);
  const files: Record<string, string> = JSON.parse(
    new TextDecoder().decode(
      Bun.gunzipSync(Buffer.from(PACKED_TYPES, "base64")),
    ),
  );

  // 以前の bake が書き出した古い型を残さない
  rmSync(typesDir, { recursive: true, force: true });
  for (const [path, content] of Object.entries(files)) {
    const target = join(typesDir, "node_modules", path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  writeFileSync(join(typesDir, ".gitignore"), "*\n");
  writeFileSync(join(typesDir, "bun.d.ts"), '/// <reference types="bun" />\n');
  return true;
}
