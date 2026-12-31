
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fetchTwapHistory, fetchTwapFills, twapToCsv, TwapInputError } from "../dist/index.js";

const user = "0x1111111111111111111111111111111111111111";
const T = Date.parse("2026-12-30T00:00:00Z");

function entry(id, overrides = {}, status = { status: "activated" }, time = T) {
  return {
    twapId: id,
    time,
    status,
    state: {
      coin: "BTC", executedNtl: "0", executedSz: "0", minutes: 30,
      randomize: false, reduceOnly: false, side: "B", sz: "4",
      timestamp: T, user, ...overrides,
    },
  };
}
function fill(twapId, tid, time, sz = "1", px = "100", coin = "BTC", side = "B") {
  return { twapId, fill: { coin, tid, oid: 10 + tid, time, sz, px, side, hash: "0xabc" } };
}

function makeClient(history, fills) {
  const requests = [];
  return {
    requests,
    async resolveAsset(symbol) { return { canonicalName: symbol === "HYPE/USDC" ? "@107" : symbol }; },
    async getTwapHistory({ user: requested }) {
      assert.equal(requested, user);
      return history;
    },
    async getUserTwapSliceFillsByTime(request) {
      requests.push(request);
      return fills
        .filter((f) => f.fill.time >= request.startTime && f.fill.time <= request.endTime)
        .slice(0, 2000);
    },
  };
}

const history = [
  entry(1),
  entry(2, { side: "A", executedSz: "2", executedNtl: "220", sz: "2" }, { status: "finished" }, T + 3000),
  entry(2, { side: "A", sz: "2" }, { status: "activated" }, T + 1000),
  entry(3, { coin: "@107", timestamp: T + 2000 }, { status: "error", description: "Insufficient balance" }, T + 4000),
  entry(4, { coin: "xyz:AAPL", timestamp: T + 1000 }, { status: "waitingForTrigger" }, T + 1000),
];
const fills = [
  fill(1, 1, T + 1000),
  fill(1, 2, T + 2000, "1", "120"),
  fill(2, 3, T + 2500, "2", "110", "BTC", "A"),
];

test("TWAP history keeps latest states and refreshes active execution from fills", async () => {
  const report = await fetchTwapHistory(makeClient(history, fills), user, {}, T + 10000);
  assert.equal(report.matchedOrders, 4);
  const first = report.orders.find((o) => o.twapId === 1);
  assert.equal(first.executedSize, 2);
  assert.equal(first.remainingSize, 2);
  assert.equal(first.completedPercent, 50);
  assert.equal(first.averagePrice, 110);
  assert.equal(report.orders.find((o) => o.twapId === 2).status, "finished");
  assert.equal(report.orders.find((o) => o.twapId === 3).detail, "Insufficient balance");
  assert.deepEqual(report.warnings, []);
  const buy = report.bySymbol.find((g) => g.symbol === "BTC" && g.side === "buy");
  assert.equal(buy.value, 220);
});

test("TWAP history filters symbols, statuses, IDs and time", async () => {
  const c = makeClient(history, fills);
  const active = await fetchTwapHistory(c, user, { statuses: ["active"], oldestFirst: true, limit: 1 }, T + 10000);
  assert.equal(active.matchedOrders, 2);
  assert.equal(active.orders[0].twapId, 1);
  const spot = await fetchTwapHistory(c, user, { symbols: ["HYPE/USDC"] }, T + 10000);
  assert.deepEqual(spot.orders.map((o) => o.twapId), [3]);
  const ranged = await fetchTwapHistory(c, user, {
    start: new Date(T + 500).toISOString(), end: new Date(T + 1500).toISOString(),
  }, T + 10000);
  assert.deepEqual(ranged.orders.map((o) => o.twapId), [4]);
  const selected = await fetchTwapHistory(c, user, { twapId: 2, side: "sell" }, T + 10000);
  assert.deepEqual(selected.orders.map((o) => o.twapId), [2]);
  assert.match(twapToCsv(selected.orders), /^twapId,symbol,/);
  assert.equal(twapToCsv([]), "");
});

