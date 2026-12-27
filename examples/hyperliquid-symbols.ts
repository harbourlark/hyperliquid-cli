/**
 * Resolve Hyperliquid perpetual, spot and HIP-3 symbols with hyperliquid-cli helpers,
 * then read live public mainnet data. No keys required.
 *
 *   npm run build && npx tsx examples/hyperliquid-symbols.ts
 *   (or: npx tsc -p tsconfig.examples.json && node dist-examples/examples/hyperliquid-symbols.js)
 */
import {
  createClient,
  executeMarketOrder,
  fetchMids,
  fetchOrderBook,
  fetchOrderBookMetrics,
  resolveSymbol,
} from "../src/index.js";

const client = createClient();

const inputs = ["BTC", "kpepe", "KPEPE", "PURR/USDC", "HYPE/USDC", "hype/usdc", "@107", "xyz:TSLA", "XYZ:TSLA"];

console.log("Input        Canonical    Kind   Asset ID");
for (const input of inputs) {
  const asset = await resolveSymbol(client, input);
  console.log(
    input.padEnd(12),
    asset.canonicalName.padEnd(12),
    asset.kind.padEnd(6),
    String(asset.assetId),
  );
}

console.log("\nMids for KPEPE, PURR/USDC, HYPE/USDC and xyz:TSLA:");
for (const entry of await fetchMids(client, ["KPEPE", "PURR/USDC", "HYPE/USDC", "xyz:TSLA"])) {
  console.log("  " + entry.symbol.padEnd(10), entry.mid);
}

const book = await fetchOrderBook(client, "HYPE/USDC", 3);
console.log(
  "\nHYPE/USDC book (" + book.symbol + "): best bid " + book.bestBid + ", best ask " + book.bestAsk +
    ", spread " + (book.spreadBps?.toFixed(2) ?? "n/a") + " bps",
);

const metrics = await fetchOrderBookMetrics(client, "xyz:TSLA", { depth: 10 });
console.log(
  "xyz:TSLA imbalance over " + metrics.levelsAnalysed + " levels: " +
    (metrics.imbalance?.toFixed(3) ?? "n/a") + " (" + metrics.pressure + ")",
);

const preview = await executeMarketOrder(client, {
  symbol: "xyz:TSLA",
  side: "buy",
  size: "1",
  maxNotionalUsd: 1000,
  live: false,
  testnet: false,
});
console.log(
  "\nDry-run market buy 1 xyz:TSLA: mid " + preview.midPrice +
    ", estimated notional $" + preview.estimatedNotionalUsd?.toFixed(2) +
    ", dryRun=" + preview.dryRun,
);

try {
  await fetchOrderBook(client, "BTCUSDT");
} catch (err) {
  console.log("\nBTCUSDT: " + (err instanceof Error ? err.message : String(err)));
}
