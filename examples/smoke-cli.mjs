import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, "../dist/cli.js");

function runCli(args, retries = 2) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return execFileSync(process.execPath, [cliPath, ...args], {
        encoding: "utf8",
        timeout: 30_000,
        env: {
          ...process.env,
          HYPERLIQUID_PRIVATE_KEY: "",
          HYPERLIQUID_TESTNET: "false",
        },
      }).trim();
    } catch (err) {
      if (attempt === retries) throw err;
    }
  }
  throw new Error("Unreachable");
}

function runJson(args) {
  const out = runCli([...args, "--json"]);
  return JSON.parse(out);
}

console.log("Running live mainnet smoke test for hyperliquid-cli (zero keys, dry-run only)...");

const version = runCli(["--version"]);
if (!/^\d+\.\d+\.\d+/.test(version)) {
  throw new Error(`Unexpected --version output: ${version}`);
}
console.log(`[ok] --version -> ${version}`);

const markets = runJson(["markets", "--sort", "volume", "--limit", "5"]);
if (!Array.isArray(markets) || markets.length !== 5) {
  throw new Error(`Expected 5 markets, got ${Array.isArray(markets) ? markets.length : typeof markets}`);
}
console.log(`[ok] markets (top 5 by 24h volume) -> ${markets.map((m) => m.symbol).join(", ")}`);

const mids = runJson(["mids", "--symbols", "BTC,ETH,SOL,HYPE"]);
if (!Array.isArray(mids) || mids.length < 4) {
  throw new Error(`Expected at least 4 mids, got ${Array.isArray(mids) ? mids.length : typeof mids}`);
}
console.log(`[ok] mids -> ${mids.map((m) => `${m.symbol}=${m.mid}`).join(", ")}`);

const book = runJson(["book", "BTC", "--depth", "5"]);
if (!book || !Array.isArray(book.bids) || book.bids.length === 0 || !Array.isArray(book.asks) || book.asks.length === 0) {
  throw new Error("Expected non-empty BTC order book bids and asks");
}
console.log(`[ok] book BTC -> bestBid=${book.bids[0].price}, bestAsk=${book.asks[0].price}, spreadBps=${book.spreadBps}`);

const limitDry = runJson(["limit", "ETH", "buy", "0.05", "1500", "--post-only"]);
if (!limitDry || limitDry.dryRun !== true || limitDry.action !== "limit") {
  throw new Error(`Expected dry-run limit preview, got: ${JSON.stringify(limitDry)}`);
}
console.log(`[ok] limit dry-run -> symbol=${limitDry.symbol}, assetId=${limitDry.assetId}, notionalUsd=${limitDry.estimatedNotionalUsd}`);

const marketDry = runJson(["market", "SOL", "buy", "1", "--slippage", "0.01", "--max-notional", "500"]);
if (!marketDry || marketDry.dryRun !== true || marketDry.action !== "market") {
  throw new Error(`Expected dry-run market preview, got: ${JSON.stringify(marketDry)}`);
}
console.log(`[ok] market dry-run -> symbol=${marketDry.symbol}, assetId=${marketDry.assetId}, notionalUsd=${marketDry.estimatedNotionalUsd}`);

const levDry = runJson(["leverage", "BTC", "5"]);
if (!levDry || levDry.dryRun !== true || levDry.action !== "leverage") {
  throw new Error(`Expected dry-run leverage preview, got: ${JSON.stringify(levDry)}`);
}
console.log(`[ok] leverage dry-run -> symbol=${levDry.symbol}, assetId=${levDry.assetId}, action=${levDry.action}`);

// v0.2.0 market intelligence commands
const imbalance = runJson(["imbalance", "BTC", "--depth", "10"]);
if (!imbalance || imbalance.symbol !== "BTC" || !(imbalance.bestBid > 0) || !(imbalance.bestAsk >= imbalance.bestBid) || !Array.isArray(imbalance.bands) || imbalance.bands.length !== 3) {
  throw new Error(`Unexpected imbalance output: ${JSON.stringify(imbalance)}`);
}
if (imbalance.imbalance !== null && (imbalance.imbalance < -1 || imbalance.imbalance > 1)) {
  throw new Error(`Imbalance outside [-1, 1]: ${imbalance.imbalance}`);
}
console.log(`[ok] imbalance BTC -> spreadBps=${imbalance.spreadBps?.toFixed(2)}, imbalance=${imbalance.imbalance?.toFixed(3)}, pressure=${imbalance.pressure}`);

