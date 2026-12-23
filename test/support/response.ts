/** ヘッダーは受信できたが、本文の受信中に通信が失敗した Response を作る。 */
export function brokenBodyResponse(message: string): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new TypeError(message));
      },
    }),
  );
}
