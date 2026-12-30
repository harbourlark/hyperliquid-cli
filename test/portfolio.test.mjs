import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildSpotPrices,
  fetchWalletPortfolio,
  walletPortfolioToCsv,
  compareWalletPortfolios,
  parseWalletPortfolio,
  formatWalletPortfolio,
  PortfolioInputError,
} from "../dist/index.js";

const USER = "0x1111111111111111111111111111111111111111";
const SUB = "0x2222222222222222222222222222222222222222";

function state(accountValue = "0", positions = []) {
  const margin = { accountValue, totalMarginUsed: "0", totalNtlPos: "0", totalRawUsd: accountValue };
  return {
    marginSummary: margin,
    crossMarginSummary: margin,
    crossMaintenanceMarginUsed: "0",
    withdrawable: accountValue,
    time: 1,
    assetPositions: positions.map((p) => ({
      type: "oneWay",
      position: {
        coin: "BTC", entryPx: "100", liquidationPx: "80", marginUsed: "10",
        maxLeverage: 10, leverage: { type: "cross", value: 2 },
        positionValue: "200", returnOnEquity: "0", unrealizedPnl: "5", szi: "2",
        cumFunding: { allTime: "0", sinceChange: "0", sinceOpen: "0" },
        ...p,
      },
    })),
  };
}

function spotData() {
  const token = (index, name) => ({ index, name });
  const pair = (index, name, base, quote) => ({ index, name, tokens: [base, quote] });
  const ctx = (coin, markPx, dayNtlVlm = "10") => ({ coin, markPx, midPx: null, dayNtlVlm });
  return [
    {
      tokens: [token(0, "USDC"), token(150, "HYPE"), token(2, "OTHER"), token(3, "CROSS"), token(4, "UNKNOWN")],
      universe: [
        pair(1, "@3", 3, 2),
        pair(2, "@2", 2, 0),
        pair(3, "@107", 150, 0),
      ],
    },
    [ctx("@3", "4"), ctx("@2", "0.5"), ctx("@107", "20")],
  ];
}

function fixture(mode = "disabled") {
  const calls = [];
  const balances = [
    { token: 0, coin: "USDC", total: "100", hold: "20", entryNtl: "0" },
    { token: 150, coin: "HYPE", total: "2", hold: "0", entryNtl: "0" },
    { token: 3, coin: "CROSS", total: "3", hold: "0", entryNtl: "0" },
  ];
  const main = state("300", [{}]);
  const hip = state("100", [{ coin: "other:X", szi: "-1", positionValue: "40", unrealizedPnl: "-2" }]);
  const client = {
    getPerpDexs: async () => [null, { name: "other" }],
    getAllPerpMetadata: async () => [{ collateralToken: 0 }, { collateralToken: 2 }],
    getSpotAssetContexts: async () => spotData(),
    getUserAbstraction: async () => mode,
    getSpotBalances: async () => ({ balances }),
    getPerpAccountSummary: async (p) => {
      calls.push(p);
      return p.dex === "other" ? hip : main;
    },
    getSubAccountsWithAllDexStates: async () => [{
      name: '=Sub,"one"',
      master: USER,
      subAccountUser: SUB,
      abstraction: "disabled",
      dexToClearinghouseState: [["", state("50", [{ szi: "-1", positionValue: "100", unrealizedPnl: "1" }])]],
      spotState: { balances: [] },
    }],
    getUserVaultDeposits: async ({ user }) => user === USER
      ? [{ vaultAddress: SUB, equity: "25", lockedUntilTimestamp: 0 }]
      : [],
    getStakingSummary: async ({ user }) => ({
      delegated: user === USER ? "1" : "0",
      undelegated: user === USER ? "2" : "0",
      totalPendingWithdrawal: user === USER ? "0.5" : "0",
      nPendingWithdrawals: 0,
    }),
    getFrontendOpenOrders: async () => [{
      coin: "BTC", oid: 1, side: "B", sz: "1", limitPx: "90",
      orderType: "Limit", reduceOnly: false, isTrigger: false,
    }],
  };
  return { client, calls };
}

test("portfolio values spot, HIP-3 collateral, vaults, staking and subaccounts", async () => {
  const { client, calls } = fixture();
  const p = await fetchWalletPortfolio(client, USER, {
    includeSubaccounts: true, includeOrders: true, network: "mainnet",
  });
  assert.equal(p.complete, true);
  assert.deepEqual(p.totals, { spot: 146, perps: 400, vaults: 25, staking: 70, totalUsdc: 641 });
  assert.equal(p.accounts[0].spot.find((b) => b.coin === "USDC").available, 80);
  assert.equal(p.accounts[0].positions.find((b) => b.coin === "other:X").valueUsdc, 20);
  assert.equal(p.accounts[0].positions.find((b) => b.coin === "BTC").liquidationDistancePct, 20);
  assert.equal(p.accounts[0].orders.length, 1);
  assert.equal(p.accounts.length, 2);
  assert.equal(calls.length, 2);
  const btc = p.exposure.find((e) => e.coin === "BTC");
  assert.equal(btc.netSize, 1);
  assert.equal(btc.netValueUsdc, 100);

  const csv = walletPortfolioToCsv(p);
  assert.match(csv, /"'=Sub,""one"""/);
  assert.ok(csv.split("\n").some((line) => line.includes(",position,")), csv);
  assert.match(formatWalletPortfolio(p), /Combined perpetual exposure/);
});

