import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  fetchCandles,
  fetchFundingHistory,
  historyToCsv,
  parseCandleInterval,
  parseHistoryTime,
  resolveHistoryRange,
} from "../dist/index.js";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-29T12:00:00Z");

function resolver(sym) {
  if (sym.includes("/")) return { assetId: 10107, canonicalName: "@107", kind: "spot" };
  return { assetId: 0, canonicalName: sym.toUpperCase(), kind: "perp" };
}

function candle(t) {
  return { t, T: t + 60_000 - 1, s: "BTC", i: "1m", o: "1", h: "2", l: "0.5", c: "1.5", v: "10", n: 3 };
}

test("historical ranges accept UTC dates and explicit offsets", () => {
  assert.equal(parseHistoryTime("2026-12-01", "--start"), Date.parse("2026-12-01T00:00:00Z"));
  assert.equal(parseHistoryTime("2026-12-01T01:00:00+01:00", "--start"), Date.parse("2026-12-01T00:00:00Z"));
  assert.deepEqual(resolveHistoryRange("candles", {}, NOW), { startTime: NOW - 24 * HOUR, endTime: NOW });
  assert.deepEqual(resolveHistoryRange("funding-history", { start: "2026-12-01", end: "2026-12-02" }, NOW), {
    startTime: Date.parse("2026-12-01T00:00:00Z"),
    endTime: Date.parse("2026-12-02T00:00:00Z"),
  });
  assert.equal(resolveHistoryRange("candles", { start: "2026-12-29", end: "2027-01-01" }, NOW).endTime, NOW);
});

test("historical ranges and intervals reject invalid input", () => {
  for (const bad of ["2026-02-30", "2026-12-01T00:00:00", "2026-12-01T24:00:00Z", "yesterday", ""]) {
    assert.throws(() => parseHistoryTime(bad, "--start"), /--start/);
  }
  assert.throws(() => resolveHistoryRange("candles", { hours: 2, start: "2026-12-01" }, NOW), /not both/);
  assert.throws(() => resolveHistoryRange("candles", { start: "2026-12-02", end: "2026-12-01" }, NOW), /before/);
  assert.throws(() => resolveHistoryRange("funding-history", { start: "2025-01-01", end: "2026-12-01" }, NOW), /365 days/);
  assert.equal(parseCandleInterval("1M"), "1M");
  assert.equal(parseCandleInterval("1m"), "1m");
  assert.throws(() => parseCandleInterval("7m"), /--interval/);
  assert.throws(() => parseCandleInterval("toString"), /--interval/);
});

test("funding history follows every page and exports CSV", async () => {
  const startTime = NOW - 1200 * HOUR;
  const all = Array.from({ length: 1200 }, (_, i) => ({
    coin: "BTC",
    fundingRate: "0.00001",
    premium: "-0.0001",
    time: startTime + i * HOUR,
  }));
  let calls = 0;
  const client = {
    resolveAsset: async (s) => resolver(s),
    getFundingHistory: async (p) => {
      calls++;
      return all.filter((f) => f.time >= p.startTime && f.time <= p.endTime).slice(0, 500);
    },
  };
  const data = await fetchFundingHistory(client, "btc", { startTime, endTime: NOW });
  assert.equal(calls, 3);
  assert.equal(data.count, 1200);
  assert.equal(data.history.at(-1).time, all.at(-1).time);
  assert.ok(Math.abs(data.summary.cumulativeFundingRate - 0.012) < 1e-10);
  const csv = historyToCsv(data).trimEnd().split("\n");
  assert.equal(csv.length, 1201);
  assert.equal(csv[0], "time,time_ms,symbol,funding_rate,premium");
  assert.equal(csv[1], new Date(startTime).toISOString() + "," + startTime + ",BTC,0.00001,-0.0001");

  await assert.rejects(fetchFundingHistory(client, "HYPE/USDC", { startTime, endTime: NOW }), /is a spot pair/);
});

test("candles page backwards, deduplicate and report limited history", async () => {
  const startTime = NOW - 6000 * 60_000;
  const all = Array.from({ length: 5004 }, (_, i) => candle(NOW - (5004 - i) * 60_000));
  const client = {
    resolveAsset: async (s) => resolver(s),
    getCandles: async (p) => all.filter((c) => c.t >= p.startTime && c.t <= p.endTime).slice(-5000),
  };
  const data = await fetchCandles(client, "BTC", { startTime, endTime: NOW, interval: "1m" });
  assert.equal(data.count, 5004);
  assert.equal(data.candles[0].t, all[0].t);
  assert.equal(data.candles.at(-1).t, all.at(-1).t);
  assert.equal(data.warnings.length, 1);
  assert.match(data.warnings[0], /5000 candles/);
  assert.equal(historyToCsv(data).split("\n")[0], "open_time,close_time,open_time_ms,symbol,interval,open,high,low,close,volume,trades");

  const spot = await fetchCandles(
    { resolveAsset: async (s) => resolver(s), getCandles: async () => [] },
    "HYPE/USDC",
    { startTime, endTime: NOW },
  );
  assert.equal(spot.symbol, "@107");
  assert.equal(spot.count, 0);
  assert.equal(historyToCsv(spot).trim().split("\n").length, 1);
});

test("pagination fails instead of returning partial data when a full page does not advance", async () => {
  const client = {
    resolveAsset: async (s) => resolver(s),
    getFundingHistory: async () => Array.from({ length: 500 }, () => ({ coin: "BTC", fundingRate: "0", premium: "0", time: NOW - 10 * HOUR })),
  };
  await assert.rejects(
    fetchFundingHistory(client, "BTC", { startTime: NOW - 5 * HOUR, endTime: NOW }),
    /did not move forwards/,
  );
});

const failures = [
  [["candles"], /Usage: hyperliquid-cli candles/],
  [["candles", "BTC", "--interval", "7x"], /--interval/],
  [["candles", "BTC", "--hours"], /requires a value/],
  [["candles", "BTC", "--hours", "0"], /--hours/],
  [["candles", "BTC", "--json", "--csv"], /either --json or --csv/],
  [["candles", "BTC", "--start", "2026-02-30"], /--start/],
  [["funding-history", "BTC", "--interval", "1h"], /Unknown flag --interval/],
  [["screener", "--csv"], /--csv is only supported/],
];

for (const [args, pattern] of failures) {
  test("history usage error exits 2: " + args.join(" "), () => {
    const r = spawnSync(process.execPath, ["dist/cli.js", ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH },
    });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, pattern);
    assert.equal(r.stdout, "");
  });
}