const ethImbalance = runJson(["imbalance", "ETH", "--bands", "0.25,1"]);
if (!ethImbalance || ethImbalance.symbol !== "ETH" || ethImbalance.bands.length !== 2 || !(ethImbalance.midPrice > 0)) {
  throw new Error(`Unexpected ETH imbalance output: ${JSON.stringify(ethImbalance)}`);
}
console.log(`[ok] imbalance ETH --bands 0.25,1 -> mid=${ethImbalance.midPrice}, bands=${ethImbalance.bands.map((b) => b.bandPct).join("/")}`);

const funding = runJson(["funding", "--limit", "5", "--min-volume", "1000000"]);
if (!funding || !Array.isArray(funding.rows) || funding.rows.length !== 5 || !(funding.marketsConsidered >= 5)) {
  throw new Error(`Unexpected funding output: ${JSON.stringify(funding)}`);
}
for (let i = 1; i < funding.rows.length; i++) {
  if (Math.abs(funding.rows[i - 1].fundingHourly) < Math.abs(funding.rows[i].fundingHourly)) {
    throw new Error("Funding rows are not sorted by absolute funding");
  }
}
console.log(`[ok] funding (top 5 extremes, 24h vol >= $1M) -> ${funding.rows.map((r) => `${r.symbol}=${r.fundingAnnualisedPct.toFixed(1)}%`).join(", ")}`);

const negativeFunding = runJson(["funding", "--side", "negative", "--limit", "3"]);
if (!negativeFunding || negativeFunding.side !== "negative" || negativeFunding.rows.length === 0 || negativeFunding.rows.some((r) => r.fundingHourly >= 0)) {
  throw new Error(`Unexpected negative funding output: ${JSON.stringify(negativeFunding)}`);
}
console.log(`[ok] funding --side negative -> ${negativeFunding.rows.map((r) => r.symbol).join(", ")}`);

const screenerOi = runJson(["screener", "--sort", "oi", "--limit", "5"]);
if (!Array.isArray(screenerOi) || screenerOi.length !== 5 || screenerOi[0].symbol !== "BTC") {
  // BTC is normally the largest open interest market; fall back to a monotonic check otherwise.
  if (!Array.isArray(screenerOi) || screenerOi.length !== 5) {
    throw new Error(`Unexpected screener output: ${JSON.stringify(screenerOi)}`);
  }
}
for (let i = 1; i < screenerOi.length; i++) {
  if (screenerOi[i - 1].openInterestUsd < screenerOi[i].openInterestUsd) {
    throw new Error("Screener rows are not sorted by open interest");
  }
}
console.log(`[ok] screener --sort oi -> ${screenerOi.map((r) => `${r.symbol}=${Math.round(r.openInterestUsd / 1e6)}M`).join(", ")}`);

const screenerChange = runJson(["screener", "--sort", "change", "--min-volume", "5000000", "--limit", "5"]);
if (!Array.isArray(screenerChange) || screenerChange.length === 0 || screenerChange.some((r) => r.dayVolumeUsd < 5000000)) {
  throw new Error(`Unexpected change screener output: ${JSON.stringify(screenerChange)}`);
}
console.log(`[ok] screener --sort change --min-volume 5000000 -> ${screenerChange.map((r) => `${r.symbol} ${r.change24hPct?.toFixed(2)}%`).join(", ")}`);

const fundingTable = runCli(["funding", "--limit", "3"]);
if (!fundingTable.includes("ANNUALISED")) {
  throw new Error(`Expected human-readable funding table, got: ${fundingTable}`);
}
console.log("[ok] funding table output includes ANNUALISED column");

function expectExit(args, expected) {
  const res = spawnSync(process.execPath, [cliPath, ...args], { encoding: "utf8", timeout: 30_000 });
  if (res.status !== expected) {
    throw new Error(`Expected exit code ${expected} for ${args.join(" ")}, got ${res.status}`);
  }
}
expectExit(["screener", "--sort", "bogus"], 2);
expectExit(["imbalance"], 2);
expectExit(["funding", "--limit", "-1"], 2);
console.log("[ok] invalid v0.2.0 input exits with code 2 (3 cases)");

console.log("All 15 live mainnet CLI smoke checks passed.");