for (const mode of ["unifiedAccount", "portfolioMargin"]) {
  test("portfolio avoids double counting in " + mode, async () => {
    const { client, calls } = fixture(mode);
    client.getSpotBalances = async () => ({
      balances: [
        { token: 0, coin: "USDC", total: "-20", hold: "0", entryNtl: "0" },
        { token: 150, coin: "HYPE", total: "10", hold: "0", entryNtl: "0" },
      ],
    });
    const p = await fetchWalletPortfolio(client, USER, {
      loadAllDexStates: async () => [["", state("500", [{}])], ["other", state("10")]],
    });
    assert.equal(calls.length, 0);
    assert.equal(p.totals.spot, 180);
    assert.equal(p.totals.perps, 0);
    assert.equal(p.totals.totalUsdc, 275);
    assert.equal(p.accounts[0].positions.length, 1);
    assert.ok(p.accounts[0].perpetuals.every((p2) => !p2.includedInTotal));
  });
}

test("portfolio reports partial failures and unpriced assets", async () => {
  const { client } = fixture();
  client.getPerpAccountSummary = async (p) => {
    if (p.dex) throw new Error("DEX unavailable");
    return state("300");
  };
  client.getSpotBalances = async () => ({
    balances: [{ token: 4, coin: "UNKNOWN", total: "8", hold: "0", entryNtl: "0" }],
  });
  const p = await fetchWalletPortfolio(client, USER);
  assert.equal(p.complete, false);
  assert.equal(p.accounts[0].spot[0].valueUsdc, null);
  assert.match(p.warnings.join(" "), /DEX unavailable/);
  assert.match(p.warnings.join(" "), /UNKNOWN/);

  const unknownMode = fixture();
  unknownMode.client.getUserAbstraction = async () => { throw new Error("mode unavailable"); };
  const q = await fetchWalletPortfolio(unknownMode.client, USER);
  assert.equal(q.totals.perps, 0);
  assert.equal(q.complete, false);
});

test("portfolio restricts DEX selection and falls back from WebSocket to REST", async () => {
  const { client, calls } = fixture();
  const p = await fetchWalletPortfolio(client, USER, {
    dexes: ["OTHER"],
    loadAllDexStates: async () => { throw new Error("offline"); },
  });
  assert.deepEqual(p.selectedDexes, ["other"]);
  assert.equal(calls.length, 2);

  const onlyMain = fixture();
  await fetchWalletPortfolio(onlyMain.client, USER, { dexes: [] });
  assert.equal(onlyMain.calls.length, 1);
  await assert.rejects(fetchWalletPortfolio(client, USER, { dexes: ["missing"] }), PortfolioInputError);
  await assert.rejects(fetchWalletPortfolio(client, "invalid"), PortfolioInputError);
  assert.equal(buildSpotPrices(spotData()).get(3).priceUsdc, 2);
});

test("portfolio comparisons detect changes and reject incompatible snapshots", async () => {
  const { client } = fixture();
  const before = await fetchWalletPortfolio(client, USER, { network: "mainnet" });
  const after = parseWalletPortfolio(JSON.stringify(before));
  after.accounts[0].spot.find((b) => b.coin === "USDC").total += 10;
  after.accounts[0].spot.find((b) => b.coin === "USDC").valueUsdc += 10;
  after.accounts[0].positions = after.accounts[0].positions.filter((p) => p.coin !== "BTC");
  after.totals.spot += 10;
  after.totals.totalUsdc += 10;
  const c = compareWalletPortfolios(before, after);
  assert.equal(c.totalChangeUsdc, 10);
  assert.equal(c.changes.find((x) => x.asset === "USDC" && x.type === "spot").valueChangeUsdc, 10);
  assert.equal(c.changes.find((x) => x.asset === "BTC").currentAmount, 0);

  after.complete = false;
  assert.equal(compareWalletPortfolios(before, after).complete, false);
  assert.throws(() => compareWalletPortfolios(before, { ...after, network: "testnet" }), /different or unspecified network/);
  assert.throws(() => compareWalletPortfolios(before, { ...after, includeSubaccounts: true }), /different subaccount/);
  assert.throws(() => compareWalletPortfolios(before, { ...after, address: SUB }), /different wallet/);
  assert.throws(() => parseWalletPortfolio("{}"), PortfolioInputError);
  assert.throws(() => parseWalletPortfolio("not json"), PortfolioInputError);
});

test("portfolio CLI validates input and preserves existing output files", () => {
  const dir = mkdtempSync(join(tmpdir(), "hyperliquid-portfolio-"));
  const run = (args) => spawnSync(process.execPath, ["dist/cli.js", "portfolio", ...args], {
    encoding: "utf8",
    timeout: 15000,
    env: { PATH: process.env.PATH },
  });
  try {
    const existing = join(dir, "existing.json");
    writeFileSync(existing, "keep");
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{}");
    const cases = [
      [[], /Provide a Hyperliquid address|Provide --address/],
      [["--address", "bad"], /40 hexadecimal/],
      [["--address", USER, "--json", "--csv"], /either --json or --csv/],
      [["--address", USER, "--live"], /read-only/],
      [["--address", USER, "--dexes", "xyz,"], /--dexes/],
      [["--address", USER, "--output", existing], /already exists/],
      [["--address", USER, "--compare", bad], /not a portfolio JSON snapshot/],
      [["--address", USER, "--unknown"], /Unknown flag/],
    ];
    for (const [args, pattern] of cases) {
      const r = run(args);
      assert.equal(r.status, 2, r.stderr);
      assert.equal(r.stdout, "");
      assert.match(r.stderr, pattern);
    }
    assert.equal(readFileSync(existing, "utf8"), "keep");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
