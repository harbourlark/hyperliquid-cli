import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FUNDING_INTERVALS_PER_YEAR,
  buildPerpSnapshots,
  computeOrderBookMetrics,
  orderBookMetricsFromResponse,
  rankFunding,
  screenPerps,
} from "../dist/analytics.js";

const bids = [
  { px: "100", sz: "3", n: 2 },
  { px: "99.5", sz: "2", n: 1 },
  { px: "98", sz: "10", n: 4 },
];
const asks = [
  { px: "101", sz: "1", n: 1 },
  { px: "101.5", sz: "1", n: 1 },
  { px: "103", sz: "5", n: 3 },
];

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~= ${b}`);

test("order book metrics: mid, spread, and spread in bps", () => {
  const m = computeOrderBookMetrics("TEST", 1, bids, asks);
  assert.equal(m.bestBid, 100);
  assert.equal(m.bestAsk, 101);
  close(m.midPrice, 100.5);
  close(m.spread, 1);
  close(m.spreadBps, (1 / 100.5) * 10_000);
});

test("order book metrics: micro-price leans towards the thinner side", () => {
  const m = computeOrderBookMetrics("TEST", 1, bids, asks);
  // (bestBid * askSize + bestAsk * bidSize) / (bidSize + askSize)
  close(m.microPrice, (100 * 1 + 101 * 3) / 4);
});

test("order book metrics: depth and notional imbalance", () => {
  const m = computeOrderBookMetrics("TEST", 1, bids, asks);
  close(m.bidSize, 15);
  close(m.askSize, 7);
  const bidN = 100 * 3 + 99.5 * 2 + 98 * 10;
  const askN = 101 * 1 + 101.5 * 1 + 103 * 5;
  close(m.bidNotionalUsd, bidN);
  close(m.askNotionalUsd, askN);
  close(m.imbalance, (bidN - askN) / (bidN + askN));
  assert.equal(m.bidOrders, 7);
  assert.equal(m.askOrders, 5);
  assert.equal(m.pressure, "bid-heavy");
});

test("order book metrics: depth limits levels per side", () => {
  const m = computeOrderBookMetrics("TEST", 1, bids, asks, { depth: 1 });
  close(m.bidSize, 3);
  close(m.askSize, 1);
  assert.equal(m.levelsAnalysed, 1);
});

test("order book metrics: sorts unordered levels", () => {
  const m = computeOrderBookMetrics("TEST", 1, [...bids].reverse(), [...asks].reverse());
  assert.equal(m.bestBid, 100);
  assert.equal(m.bestAsk, 101);
});

test("order book metrics: percentage bands from mid", () => {
  const m = computeOrderBookMetrics("TEST", 1, bids, asks, { bandsPct: [0.6, 3] });
  assert.equal(m.bands.length, 2);
  // 0.6% of 100.5 is ~0.603: bids >= 99.897, asks <= 101.103
  close(m.bands[0].bidSize, 3);
  close(m.bands[0].askSize, 1);
  // 3% of 100.5 is ~3.015: bids >= 97.485, asks <= 103.515 (all levels)
  close(m.bands[1].bidSize, 15);
  close(m.bands[1].askSize, 7);
});

test("order book metrics: empty side yields null spread and unknown pressure", () => {
  const m = computeOrderBookMetrics("TEST", 1, bids, []);
  assert.equal(m.bestAsk, null);
  assert.equal(m.spreadBps, null);
  assert.equal(m.microPrice, null);
  assert.equal(m.imbalance, 1);
  const empty = computeOrderBookMetrics("TEST", 1, [], []);
  assert.equal(empty.imbalance, null);
  assert.equal(empty.pressure, "unknown");
  assert.equal(empty.bands[0].imbalance, null);
});

test("order book metrics: ignores malformed levels", () => {
  const m = computeOrderBookMetrics("TEST", 1, [{ px: "abc", sz: "1" }, { px: "-5", sz: "1" }, ...bids], asks);
  assert.equal(m.bestBid, 100);
  close(m.bidSize, 15);
});

test("orderBookMetricsFromResponse maps SDK response shape", () => {
  const m = orderBookMetricsFromResponse({ coin: "BTC", time: 42, levels: [bids, asks] });
  assert.equal(m.symbol, "BTC");
  assert.equal(m.time, 42);
  close(m.midPrice, 100.5);
});

const asset = (name, extra = {}) => ({ name, szDecimals: 2, maxLeverage: 10, marginTableId: 1, ...extra });
const ctx = (o = {}) => ({
  dayBaseVlm: "0",
  dayNtlVlm: "1000000",
  funding: "0.0000125",
  impactPxs: null,
  markPx: "100",
  midPx: "100",
  openInterest: "5000",
  oraclePx: "100",
  premium: "0.0005",
  prevDayPx: "80",
  ...o,
});

const sample = () => [
  {
    collateralToken: 0,
    marginTables: [],
    universe: [asset("AAA"), asset("BBB"), asset("CCC"), asset("OLD", { isDelisted: true }), asset("DDD", { maxLeverage: 3 })],
  },
  [
    ctx({ funding: "0.0001", dayNtlVlm: "5000000", openInterest: "10000", prevDayPx: "100" }),
    ctx({ funding: "-0.0002", dayNtlVlm: "200000", openInterest: "20000", markPx: "50", prevDayPx: "40" }),
    ctx({ funding: "0.0000125", dayNtlVlm: "9000000", openInterest: "1000", prevDayPx: "125", premium: null }),
    ctx(),
    ctx({ funding: "-0.00001", dayNtlVlm: "0", openInterest: "0", prevDayPx: "0" }),
  ],
];

test("buildPerpSnapshots skips delisted and missing contexts", () => {
  const rows = buildPerpSnapshots(sample());
  assert.deepEqual(rows.map((r) => r.symbol), ["AAA", "BBB", "CCC", "DDD"]);
});

test("buildPerpSnapshots derives funding, open interest, change, and premium", () => {
  const [aaa] = buildPerpSnapshots(sample());
  close(aaa.fundingHourlyPct, 0.01);
  close(aaa.funding8hPct, 0.08);
  close(aaa.fundingAnnualisedPct, 0.0001 * FUNDING_INTERVALS_PER_YEAR * 100);
  close(aaa.openInterestUsd, 10000 * 100);
  close(aaa.change24hPct, 0);
  close(aaa.premiumBps, 5);
  close(aaa.volumeToOiRatio, 5);
  const ccc = buildPerpSnapshots(sample())[2];
  assert.equal(ccc.premiumBps, null);
  close(ccc.change24hPct, -20);
});

test("buildPerpSnapshots handles zero previous price and zero open interest", () => {
  const ddd = buildPerpSnapshots(sample())[3];
  assert.equal(ddd.change24hPct, null);
  assert.equal(ddd.volumeToOiRatio, null);
  assert.equal(ddd.maxLeverage, 3);
});

test("rankFunding both sides orders by absolute funding", () => {
  const r = rankFunding(buildPerpSnapshots(sample()));
  assert.deepEqual(r.rows.map((x) => x.symbol), ["BBB", "AAA", "CCC", "DDD"]);
  assert.equal(r.marketsConsidered, 4);
  assert.equal(r.positiveCount, 2);
  assert.equal(r.negativeCount, 2);
});

test("rankFunding positive and negative sides", () => {
  const rows = buildPerpSnapshots(sample());
  assert.deepEqual(rankFunding(rows, { side: "positive" }).rows.map((x) => x.symbol), ["AAA", "CCC"]);
  assert.deepEqual(rankFunding(rows, { side: "negative" }).rows.map((x) => x.symbol), ["BBB", "DDD"]);
});

test("rankFunding applies volume, annualised threshold, and limit", () => {
  const rows = buildPerpSnapshots(sample());
  assert.deepEqual(rankFunding(rows, { minVolumeUsd: 1_000_000 }).rows.map((x) => x.symbol).sort(), ["AAA", "CCC"]);
  assert.deepEqual(rankFunding(rows, { minAbsAnnualisedPct: 100 }).rows.map((x) => x.symbol), ["BBB"]);
  assert.equal(rankFunding(rows, { limit: 1 }).rows.length, 1);
});

test("rankFunding median hourly funding", () => {
  const r = rankFunding(buildPerpSnapshots(sample()));
  // hourly pct values: 0.01, -0.02, 0.00125, -0.001 -> median (0.00125 + -0.001) / 2
  close(r.medianHourlyPct, (0.00125 - 0.001) / 2);
  assert.equal(rankFunding([]).medianHourlyPct, null);
});

test("screenPerps sorts by volume, open interest, and turnover", () => {
  const rows = buildPerpSnapshots(sample());
  assert.deepEqual(screenPerps(rows).map((x) => x.symbol), ["CCC", "AAA", "BBB", "DDD"]);
  assert.deepEqual(screenPerps(rows, { sort: "oi" }).map((x) => x.symbol), ["AAA", "BBB", "CCC", "DDD"]);
  assert.deepEqual(screenPerps(rows, { sort: "turnover" }).map((x) => x.symbol), ["CCC", "AAA", "BBB", "DDD"]);
});

test("screenPerps sorts by 24h change, funding, and premium", () => {
  const rows = buildPerpSnapshots(sample());
  assert.equal(screenPerps(rows, { sort: "change" })[0].symbol, "BBB");
  assert.equal(screenPerps(rows, { sort: "change" }).at(-1).symbol, "DDD");
  assert.equal(screenPerps(rows, { sort: "funding" })[0].symbol, "BBB");
  assert.equal(screenPerps(rows, { sort: "premium" }).at(-1).symbol, "CCC");
});

test("screenPerps filters by volume, open interest, change, and limit", () => {
  const rows = buildPerpSnapshots(sample());
  assert.deepEqual(screenPerps(rows, { minVolumeUsd: 1_000_000 }).map((x) => x.symbol), ["CCC", "AAA"]);
  assert.deepEqual(screenPerps(rows, { minOiUsd: 900_000 }).map((x) => x.symbol), ["AAA", "BBB"]);
  assert.deepEqual(screenPerps(rows, { minAbsChangePct: 15 }).map((x) => x.symbol).sort(), ["BBB", "CCC"]);
  assert.equal(screenPerps(rows, { limit: 2 }).length, 2);
});

test("library entry point re-exports analytics", async () => {
  const lib = await import("../dist/index.js");
  for (const name of ["computeOrderBookMetrics", "buildPerpSnapshots", "rankFunding", "screenPerps", "fetchFundingRanking", "fetchScreener", "fetchOrderBookMetrics", "fetchMarkets"]) {
    assert.equal(typeof lib[name], "function", name);
  }
  const sub = await import("hyperliquid-cli/analytics");
  assert.equal(typeof sub.rankFunding, "function");
});
