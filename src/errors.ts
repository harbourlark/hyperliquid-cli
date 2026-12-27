/**
 * Turn SDK rejections into readable CLI messages.
 *
 * The SDK rejects unknown symbols with an Error whose text tells library users to call
 * `refreshAssetMetadata()`, and some transport failures reject with plain objects that
 * would otherwise print as `[object Object]`.
 */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const obj = err as Record<string, unknown>;
    for (const key of ["message", "error", "msg"]) {
      const value = obj[key];
      if (typeof value === "string" && value.trim()) return value;
    }
    const response = obj["response"];
    if (typeof response === "string" && response.trim()) return response;
    if (response && typeof response === "object") {
      const data = (response as Record<string, unknown>)["data"];
      if (typeof data === "string" && data.trim()) return data;
      if (data && typeof data === "object") {
        const inner = (data as Record<string, unknown>)["error"] ?? (data as Record<string, unknown>)["message"];
        if (typeof inner === "string" && inner.trim()) return inner;
      }
    }
    try {
      const json = JSON.stringify(err);
      if (json && json !== "{}") return json;
    } catch {
      // fall through
    }
  }
  return String(err);
}

export function formatHyperliquidError(err: unknown, symbol?: string): Error {
  const message = describeError(err);
  const unknown = message.match(/Unknown Hyperliquid asset "([^"]*)"/);
  if (unknown) {
    const name = symbol ?? unknown[1];
    return new Error(
      `Unknown Hyperliquid symbol "${name}". Use a perpetual such as BTC or kPEPE, a spot pair such as PURR/USDC or HYPE/USDC (or its @index), or a HIP-3 market such as xyz:TSLA.`,
    );
  }
  return err instanceof Error && message === err.message ? err : new Error(message);
}