test("TWAP history reports a warning when active progress cannot be refreshed", async () => {
  const c = makeClient([entry(1)], []);
  c.getUserTwapSliceFillsByTime = async () => { throw new Error("unavailable"); };
  const report = await fetchTwapHistory(c, user, {}, T + 10000);
  assert.equal(report.orders.length, 1);
  assert.match(report.warnings[0], /unavailable/);
});

test("TWAP fills paginate without losing or duplicating fills", async () => {
  const many = Array.from({ length: 2001 }, (_, i) =>
    fill(1, i + 1, T + Math.floor(i / 2), "0.5", "100"));
  const c = makeClient([], many);
  const report = await fetchTwapFills(c, user, { limit: 10, oldestFirst: true }, T + 10000);
  assert.equal(c.requests.length, 2);
  assert.equal(report.matchedFills, 2001);
  assert.equal(report.fills.length, 10);
  assert.equal(report.fills[0].tradeId, 1);
  assert.equal(report.bySymbol[0].size, 1000.5);
  assert.equal(Date.parse(report.end) - Date.parse(report.start), 168 * 3600_000);

  const firstWindow = makeClient([], fills);
  const filtered = await fetchTwapFills(firstWindow, user, { twapId: 2, hours: 1 }, T + 10000);
  assert.deepEqual(filtered.fills.map((f) => f.tradeId), [3]);
  assert.equal(filtered.bySymbol[0].averagePrice, 110);
});

test("TWAP fills stop if pagination cannot advance", async () => {
  const same = Array.from({ length: 2000 }, (_, i) => fill(1, i + 1, T));
  const c = makeClient([], []);
  c.getUserTwapSliceFillsByTime = async () => same;
  await assert.rejects(fetchTwapFills(c, user, { start: new Date(T).toISOString() }, T + 10000), /same timestamp/);
});

test("TWAP reads reject invalid input before requesting data", async () => {
  const c = makeClient([], []);
  for (const options of [
    { limit: 0 }, { side: "both" }, { twapId: -1 }, { statuses: ["unknown"] },
    { hours: 1, start: "2026-12-30" }, { symbols: [""] },
  ]) {
    await assert.rejects(fetchTwapHistory(c, user, options), TwapInputError);
  }
  await assert.rejects(fetchTwapFills(c, "invalid"), TwapInputError);
  assert.equal(c.requests.length, 0);
});

test("TWAP CLI rejects invalid and live requests", () => {
  const env = { ...process.env };
  delete env.HYPERLIQUID_ACCOUNT_ADDRESS;
  for (const args of [
    ["twap-history"],
    ["twap-history", "--address", user, "--live"],
    ["twap-fills", "--address", user, "--json", "--csv"],
    ["twap-fills", "--address", user, "--twap-id", "abc"],
    ["twap-fills", "--address", user, "--status", "active"],
    ["twap-history", "--address", user, "--status", "unknown"],
    ["twap-history", "extra", "--address", user],
  ]) {
    const result = spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8", env });
    assert.equal(result.status, 2, args.join(" ") + ": " + result.stderr);
  }
});

test("TWAP history converts status times from seconds and preserves milliseconds", async () => {
  const history = [
    entry(1, {}, { status: "finished" }, (T + 5000) / 1000),
    entry(1, {}, { status: "activated" }, T / 1000),
    entry(2, {}, { status: "stopped" }, T + 3000),
  ];
  const report = await fetchTwapHistory(makeClient(history, []), user, {}, T + 10000);
  assert.equal(report.orders.find((o) => o.twapId === 1).updatedAt, "2026-12-30T00:00:05.000Z");
  assert.equal(report.orders.find((o) => o.twapId === 1).status, "finished");
  assert.equal(report.orders.find((o) => o.twapId === 2).updatedAt, "2026-12-30T00:00:03.000Z");
});
