import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  fetchAccountPerformance, fetchFundingPayments, accountHistoryToCsv,
  parseFundingPaymentsRange, AccountHistoryInputError,
} from "../dist/index.js";

const A = "0x" + "1".repeat(40);
const B = "0x" + "2".repeat(40);
const C = "0x" + "3".repeat(40);

function payment(time, coin, usdc) {
  return { time, hash: "0x0", delta: { type: "funding", coin, usdc, szi: "1", fundingRate: "0.00001", nSamples: null } };
}

test("account performance separates value changes from PnL and includes unique subaccounts", async () => {
  const client = {
    async getSubAccounts({ user }) { return user === A ? [{ subAccountUser: B }] : []; },
    async getPortfolio({ user }) {
      if (user === C) throw new Error("unavailable");
      return [
        ["day", {
          accountValueHistory: [[1000, "100"], [2000, "120"], [3000, "60"], [4000, "110"]],
          pnlHistory: [[1000, "0"], [2000, "20"], [3000, "10"], [4000, "15"]],
          vlm: "500",
        }],
        ["perpDay", { accountValueHistory: [], pnlHistory: [], vlm: "0" }],
      ];
    },
  };
  const r = await fetchAccountPerformance(client, {
    addresses: [A, B, C], includeSubaccounts: true, periods: ["day"], scopes: ["combined", "perpetuals"],
  });
  assert.deepEqual(r.accounts, [A, B, C]);
  assert.equal(r.summaries.length, 4);
  const s = r.summaries[0];
  assert.equal(s.valueChange, 10);
  assert.equal(s.pnl, 15);
  assert.equal(s.maxPnlDrawdown, 10);
  assert.equal(s.drawdownPeakTime, new Date(2000).toISOString());
  assert.equal(s.drawdownTroughTime, new Date(3000).toISOString());
  assert.equal(r.summaries[1].startValue, null);
  assert.equal(r.totals.length, 1);
  assert.equal(r.totals[0].accounts, 2);
  assert.equal(r.totals[0].pnl, 30);
  assert.equal(r.complete, false);
  assert.match(r.warnings[0], /unavailable/);

  const empty = await fetchAccountPerformance(client, { addresses: [A], periods: ["day"], scopes: ["perpetuals"] });
  assert.equal(empty.complete, true);
  assert.equal(accountHistoryToCsv(empty.series, ["account", "time"]), "account,time\n");
  const missing = await fetchAccountPerformance(client, { addresses: [A], periods: ["week"] });
  assert.equal(missing.complete, false);
});

test("funding payments paginate overlapping timestamps and calculate exact filtered totals", async () => {
  const all = Array.from({ length: 600 }, (_, i) =>
    payment(1000 + Math.floor(i / 2), i % 2 === 0 ? "BTC" : "kPEPE", i % 2 === 0 ? "0.1" : "-0.2"));
  const requests = [];
  const client = {
    async getSubAccounts() { return [{ subAccountUser: B }]; },
    async getUserFundingHistory(req) {
      requests.push(req);
      if (req.user === B) return [payment(1100, "xyz:TSLA", "-1.5")];
      return all.filter((p) => p.time >= req.startTime && p.time <= req.endTime).slice(0, 500);
    },
  };
  const r = await fetchFundingPayments(client, { addresses: [A], includeSubaccounts: true, startTime: 1000, endTime: 2000 });
  assert.equal(r.complete, true);
  assert.equal(r.count, 601);
  assert.deepEqual(r.total, { group: "total", count: 601, received: "30", paid: "61.5", net: "-31.5" });
  assert.equal(requests.length, 3);
  assert.equal(requests[1].startTime, all[499].time);

  const filtered = await fetchFundingPayments(client, {
    addresses: [A, B], startTime: 1400, endTime: 2000, symbols: ["kpepe"], direction: "paid", group: "account", maxPages: 1,
  });
  assert.equal(filtered.count, 0);

  const selected = await fetchFundingPayments(client, {
    addresses: [A], startTime: 1250, endTime: 1299, symbols: ["kpepe"], direction: "paid", group: "day",
  });
  assert.equal(selected.count, 50);
  assert.equal(selected.summary[0].group, "1970-01-01");
  assert.equal(selected.total.net, "-10");

  const limited = await fetchFundingPayments(client, { addresses: [A], startTime: 1000, endTime: 2000, maxPages: 1 });
  assert.equal(limited.complete, false);
  assert.equal(limited.count, 500);
  assert.match(limited.warnings[0], /page limit/);
});

test("funding payments retain earlier pages after a failure and detect stalled pagination", async () => {
  const first = Array.from({ length: 500 }, (_, i) => payment(1000 + i, "BTC", "1"));
  let calls = 0;
  const client = {
    async getSubAccounts() { return null; },
    async getUserFundingHistory() {
      if (calls++ === 0) return first;
      throw new Error("offline");
    },
  };
  const r = await fetchFundingPayments(client, { addresses: [A], startTime: 1000, endTime: 2000 });
  assert.equal(r.count, 500);
  assert.equal(r.complete, false);
  assert.match(r.warnings[0], /offline/);

  const stalled = await fetchFundingPayments({
    ...client,
    async getUserFundingHistory() { return Array.from({ length: 500 }, (_, i) => payment(1000, "COIN" + i, "1")); },
  }, { addresses: [A], startTime: 1000, endTime: 2000 });
  assert.equal(stalled.complete, false);
  assert.match(stalled.warnings[0], /did not advance/);
});

test("account history validates dates and CLI arguments", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  assert.deepEqual(parseFundingPaymentsRange(undefined, undefined, undefined, now), { startTime: now - 168 * 3600000, endTime: now });
  assert.deepEqual(parseFundingPaymentsRange(undefined, "2027-01-01", undefined, now), { startTime: now - 86400000, endTime: now });
  assert.throws(() => parseFundingPaymentsRange(1, "2027-01-01", undefined, now), AccountHistoryInputError);
  const env = { ...process.env };
  delete env.HYPERLIQUID_ACCOUNT_ADDRESS;
  for (const args of [
    ["account-performance"],
    ["account-performance", "--address", "bad"],
    ["account-performance", "--address", A, "--live"],
    ["account-performance", "--address", A, "--period", "year"],
    ["account-performance", "--address", A, "--scope", "other"],
    ["funding-payments", "--address", A, "--json", "--csv"],
    ["funding-payments", "--address", A, "--direction", "other"],
    ["funding-payments", "--address", A, "--group", "other"],
    ["funding-payments", "--address", A, "--hours", "0"],
    ["funding-payments", "--address", A, "--summary", "--limit", "2"],
  ]) {
    const result = spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8", timeout: 5000, env });
    assert.equal(result.status, 2, args.join(" ") + ": " + result.stderr);
    assert.equal(result.stdout, "", args.join(" "));
  }
});
