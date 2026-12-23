import { bundleFromJSON } from "@sigstore/bundle";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import { toSignedEntity, toTrustMaterial, Verifier } from "@sigstore/verify";
import { CliError } from "../cli/error.ts";
import { describeCause } from "./fetch.ts";
// Sigstore 公開インスタンスの信頼の起点（認証局と透明性ログの公開鍵）。次のファイルの写し:
// https://github.com/sigstore/root-signing/blob/main/targets/trusted_root.json
import trustedRoot from "./trusted-root.json";

/** CI がリリースに添付する、全バイナリ共通の署名付き来歴（Sigstore bundle）のアセット名。 */
export const ATTESTATION_ASSET = "bake.sigstore.json";

/** リリースをビルド・署名するワークフロー。証明書に署名者として記録される。 */
export const RELEASE_WORKFLOW = ".github/workflows/build.yml";

const GITHUB_ACTIONS_ISSUER = "https://token.actions.githubusercontent.com";
const PROVENANCE_PREDICATE_TYPE = "https://slsa.dev/provenance/v1";

/** 来歴が対象とするファイル。 */
export interface Subject {
  name: string;
  digest: Record<string, string>;
}

interface Statement {
  predicateType: string;
  subject: Subject[];
}

/** 文字列全体と完全に一致する正規表現を作る（sigstore の署名者の照合は部分一致のため）。 */
function exactly(text: string): RegExp {
  return new RegExp(`^${RegExp.escape(text)}$`);
}

/**
 * 来歴の署名を検証し、対象ファイルの一覧を返す。
 * signer（`<ワークフローの URL>@<ref>`）が GitHub Actions 上で署名したものでなければ例外を投げる。
 */
export function verifyProvenance(
  bundleText: string,
  signer: string,
): Subject[] {
  const bundle = bundleFromJSON(JSON.parse(bundleText));
  new Verifier(toTrustMaterial(TrustedRoot.fromJSON(trustedRoot))).verify(
    toSignedEntity(bundle),
    {
      subjectAlternativeName: exactly(signer),
      extensions: { issuer: GITHUB_ACTIONS_ISSUER },
    },
  );

  if (bundle.content.$case !== "dsseEnvelope") {
    throw new Error("来歴ではなくファイルへの署名です");
  }
  const statement = JSON.parse(
    bundle.content.dsseEnvelope.payload.toString("utf-8"),
  ) as Statement;
  if (statement.predicateType !== PROVENANCE_PREDICATE_TYPE) {
    throw new Error(`来歴の形式が違います: ${statement.predicateType}`);
  }
  return statement.subject;
}

/** 来歴の対象から assetName の SHA-256 を取り出す。 */
export function sha256Of(subjects: Subject[], assetName: string): string {
  const sha256 = subjects.find((s) => s.name === assetName)?.digest.sha256;
  if (sha256 === undefined) {
    throw new Error(`来歴に ${assetName} の SHA-256 がありません`);
  }
  return sha256;
}

/**
 * tagName のリリースワークフローが assetName としてビルドしたバイナリの SHA-256 を返す。
 * 署名者にタグを含めて照合するため、別のバージョンの来歴も受け付けない。
 */
export function attestedSha256(
  bundleText: string,
  tagName: string,
  assetName: string,
): string {
  try {
    const signer = `https://github.com/ishibashi-futos/overbake/${RELEASE_WORKFLOW}@refs/tags/${tagName}`;
    return sha256Of(verifyProvenance(bundleText, signer), assetName);
  } catch (error) {
    throw new CliError(
      `リリース ${tagName} の署名を検証できませんでした。安全のため中止します。\n` +
        `  原因: ${describeCause(error)}`,
      1,
    );
  }
}
