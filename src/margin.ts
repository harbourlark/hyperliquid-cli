import type { PerpMarginTier, RestClient } from "@siebly/hyperliquid-api";
import { hip3DexOf, listHip3Dexs, resolveSymbol } from "./symbols.js";

export class MarginInputError extends Error {}

export interface MarginTier {
  lowerBound: number;
  upperBound: number | null;
  maxLeverage: number;
  maintenanceRate: number;
  maintenanceDeduction: number;
}

export interface MarginEstimate {
  leverage: number;
  initialMargin: number;
  maintenanceMargin: number;
  marginBuffer: number;
}

export interface MarginReport {
  symbol: string;
  dex: string;
  collateral: string;
  marginMode: "cross or isolated" | "isolated only" | "strict isolated";
  markPrice: number;
  size: number;
  notional: number;
  maxLeverage: number;
  tiers: MarginTier[];
  estimates: MarginEstimate[];
}

export interface MarginOptions {
  notional?: number;
  size?: number;
  leverage?: number;
}

export type MarginClient = Pick<
  RestClient,
  | "resolveAsset"
  | "getPerpAssetContexts"
  | "getMarginTable"
  | "getSpotMetadata"
  | "getPerpDexs"
  | "getPerpAccountSummary"
>;

export function buildMarginTiers(input: readonly PerpMarginTier[]): MarginTier[] {
  const sorted = [...input].sort((a, b) => Number(a.lowerBound) - Number(b.lowerBound));
  if (sorted.length === 0) throw new Error("Hyperliquid returned an empty margin table.");
  const result: MarginTier[] = [];
  for (const item of sorted) {
    const lowerBound = Number(item.lowerBound);
    if (!Number.isFinite(lowerBound) || lowerBound < 0 || !(item.maxLeverage > 0)) {
      throw new Error("Hyperliquid returned an invalid margin tier.");
    }
    const maintenanceRate = 1 / (2 * item.maxLeverage);
    const previous = result[result.length - 1];
    const maintenanceDeduction = previous
      ? previous.maintenanceDeduction + lowerBound * (maintenanceRate - previous.maintenanceRate)
      : 0;
    if (previous) previous.upperBound = lowerBound;
    result.push({
      lowerBound,
      upperBound: null,
      maxLeverage: item.maxLeverage,
      maintenanceRate,
      maintenanceDeduction,
    });
  }
  return result;
}

function tierAt(tiers: readonly MarginTier[], notional: number): MarginTier {
  let selected = tiers[0];
  if (!selected) throw new Error("No margin tiers are available.");
  for (const tier of tiers) {
    if (notional >= tier.lowerBound) selected = tier;
  }
  return selected;
}

export function calculateMaintenanceMargin(tiers: readonly MarginTier[], notional: number): number {
  const tier = tierAt(tiers, notional);
  return Math.max(0, notional * tier.maintenanceRate - tier.maintenanceDeduction);
}

export function parseMarginNumber(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) || !Number.isFinite(value) || value <= 0) {
    throw new MarginInputError(label + " must be a positive number.");
  }
  return value;
}

export function validateMarginOptions(options: MarginOptions): void {
  if (options.notional !== undefined && options.size !== undefined) {
    throw new MarginInputError("Use either --notional or --size, not both.");
  }
  for (const [name, value] of Object.entries(options)) {
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
      throw new MarginInputError("--" + name + " must be a positive number.");
    }
  }
  if (options.leverage !== undefined && !Number.isInteger(options.leverage)) {
    throw new MarginInputError("--leverage must be a positive integer.");
  }
}

async function marketMargin(client: MarginClient, dex: string) {
  const [meta, contexts] = await client.getPerpAssetContexts(dex ? { dex } : {});
  const tables = new Map(meta.marginTables);
  const tiersFor = async (id: number): Promise<MarginTier[]> => {
    if (id < 50) return buildMarginTiers([{ lowerBound: "0", maxLeverage: id }]);
    let table = tables.get(id);
    if (!table) {
      table = await client.getMarginTable({ id });
      tables.set(id, table);
    }
    return buildMarginTiers(table.marginTiers);
  };
  return { meta, contexts, tiersFor };
}

