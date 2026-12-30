import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  buildMarginTiers,
  calculateMaintenanceMargin,
  fetchAccountMargin,
  fetchMarginReport,
  marginToCsv,
  marginReportRows,
} from "../dist/index.js";

function client() {
  return {
    async resolveAsset(symbol) {
      if (symbol === "HYPE/USDC") return { kind: "spot", canonicalName: symbol };
      return { kind: symbol.includes(":") ? "hip3" : "perp", canonicalName: symbol };
    },
    async getPerpAssetContexts() {
      return [
        {
          collateralToken: 0,
          universe: [{ name: "BTC", maxLeverage: 40, marginTableId: 56 }],
          marginTables: [[56, {
            description: "",
            marginTiers: [
              { lowerBound: "0", maxLeverage: 40 },
              { lowerBound: "150000000", maxLeverage: 20 },
            ],
          }]],
        },
        [{ markPx: "50000" }],
      ];
    },
    async getMarginTable() { throw new Error("Unexpected margin table request"); },
    async getSpotMetadata() { return { tokens: [{ index: 0, name: "USDC" }], universe: [] }; },
    async getPerpDexs() { return [null]; },
    async getPerpAccountSummary() {
      return {
        marginSummary: { accountValue: "1000", totalNtlPos: "2000", totalMarginUsed: "400" },
        crossMarginSummary: { accountValue: "1000" },
        crossMaintenanceMarginUsed: "25",
        withdrawable: "600",
        assetPositions: [{
          position: {
            coin: "BTC", szi: "-0.04", positionValue: "2000", marginUsed: "400",
            leverage: { type: "cross", value: 5 }, liquidationPx: "70000",
          },
        }],
      };
    },
  };
}

test("margin tiers keep maintenance margin continuous", () => {
  const tiers = buildMarginTiers([
    { lowerBound: "1000", maxLeverage: 10 },
    { lowerBound: "0", maxLeverage: 20 },
  ]);
  assert.equal(calculateMaintenanceMargin(tiers, 1000), 25);
  assert.equal(calculateMaintenanceMargin(tiers, 2000), 75);
});

test("margin report calculates estimates and rejects excess leverage", async () => {
  const report = await fetchMarginReport(client(), "BTC", { size: 2, leverage: 5 });
  assert.equal(report.notional, 100000);
  assert.equal(report.estimates[0].initialMargin, 20000);
  assert.equal(report.estimates[0].maintenanceMargin, 1250);
  assert.match(marginToCsv(marginReportRows(report)), /BTC,main,USDC/);
  await assert.rejects(fetchMarginReport(client(), "BTC", { notional: 160000000, leverage: 30 }), /Maximum leverage/);
  await assert.rejects(fetchMarginReport(client(), "BTC", { size: 1, notional: 1 }), /either/);
  await assert.rejects(fetchMarginReport(client(), "HYPE/USDC"), /not a perpetual/);
});

test("account margin includes position maintenance and liquidation distance", async () => {
  const [report] = await fetchAccountMargin(client(), "0x1111111111111111111111111111111111111111");
  assert.equal(report.crossMaintenanceRatioPercent, 2.5);
  assert.equal(report.positions[0].side, "short");
  assert.equal(report.positions[0].maintenanceMargin, 25);
  assert.equal(report.positions[0].liquidationDistancePercent, 40);
});

test("margin CLI rejects invalid usage", () => {
  for (const args of [
    ["margin"],
    ["margin", "BTC", "--notional", "abc"],
    ["margin", "BTC", "--live"],
    ["margin", "BTC", "--json", "--csv"],
  ]) {
    const result = spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8" });
    assert.equal(result.status, 2, result.stderr);
  }
});
