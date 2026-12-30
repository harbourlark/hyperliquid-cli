/**
 * Read a public Hyperliquid wallet across spot, perpetuals, HIP-3, vaults and staking.
 *
 *   npx tsc -p tsconfig.examples.json && node dist-examples/examples/hyperliquid-portfolio.js 0x...
 */
import { RestClient } from "@siebly/hyperliquid-api";
import {
  createWalletSnapshotReader,
  fetchWalletPortfolio,
  normaliseWalletAddress,
} from "../src/index.js";

async function main(): Promise<void> {
  const address = normaliseWalletAddress(process.argv[2] ?? "");
  const client = new RestClient();
  const reader = createWalletSnapshotReader();
  try {
    const portfolio = await fetchWalletPortfolio(client, address, {
      network: "mainnet",
      includeSubaccounts: true,
      loadAllDexStates: reader.load,
    });
    for (const warning of portfolio.warnings) console.error("Warning: " + warning);
    console.log(JSON.stringify({ totals: portfolio.totals, exposure: portfolio.exposure }, null, 2));
  } finally {
    reader.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
