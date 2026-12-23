// リリースの配布ファイルを、`bake update` と同じ処理で検証する。
// 検証できない署名のまま公開すると利用者が更新できなくなるため、CI が下書きを作る前に実行する。
//
// 使い方: bun scripts/verify-release.ts <配布ファイルのディレクトリ> <タグ>
import { join } from "node:path";
import {
  ATTESTATION_ASSET,
  attestedSha256,
} from "../src/update/attestation.ts";
import { verifySha256 } from "../src/update/installer.ts";
import { RELEASE_ASSETS } from "../src/update/platform.ts";

const [dir, tagName] = process.argv.slice(2);
if (dir === undefined || tagName === undefined) {
  throw new Error(
    "使い方: bun scripts/verify-release.ts <配布ファイルのディレクトリ> <タグ>",
  );
}

const bundleText = await Bun.file(join(dir, ATTESTATION_ASSET)).text();
for (const name of RELEASE_ASSETS) {
  const sha256 = attestedSha256(bundleText, tagName, name);
  verifySha256(await Bun.file(join(dir, name)).bytes(), sha256);
  console.log(`✓ ${name} (sha256:${sha256})`);
}
