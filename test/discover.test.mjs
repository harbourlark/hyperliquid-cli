import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fetchMarketDiscovery, discoveryToCsv, DiscoverInputError } from "../dist/index.js";

function context(mark, previous, volume, oi = "10", funding = "0.00001") {
  return { markPx: String(mark), prevDayPx: String(previous), dayNtlVlm: String(volume), openInterest: oi, funding };
}

function client(overrides = {}) {
  return {
    async getPerpDexs() { return [null, { name: "io" }, { name: "xyz" }]; },
    async getPerpCategories() { return [["io:AAPL", "stock"], ["io:GOLD", "commodities"], ["io:OLD", "stocks"]]; },
    async getConcisePerpAnnotations() { return [["io:AAPL", { category: "stocks", displayName: "AAPL", keywords: ["apple"] }]]; },
    async getPerpAssetContexts({ dex } = {}) {
      if (dex === "io") return [
        { universe: [{ name: "io:AAPL" }, { name: "io:GOLD" }, { name: "io:OLD", isDelisted: true }] },
        [context(200, 100, 5000), context(90, 100, 3000, "10", "-0.00003"), context(1, 1, 1)],
      ];
      if (dex === "xyz") return [{ universe: [{ name: "xyz:TSLA" }] }, [context(300, 300, 1000)]];
      return [{ universe: [{ name: "BTC" }] }, [context(50000, 51000, 100000)]];
    },
    ...overrides,
  };
}

test("discover classifies and summarises active markets across DEXs", async () => {
  const report = await fetchMarketDiscovery(client(), { limit: 2 });
  assert.equal(report.totalMatched, 4);
  assert.deepEqual(report.markets.map((m) => m.symbol), ["BTC", "io:AAPL"]);
  assert.equal(report.markets[0].categorySource, "default");
  assert.equal(report.markets[1].category, "stocks");
  assert.equal(report.markets[1].openInterestUsd, 2000);
  assert.deepEqual(report.categories.map((c) => c.category), ["crypto", "stocks", "commodities", "uncategorised"]);
  assert.equal(report.categories.find((c) => c.category === "stocks").advancing, 1);
});

test("discover filters by category keywords, DEX and volume", async () => {
  const apple = await fetchMarketDiscovery(client(), { search: "apple stocks" });
  assert.deepEqual(apple.markets.map((m) => m.symbol), ["io:AAPL"]);
  const selected = await fetchMarketDiscovery(client(), { dexes: ["io"], sort: "funding" });
  assert.deepEqual(selected.markets.map((m) => m.symbol), ["io:GOLD", "io:AAPL"]);
  const volume = await fetchMarketDiscovery(client(), { category: "commodities,stocks", minVolume: 4000 });
  assert.deepEqual(volume.markets.map((m) => m.symbol), ["io:AAPL"]);
  const csv = discoveryToCsv(apple.markets);
  assert.ok(csv.startsWith("symbol,dex,category,"));
  assert.ok(csv.includes("io:AAPL"));
});

test("discover reports partial failures and rejects invalid options", async () => {
  const base = client();
  const partial = await fetchMarketDiscovery(client({
    async getPerpAssetContexts(params = {}) {
      if (params.dex === "xyz") throw new Error("unavailable");
      return base.getPerpAssetContexts(params);
    },
  }));
  assert.deepEqual(partial.warnings, ["xyz: unavailable"]);
  assert.equal(partial.totalMatched, 3);
  await assert.rejects(fetchMarketDiscovery(client(), { dexes: ["missing"] }), DiscoverInputError);
  await assert.rejects(fetchMarketDiscovery(client(), { category: "stocks," }), DiscoverInputError);
  await assert.rejects(fetchMarketDiscovery(client(), { limit: 0 }), DiscoverInputError);
  await assert.rejects(fetchMarketDiscovery(client({
    async getPerpAssetContexts() { throw new Error("offline"); },
  })), /Could not read any Hyperliquid perpetual markets/);
});

test("discover CLI rejects invalid arguments before reading markets", () => {
  for (const args of [
    ["discover", "--json", "--csv"],
    ["discover", "--live"],
    ["discover", "--sort", "unknown"],
    ["discover", "--limit", "0"],
    ["discover", "--unknown"],
    ["discover", "extra"],
  ]) {
    const result = spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8", timeout: 5000 });
    assert.notEqual(result.status, 0, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});
