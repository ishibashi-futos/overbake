import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CliError } from "../../src/cli/error.ts";
import {
  attestedSha256,
  sha256Of,
  type Subject,
  verifyProvenance,
} from "../../src/update/attestation.ts";

// 実在する来歴を使い、署名の検証を模造品に置き換えずに確かめる。出典:
// https://registry.npmjs.org/-/npm/v1/attestations/@sigstore%2fverify@4.1.5
// overbake のリリースと同じく、GitHub Actions が Sigstore 公開インスタンスで署名したもの。
const BUNDLE = readFileSync(
  join(import.meta.dir, "../fixtures/sigstore-verify-4.1.5.sigstore.json"),
  "utf-8",
);
const SIGNER =
  "https://github.com/sigstore/sigstore-js/.github/workflows/release.yml@refs/heads/main";

interface EditableBundle {
  dsseEnvelope: { payload: string; signatures: { sig: string }[] };
  verificationMaterial: { tlogEntries: unknown[] };
}

function tampered(edit: (bundle: EditableBundle) => void): string {
  const bundle = JSON.parse(BUNDLE) as EditableBundle;
  edit(bundle);
  return JSON.stringify(bundle);
}

describe("verifyProvenance", () => {
  test("returns the subjects of a genuine provenance", () => {
    expect(verifyProvenance(BUNDLE, SIGNER).map((s) => s.name)).toEqual([
      "pkg:npm/%40sigstore/verify@4.1.5",
    ]);
  });

  test.each([
    ["another repository", SIGNER.replace("sigstore-js", "other")],
    ["another workflow", SIGNER.replace("release.yml", "build.yml")],
    ["another ref", SIGNER.replace("heads/main", "tags/v1.0.0")],
    ["a prefix of the signer", SIGNER.slice(0, -1)],
    ["a pattern matching the signer", SIGNER.replace("release", ".*")],
  ])("rejects a signer that is %s", (_, signer) => {
    expect(() => verifyProvenance(BUNDLE, signer)).toThrow(
      "certificate identity error",
    );
  });

  test("rejects a rewritten statement", () => {
    const bundle = tampered(({ dsseEnvelope }) => {
      const statement = Buffer.from(dsseEnvelope.payload, "base64").toString();
      dsseEnvelope.payload = Buffer.from(
        statement.replace("verify@4.1.5", "verify@4.1.6"),
      ).toString("base64");
    });
    expect(() => verifyProvenance(bundle, SIGNER)).toThrow();
  });

  test("rejects a bundle without a transparency log entry", () => {
    const bundle = tampered(({ verificationMaterial }) => {
      verificationMaterial.tlogEntries = [];
    });
    expect(() => verifyProvenance(bundle, SIGNER)).toThrow();
  });
});

describe("sha256Of", () => {
  const subjects: Subject[] = [
    { name: "bake-linux-x64", digest: { sha256: "a".repeat(64) } },
    { name: "bake-darwin-arm64", digest: { sha256: "b".repeat(64) } },
    { name: "sha512-only", digest: { sha512: "c".repeat(128) } },
  ];

  test("returns the digest of the named asset", () => {
    expect(sha256Of(subjects, "bake-darwin-arm64")).toBe("b".repeat(64));
  });

  test.each(["bake-windows-x64.exe", "sha512-only"])(
    "rejects %s, which has no SHA-256",
    (name) => {
      expect(() => sha256Of(subjects, name)).toThrow(name);
    },
  );
});

describe("attestedSha256", () => {
  test.each([
    ["a genuine provenance signed by another repository", BUNDLE],
    ["content that is not a bundle", "<html>"],
  ])("rejects %s with CliError(1) and the cause", (_, bundleText) => {
    let error: unknown;
    try {
      attestedSha256(bundleText, "v9.9.9", "bake-linux-x64");
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).exitCode).toBe(1);
    expect((error as CliError).message).toMatch(
      /^リリース v9\.9\.9 の署名を検証できませんでした[\s\S]*原因: .+/,
    );
  });
});
