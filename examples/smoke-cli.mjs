import { execFileSync } from "node:child_process";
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

console.log("All 7 live mainnet CLI smoke checks passed.");
