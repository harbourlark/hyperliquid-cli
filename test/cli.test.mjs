import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "dist", "cli.js");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

// Invalid-usage paths exit before any network request, so these tests stay offline.
function run(args) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    timeout: 15_000,
    env: { ...process.env, HYPERLIQUID_PRIVATE_KEY: "", HYPERLIQUID_ACCOUNT_ADDRESS: "" },
  });
  return { status: res.status, stdout: res.stdout.trim(), stderr: res.stderr.trim() };
}

test("--version matches package.json version", () => {
  const r = run(["--version"]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, pkg.version);
  assert.equal(pkg.version, "0.2.0");
});

test("--help lists v0.1.0 and v0.2.0 commands", () => {
  const r = run(["--help"]);
  assert.equal(r.status, 0);
  for (const cmd of ["mids", "book", "markets", "account", "orders", "fills", "limit", "market", "close", "cancel", "cancel-all", "leverage", "imbalance", "funding", "screener"]) {
    assert.match(r.stdout, new RegExp(`^\\s+${cmd}\\b`, "m"), cmd);
  }
});

test("no command prints help with exit code 0", () => {
  const r = run([]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /USAGE/);
});

test("unknown command exits with code 1", () => {
  const r = run(["does-not-exist"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown command/);
});

const usageFailures = [
  [["imbalance"], /Usage: hyperliquid-cli imbalance/],
  [["imbalance", "BTC", "ETH"], /Unexpected argument/],
  [["imbalance", "BTC", "--depth", "0"], /--depth must be an integer/],
  [["imbalance", "BTC", "--depth", "2.5"], /--depth must be an integer/],
  [["imbalance", "BTC", "--depth", "abc"], /--depth must be an integer/],
  [["imbalance", "BTC", "--bands", "-1"], /--bands values/],
  [["imbalance", "BTC", "--bands", "a,b"], /--bands values/],
  [["imbalance", "BTC", "--limit", "5"], /Unknown flag --limit/],
  [["funding", "--side", "up"], /--side must be/],
  [["funding", "--limit"], /--limit requires a value/],
  [["funding", "--limit", "0"], /--limit must be an integer/],
  [["funding", "--min-volume", "-5"], /--min-volume must be a non-negative/],
  [["funding", "--min-annualised", "x"], /--min-annualised must be a non-negative/],
  [["funding", "extra"], /Unexpected argument/],
  [["screener", "--sort", "bogus"], /--sort must be one of/],
  [["screener", "--min-oi", "NaN"], /--min-oi must be a non-negative/],
  [["screener", "--min-change", "-1"], /--min-change must be a non-negative/],
  [["screener", "--depth", "3"], /Unknown flag --depth/],
];

for (const [args, pattern] of usageFailures) {
  test(`usage error exits 2: ${args.join(" ")}`, () => {
    const r = run(args);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, pattern);
    assert.equal(r.stdout, "");
  });
}

test("v0.1.0 commands keep exit code 1 on errors", () => {
  const r = run(["book"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage: hyperliquid-cli book/);
  const s = run(["markets", "--sort", "bogus"]);
  assert.equal(s.status, 1);
});
