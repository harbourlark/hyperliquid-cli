import { test } from "node:test";
import assert from "node:assert/strict";
import { describeError, formatHyperliquidError, hip3DexOf } from "../dist/index.js";

test("hip3DexOf returns the builder DEX prefix only for HIP-3 coins", () => {
  assert.equal(hip3DexOf("xyz:TSLA"), "xyz");
  assert.equal(hip3DexOf("BTC"), undefined);
  assert.equal(hip3DexOf("PURR/USDC"), undefined);
});

test("unknown asset errors become CLI guidance without SDK internals", () => {
  const err = formatHyperliquidError(
    new Error('Unknown Hyperliquid asset "BTCUSDT". Coin names are case-sensitive; try the upper-case symbol. Call refreshAssetMetadata() after a new listing.'),
  );
  assert.match(err.message, /Unknown Hyperliquid symbol "BTCUSDT"/);
  assert.match(err.message, /xyz:TSLA/);
  assert.doesNotMatch(err.message, /refreshAssetMetadata/);
});

test("plain-object rejections are described instead of [object Object]", () => {
  assert.equal(describeError({ message: "rate limited" }), "rate limited");
  assert.equal(describeError({ response: { data: { error: "bad request" } } }), "bad request");
  assert.equal(describeError("plain"), "plain");
  assert.notEqual(describeError({ code: 500 }), "[object Object]");
});

test("other errors keep their original message", () => {
  const original = new Error("Size must be a positive number.");
  assert.equal(formatHyperliquidError(original), original);
});
