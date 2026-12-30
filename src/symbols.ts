import type { ResolvedAsset, RestClient } from "@siebly/hyperliquid-api";
import { formatHyperliquidError } from "./errors.js";

/**
 * Resolve a user-supplied Hyperliquid symbol to its canonical coin name through the SDK.
 *
 * `resolveAsset()` accepts perpetual names (`BTC`, `kPEPE`), spot pairs (`PURR/USDC`,
 * `HYPE/USDC`), spot book indexes (`@107`) and HIP-3 builder markets (`xyz:TSLA`), and folds
 * letter case (`KPEPE`, `hype/usdc`, `XYZ:TSLA`). The canonical coin is what `allMids`,
 * `l2Book` and order actions expect, for example `@107` for `HYPE/USDC`.
 */
export async function resolveSymbol(client: Pick<RestClient, "resolveAsset">, input: string): Promise<ResolvedAsset> {
  const symbol = input.trim();
  if (!symbol) {
    throw new Error("Symbol is empty. Pass a Hyperliquid coin such as BTC, kPEPE, HYPE/USDC or xyz:TSLA.");
  }
  try {
    return await client.resolveAsset(symbol);
  } catch (err) {
    throw formatHyperliquidError(err, symbol);
  }
}

/** HIP-3 coins are named `<dex>:<COIN>`; returns the DEX name, or undefined for other coins. */
export function hip3DexOf(coin: string): string | undefined {
  const idx = coin.indexOf(":");
  return idx > 0 ? coin.slice(0, idx) : undefined;
}

/** Names of the builder-deployed HIP-3 perpetual DEXs (`getPerpDexs()` lists the default DEX as null). */
export async function listHip3Dexs(client: Pick<RestClient, "getPerpDexs">): Promise<string[]> {
  const dexs = await client.getPerpDexs();
  return dexs.flatMap((d) => (d && d.name ? [d.name] : []));
}

/**
 * Load `allMids` and merge the HIP-3 DEX mids that the default response leaves out.
 * Pass `dexs` to load only specific HIP-3 DEXs; omit it to load every HIP-3 DEX.
 */
export async function loadMidsWithHip3(
  client: RestClient,
  dexs?: readonly string[],
): Promise<Record<string, string>> {
  const [base, names] = await Promise.all([
    client.getAllMids(),
    dexs ? Promise.resolve([...new Set(dexs)]) : listHip3Dexs(client),
  ]);
  const merged: Record<string, string> = { ...base };
  const pages = await Promise.all(
    names.map(async (dex) => {
      try {
        return await client.getAllMids({ dex });
      } catch {
        // One unavailable builder DEX should not hide every other market.
        return {} as Record<string, string>;
      }
    }),
  );
  for (const page of pages) Object.assign(merged, page);
  return merged;
}

/** Mid price for one resolved asset, loading its HIP-3 DEX mids when needed. */
export async function midForAsset(
  client: RestClient,
  asset: ResolvedAsset,
): Promise<string | undefined> {
  const dex = asset.kind === "hip3" ? hip3DexOf(asset.canonicalName) : undefined;
  const mids = dex ? await client.getAllMids({ dex }) : await client.getAllMids();
  return mids[asset.canonicalName];
}
