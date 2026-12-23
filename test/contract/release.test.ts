import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ATTESTATION_ASSET,
  RELEASE_WORKFLOW,
} from "../../src/update/attestation.ts";
import { RELEASE_ASSETS } from "../../src/update/platform.ts";

// リリースワークフローと bake update が、同じ名前と順序を前提にしていることを保証する契約テスト。
interface Job {
  if?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  strategy?: { matrix: { include: { asset: string }[] } };
  steps: { uses?: string; with?: Record<string, unknown> }[];
}

const { jobs } = Bun.YAML.parse(
  readFileSync(resolve(import.meta.dir, "../..", RELEASE_WORKFLOW), "utf-8"),
) as { jobs: Record<string, Job> };

const stepUsing = (job: string, action: string) =>
  jobs[job]?.steps.find((step) => step.uses?.startsWith(`${action}@`))?.with;

describe("リリースの契約", () => {
  test("ビルドするバイナリの名前が bake update の対象と一致する", () => {
    const built = Object.values(jobs).flatMap(
      (job) => job.strategy?.matrix.include.map(({ asset }) => asset) ?? [],
    );
    expect(built.sort()).toEqual([...RELEASE_ASSETS].sort());
  });

  test("macOS のビルドはタグの push だけで実行する", () => {
    expect(jobs["build-macos"]?.if).toBe("github.ref_type == 'tag'");
  });

  test("署名ファイルの名前が bake update の対象と一致する", () => {
    expect(stepUsing("attest", "actions/upload-artifact")).toMatchObject({
      name: ATTESTATION_ASSET,
      path: ATTESTATION_ASSET,
    });
  });

  test("署名と検証を終えてから、公開せずに下書きを作る", () => {
    expect(jobs.attest?.needs).toEqual(["build", "build-macos"]);
    expect(jobs.verify?.needs).toBe("attest");
    expect(jobs.release?.needs).toBe("verify");
    expect(stepUsing("release", "softprops/action-gh-release")?.draft).toBe(
      true,
    );
  });

  test("書き込み権限を必要な job だけに与える", () => {
    const writable = Object.entries(jobs).flatMap(([name, job]) =>
      Object.entries(job.permissions ?? {})
        .filter(([, access]) => access === "write")
        .map(([scope]) => `${name}:${scope}`),
    );
    expect(writable.sort()).toEqual([
      "attest:attestations",
      "attest:id-token",
      "release:contents",
    ]);
  });
});
