/**
 * Download Hyperliquid candles and funding history with automatic pagination.
 * Public mainnet data only; no keys required.
 *
 *   npx tsc -p tsconfig.examples.json && node dist-examples/examples/hyperliquid-history.js [output-directory]
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RestClient } from "@siebly/hyperliquid-api";
import {
  fetchCandles,
  fetchFundingHistory,
  historyToCsv,
  resolveHistoryRange,
} from "../src/index.js";

async function main(): Promise<void> {
  const client = new RestClient();
  const range = resolveHistoryRange("funding-history", { hours: 30 * 24 });

  const candles = await fetchCandles(client, "HYPE/USDC", { ...range, interval: "4h" });
  const funding = await fetchFundingHistory(client, "HYPE", range);

  for (const data of [...candles.warnings, ...funding.warnings]) console.error("Warning: " + data);
  console.log("HYPE/USDC (" + candles.symbol + "): " + candles.count + " four-hour candles");
  console.log("HYPE funding: " + funding.count + " records");
  if (funding.summary) {
    console.log("Sum of funding rates (%): " + (funding.summary.cumulativeFundingRate * 100).toFixed(4));
  }

  const outputDir = process.argv[2];
  if (outputDir) {
    await writeFile(join(outputDir, "hype-usdc-4h.csv"), historyToCsv(candles), { flag: "wx" });
    await writeFile(join(outputDir, "hype-funding.csv"), historyToCsv(funding), { flag: "wx" });
    console.log("Wrote CSV files to " + outputDir);
  } else {
    console.log(historyToCsv({ ...candles, candles: candles.candles.slice(-3), count: Math.min(3, candles.count) }));
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
