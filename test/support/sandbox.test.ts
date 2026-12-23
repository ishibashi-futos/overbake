import { expect, test } from "bun:test";
import { waitUntil } from "./sandbox.ts";

test("waitUntil は条件が一度でも成立したら、直後に不成立へ戻っても成功する", async () => {
  const results = [false, true, false];
  await waitUntil(() => results.shift() ?? false, 100);
  expect(results).toEqual([false]);
});

test("waitUntil は時間内に成立しなければ失敗する", async () => {
  await expect(waitUntil(() => false, 20)).rejects.toThrow("timed out");
});