/** Calculate initial and maintenance margin for a native or HIP-3 perpetual position. */
export async function fetchMarginReport(
  client: MarginClient,
  input: string,
  options: MarginOptions = {},
): Promise<MarginReport> {
  validateMarginOptions(options);
  if (!input.trim()) throw new MarginInputError("Provide a perpetual symbol, for example BTC or xyz:TSLA.");
  const resolved = await resolveSymbol(client, input);
  if (resolved.kind !== "perp" && resolved.kind !== "hip3") {
    throw new MarginInputError(input + " is not a perpetual market.");
  }
  const symbol = resolved.canonicalName;
  const dex = hip3DexOf(symbol) ?? "";
  const [{ meta, contexts, tiersFor }, spot] = await Promise.all([
    marketMargin(client, dex),
    client.getSpotMetadata(),
  ]);
  const index = meta.universe.findIndex((asset) => asset.name === symbol);
  const asset = meta.universe[index];
  if (!asset || asset.isDelisted) throw new MarginInputError("Market is not available: " + symbol);
  const markPrice = Number(contexts[index]?.markPx);
  if (!Number.isFinite(markPrice) || markPrice <= 0) throw new Error("No mark price for " + symbol + ".");
  const tiers = await tiersFor(asset.marginTableId);
  const notional = options.size !== undefined ? options.size * markPrice : (options.notional ?? 1000);
  if (!Number.isFinite(notional) || notional <= 0) throw new MarginInputError("Position value is out of range.");
  const maxLeverage = Math.min(asset.maxLeverage, tierAt(tiers, notional).maxLeverage);
  if (options.leverage !== undefined && options.leverage > maxLeverage) {
    throw new MarginInputError("Maximum leverage for this " + symbol + " position is " + maxLeverage + "x.");
  }
  const leverages =
    options.leverage !== undefined
      ? [options.leverage]
      : [...new Set([1, 2, 3, 5, 10, 20, 40, maxLeverage])]
          .filter((value) => value <= maxLeverage)
          .sort((a, b) => a - b);
  const maintenanceMargin = calculateMaintenanceMargin(tiers, notional);
  return {
    symbol,
    dex: dex || "main",
    collateral:
      spot.tokens.find((token) => token.index === meta.collateralToken)?.name ??
      String(meta.collateralToken),
    marginMode:
      asset.marginMode === "strictIsolated"
        ? "strict isolated"
        : asset.onlyIsolated || asset.marginMode === "noCross"
          ? "isolated only"
          : "cross or isolated",
    markPrice,
    size: notional / markPrice,
    notional,
    maxLeverage,
    tiers,
    estimates: leverages.map((leverage) => ({
      leverage,
      initialMargin: notional / leverage,
      maintenanceMargin,
      marginBuffer: notional / leverage - maintenanceMargin,
    })),
  };
}

export interface AccountMarginReport {
  address: string;
  dex: string;
  collateral: string;
  accountValue: number;
  notional: number;
  marginUsed: number;
  crossMaintenanceMargin: number;
  crossMaintenanceRatioPercent: number | null;
  withdrawable: number;
  positions: {
    symbol: string;
    side: "long" | "short";
    marginMode: "cross" | "isolated";
    leverage: number;
    notional: number;
    marginUsed: number;
    maintenanceMargin: number | null;
    liquidationPrice: number | null;
    liquidationDistancePercent: number | null;
  }[];
}

/** Read margin separately for each perpetual DEX. No private key is required. */
export async function fetchAccountMargin(
  client: MarginClient,
  address: string,
  requestedDexes?: readonly string[],
): Promise<AccountMarginReport[]> {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new MarginInputError("Provide a valid public wallet address.");
  }
  const dexes = requestedDexes?.length
    ? [...new Set(requestedDexes.map((dex) => (dex === "main" ? "" : dex)))]
    : ["", ...(await listHip3Dexs(client))];
  const spot = await client.getSpotMetadata();
  const reports: AccountMarginReport[] = [];
  for (let start = 0; start < dexes.length; start += 3) {
    const batch = await Promise.all(
      dexes.slice(start, start + 3).map(async (dex): Promise<AccountMarginReport> => {
        const summary = await client.getPerpAccountSummary({
          user: address,
          ...(dex ? { dex } : {}),
        });
        const { meta, contexts, tiersFor } = await marketMargin(client, dex);
        const positions: AccountMarginReport["positions"] = [];
        for (const { position } of summary.assetPositions) {
          const index = meta.universe.findIndex((asset) => asset.name === position.coin);
          const asset = meta.universe[index];
          const notional = Math.abs(Number(position.positionValue));
          const mark = Number(contexts[index]?.markPx);
          const liquidationPrice = position.liquidationPx === null ? null : Number(position.liquidationPx);
          positions.push({
            symbol: position.coin,
            side: Number(position.szi) < 0 ? "short" : "long",
            marginMode: position.leverage.type,
            leverage: position.leverage.value,
            notional,
            marginUsed: Number(position.marginUsed),
            maintenanceMargin: asset
              ? calculateMaintenanceMargin(await tiersFor(asset.marginTableId), notional)
              : null,
            liquidationPrice,
            liquidationDistancePercent:
              liquidationPrice !== null && mark > 0
                ? (Math.abs(mark - liquidationPrice) / mark) * 100
                : null,
          });
        }
        const crossValue = Number(summary.crossMarginSummary.accountValue);
        const crossMaintenance = Number(summary.crossMaintenanceMarginUsed);
        return {
          address,
          dex: dex || "main",
          collateral:
            spot.tokens.find((token) => token.index === meta.collateralToken)?.name ??
            String(meta.collateralToken),
          accountValue: Number(summary.marginSummary.accountValue),
          notional: Number(summary.marginSummary.totalNtlPos),
          marginUsed: Number(summary.marginSummary.totalMarginUsed),
          crossMaintenanceMargin: crossMaintenance,
          crossMaintenanceRatioPercent:
            crossValue > 0 ? (crossMaintenance / crossValue) * 100 : null,
          withdrawable: Number(summary.withdrawable),
          positions,
        };
      }),
    );
    reports.push(...batch);
  }
  return reports;
}
