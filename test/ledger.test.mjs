import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchLedger, ledgerToCsv, summariseLedger, parseLedgerRange } from "../dist/index.js";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entry = (time, delta, hash = "0x" + time) => ({ time, hash, delta });
const transfer = entry(2000, { type: "internalTransfer", user: A, destination: B, usdc: "0.2", fee: "0" });

function mock() {
  return {
    async getSubAccounts({ user }) {
      return user === A ? [{ subAccountUser: B }] : null;
    },
    async getUserNonFundingLedgerUpdates({ user }) {
      if (user === A) return [
        entry(1000, { type: "deposit", usdc: "0.1" }),
        transfer,
        entry(3000, { type: "accountClassTransfer", toPerp: true, usdc: "1" }),
      ];
      return [transfer];
    },
  };
}

test("ledger includes subaccounts and computes exact per-token totals", async () => {
  const report = await fetchLedger(mock(), { addresses: [A], includeSubaccounts: true, startTime: 0, endTime: 4000 });
  assert.equal(report.complete, true);
  assert.deepEqual(report.accounts, [A, B]);
  assert.equal(report.count, 4);
  assert.equal(report.summary[0].incoming, "0.3");
  assert.equal(report.summary[0].outgoing, "0.2");
  assert.equal(report.summary[0].net, "0.1");
  assert.equal(report.summary[0].internal, "1");
});

test("consolidated ledger keeps one internal record per transfer between selected accounts", async () => {
  const report = await fetchLedger(mock(), {
    addresses: [A], includeSubaccounts: true, consolidate: true, startTime: 0, endTime: 4000,
  });
  assert.equal(report.count, 3);
  assert.equal(report.summary[0].internal, "1.2");
  assert.equal(report.summary[0].net, "0.1");
  assert.equal(summariseLedger(report.entries, "type").length, 3);
});

test("ledger filters entries and exports CSV", async () => {
  const report = await fetchLedger(mock(), {
    addresses: [A], startTime: 0, endTime: 4000,
    types: ["internalTransfer"], tokens: ["usdc"], directions: ["out"], counterparty: B, minAmount: "0.2",
  });
  assert.equal(report.count, 1);
  assert.match(ledgerToCsv(report), /internalTransfer,out,USDC,0.2/);
  const empty = await fetchLedger(mock(), { addresses: [A], startTime: 0, endTime: 4000, tokens: ["HYPE"] });
  assert.equal(ledgerToCsv(empty).trim().split("\n").length, 1);
});

test("ledger paginates overlapping timestamps without duplicating entries", async () => {
  const all = Array.from({ length: 700 }, (_, i) => entry(1000 + Math.floor(i / 2), { type: "deposit", usdc: String(i + 1) }, "0x" + i));
  let calls = 0;
  const client = {
    async getSubAccounts() { return null; },
    async getUserNonFundingLedgerUpdates({ startTime, endTime }) {
      calls++;
      return all.filter((e) => e.time >= startTime && e.time <= endTime).slice(0, 500);
    },
  };
  const report = await fetchLedger(client, { addresses: [A], startTime: 0, endTime: 5000 });
  assert.equal(calls, 2);
  assert.equal(report.count, 700);
  const partial = await fetchLedger(client, { addresses: [A], startTime: 0, endTime: 5000, maxPages: 1 });
  assert.equal(partial.complete, false);
  assert.equal(partial.count, 500);
});

test("ledger rejects invalid input and parses UTC ranges", async () => {
  await assert.rejects(fetchLedger(mock(), { addresses: ["bad"] }), /Invalid Hyperliquid address/);
  await assert.rejects(fetchLedger(mock(), { addresses: [A], directions: ["up"] }), /--direction/);
  await assert.rejects(fetchLedger(mock(), { addresses: [A], minAmount: "-1" }), /--min-amount/);
  assert.deepEqual(parseLedgerRange(undefined, "2026-12-01", "2026-12-02"), {
    startTime: Date.parse("2026-12-01T00:00:00Z"),
    endTime: Date.parse("2026-12-02T00:00:00Z"),
  });
  for (const args of [
    ["ledger", "--address", "bad"],
    ["ledger", "--address", A, "--group", "bad"],
    ["ledger", "--address", A, "--live"],
    ["ledger", "--address", A, "--json", "--csv"],
    ["ledger", "--address", A, "--hours", "1", "--start", "2026-12-01"],
  ]) {
    const result = spawnSync(process.execPath, [path.join(root, "dist", "cli.js"), ...args], {
      encoding: "utf8", timeout: 15000,
      env: { ...process.env, HYPERLIQUID_PRIVATE_KEY: "", HYPERLIQUID_ACCOUNT_ADDRESS: "" },
    });
    assert.equal(result.status, 2, args.join(" ") + ": " + result.stderr);
  }
});
