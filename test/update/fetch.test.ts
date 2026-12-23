import { describe, expect, test } from "bun:test";
import { CliError } from "../../src/cli/error.ts";
import { describeCause, withNetworkError } from "../../src/update/fetch.ts";

const URL = "https://api.github.com/x";

function codedError(message: string, code: string): Error {
  return Object.assign(new TypeError(message), { code });
}

async function messageOf(
  error: unknown,
  env: Record<string, string | undefined>,
): Promise<string> {
  const caught = await withNetworkError(
    "取得できませんでした",
    URL,
    () => Promise.reject(error),
    env,
  ).catch((e: unknown) => e);
  expect(caught).toBeInstanceOf(CliError);
  expect((caught as CliError).exitCode).toBe(1);
  return (caught as CliError).message;
}

describe("describeCause", () => {
  test("appends the error code when the message lacks it", () => {
    expect(
      describeCause(
        codedError("self signed certificate", "DEPTH_ZERO_SELF_SIGNED_CERT"),
      ),
    ).toBe("self signed certificate (DEPTH_ZERO_SELF_SIGNED_CERT)");
  });

  test("does not repeat a code already in the message", () => {
    const message = "getaddrinfo ENOTFOUND api.github.com";
    expect(describeCause(codedError(message, "ENOTFOUND"))).toBe(message);
  });

  test("stringifies non-Error values", () => {
    expect(describeCause("boom")).toBe("boom");
  });
});

describe("withNetworkError", () => {
  test("returns the result on success", async () => {
    expect(await withNetworkError("失敗", URL, async () => 42)).toBe(42);
  });

  test("reports the destination and the cause", async () => {
    expect(await messageOf(new Error("boom"), {})).toBe(
      `ネットワークエラー: 取得できませんでした\n  接続先: ${URL}\n  原因: boom`,
    );
  });

  test("names the proxy variables without exposing their values", async () => {
    const message = await messageOf(new Error("boom"), {
      HTTPS_PROXY: "http://user:secret@proxy.example:8080",
      ALL_PROXY: "",
    });
    expect(message).toEndWith("\n  プロキシ設定: HTTPS_PROXY");
  });

  test("keeps the cause of a real fetch failure", async () => {
    // 閉じたポートへ実際に接続し、Bun の例外から原因が残ることを確認する。
    const server = Bun.serve({ port: 0, fetch: () => new Response() });
    const url = `http://127.0.0.1:${server.port}/`;
    await server.stop(true);

    await expect(
      withNetworkError("失敗", url, () => fetch(url, { proxy: "" }), {}),
    ).rejects.toThrow("ECONNREFUSED");
  });
});
