import type { RestClient } from "@siebly/hyperliquid-api";
import { marginToCsv, type MarginCsvRow } from "./margin-output.js";

export class DiscoverInputError extends Error {}

export type DiscoverClient = Pick<
  RestClient,
  "getPerpDexs" | "getPerpAssetContexts" | "getPerpCategories" | "getConcisePerpAnnotations"
>;

const SORTS = ["volume", "oi", "change", "funding", "symbol"] as const;
export type DiscoverSort = (typeof SORTS)[number];

export interface DiscoverOptions {
  category?: string;
  search?: string;
  dexes?: string[];
  sort?: DiscoverSort;
  minVolume?: number;
  limit?: number;
}

export interface DiscoverMarket {
  symbol: string;
  dex: string;
  category: string;
  categorySource: "exchange" | "default" | "none";
  displayName: string;
  keywords: string;
  markPrice: number | null;
  change24hPercent: number | null;
  volume24hUsd: number | null;
  openInterestUsd: number | null;
  fundingRate: number | null;
}

export interface DiscoverCategory {
  category: string;
  markets: number;
  volume24hUsd: number;
  openInterestUsd: number;
  advancing: number;
  declining: number;
  medianChange24hPercent: number | null;
}

export interface DiscoverReport {
  capturedAt: string;
  totalMatched: number;
  categories: DiscoverCategory[];
  markets: DiscoverMarket[];
  warnings: string[];
}

function normaliseCategory(value: string): string {
  const v = value.trim().toLowerCase();
  if (v === "stock" || v === "equities") return "stocks";
  if (v === "forex" || v === "currencies") return "fx";
  if (v === "commodity") return "commodities";
  if (v === "index") return "indices";
  if (v === "pre-ipo") return "preipo";
  return v;
}

function number(value: string | number | null | undefined): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function isDiscoverSort(value: string): value is DiscoverSort {
  return (SORTS as readonly string[]).includes(value);
}

export async function fetchMarketDiscovery(client: DiscoverClient, options: DiscoverOptions = {}): Promise<DiscoverReport> {
  const sort = options.sort ?? "volume";
  if (!isDiscoverSort(sort)) throw new DiscoverInputError("--sort must be one of " + SORTS.join(", ") + ".");
  const limit = options.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10000) throw new DiscoverInputError("--limit must be an integer between 1 and 10000.");
  const minVolume = options.minVolume ?? 0;
  if (!Number.isFinite(minVolume) || minVolume < 0) throw new DiscoverInputError("--min-volume must be a non-negative number.");
  const categories = options.category === undefined ? undefined : options.category.split(",").map(normaliseCategory);
  if (categories?.some((c) => !c)) throw new DiscoverInputError("--category must contain comma-separated category names.");
  const search = options.search?.trim().toLowerCase();
  if (options.search !== undefined && !search) throw new DiscoverInputError("--search must not be empty.");

  const listed = (await client.getPerpDexs()).map((d) => d?.name ?? "");
  let dexes = listed;
  if (options.dexes !== undefined) {
    if (!options.dexes.length || options.dexes.some((d) => !d.trim())) {
      throw new DiscoverInputError("--dexes must contain comma-separated DEX names.");
    }
    dexes = [...new Set(options.dexes.map((d) => d.trim() === "main" ? "" : d.trim()))];
    for (const d of dexes) {
      if (!listed.includes(d)) throw new DiscoverInputError("Unknown DEX: " + d + ".");
    }
  }

  const warnings: string[] = [];
  const warning = (source: string, error: unknown): void => {
    warnings.push(source + ": " + (error instanceof Error ? error.message : String(error)));
  };
  const [categoryResult, annotationResult] = await Promise.allSettled([
    client.getPerpCategories(),
    client.getConcisePerpAnnotations(),
  ]);
  if (categoryResult.status === "rejected" && annotationResult.status === "rejected") {
    throw categoryResult.reason;
  }
  if (categoryResult.status === "rejected") warning("Market categories", categoryResult.reason);
  if (annotationResult.status === "rejected") warning("Market annotations", annotationResult.reason);
  const categoryMap = new Map(categoryResult.status === "fulfilled" ? categoryResult.value : []);
  const annotations = new Map(annotationResult.status === "fulfilled" ? annotationResult.value : []);

  const all: DiscoverMarket[] = [];
  let successful = 0;
  for (let i = 0; i < dexes.length; i += 3) {
    const batch = dexes.slice(i, i + 3);
    const results = await Promise.allSettled(batch.map((dex) => client.getPerpAssetContexts(dex ? { dex } : {})));
    results.forEach((result, j) => {
      const dex = batch[j]!;
      if (result.status === "rejected") {
        warning(dex || "main", result.reason);
        return;
      }
      successful++;
      const [meta, contexts] = result.value;
      meta.universe.forEach((asset, index) => {
        if (asset.isDelisted) return;
        const context = contexts[index];
        if (!context) {
          warnings.push("Missing market context for " + asset.name + ".");
          return;
        }
        const annotation = annotations.get(asset.name);
        const reported = categoryMap.get(asset.name) ?? annotation?.category;
        const category = reported ? normaliseCategory(reported) : dex === "" ? "crypto" : "uncategorised";
        const mark = number(context.markPx);
        const previous = number(context.prevDayPx);
        const oi = number(context.openInterest);
        all.push({
          symbol: asset.name,
          dex: dex || "main",
          category,
          categorySource: reported ? "exchange" : dex === "" ? "default" : "none",
          displayName: annotation?.displayName ?? asset.name,
          keywords: (annotation?.keywords ?? []).join(", "),
          markPrice: mark,
          change24hPercent: mark !== null && previous !== null && previous > 0 ? ((mark - previous) / previous) * 100 : null,
          volume24hUsd: number(context.dayNtlVlm),
          openInterestUsd: mark !== null && oi !== null ? mark * oi : null,
          fundingRate: number(context.funding),
        });
      });
    });
  }
  if (!successful && dexes.length) throw new Error("Could not read any Hyperliquid perpetual markets. " + warnings.join("; "));
  if (categories) {
    const known = new Set(all.map((m) => m.category));
    for (const c of categories) {
      if (!known.has(c)) warnings.push("No active markets found in category " + c + ".");
    }
  }
  const terms = search ? search.split(/\s+/) : [];
  const matched = all.filter((m) => {
    if (categories && !categories.includes(m.category)) return false;
    if (minVolume > 0 && (m.volume24hUsd === null || m.volume24hUsd < minVolume)) return false;
    const haystack = [m.symbol, m.displayName, m.keywords, m.category].join(" ").toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });

  const groups = new Map<string, DiscoverMarket[]>();
  for (const m of matched) {
    const group = groups.get(m.category) ?? [];
    group.push(m);
    groups.set(m.category, group);
  }
  const summary: DiscoverCategory[] = [...groups].map(([category, markets]) => {
    const changes = markets.flatMap((m) => m.change24hPercent === null ? [] : [m.change24hPercent]);
    return {
      category,
      markets: markets.length,
      volume24hUsd: markets.reduce((sum, m) => sum + (m.volume24hUsd ?? 0), 0),
      openInterestUsd: markets.reduce((sum, m) => sum + (m.openInterestUsd ?? 0), 0),
      advancing: changes.filter((c) => c > 0).length,
      declining: changes.filter((c) => c < 0).length,
      medianChange24hPercent: median(changes),
    };
  }).sort((a, b) => b.volume24hUsd - a.volume24hUsd || a.category.localeCompare(b.category));

  matched.sort((a, b) => {
    if (sort === "symbol") return a.symbol.localeCompare(b.symbol);
    const value = (m: DiscoverMarket): number => {
      switch (sort) {
        case "oi": return m.openInterestUsd ?? -Infinity;
        case "change": return m.change24hPercent ?? -Infinity;
        case "funding": return m.fundingRate === null ? -Infinity : Math.abs(m.fundingRate);
        default: return m.volume24hUsd ?? -Infinity;
      }
    };
    const x = value(a);
    const y = value(b);
    return (x === y ? 0 : y > x ? 1 : -1) || a.symbol.localeCompare(b.symbol);
  });

  return {
    capturedAt: new Date().toISOString(),
    totalMatched: matched.length,
    categories: summary,
    markets: matched.slice(0, limit),
    warnings,
  };
}

export function discoveryToCsv(rows: readonly (DiscoverMarket | DiscoverCategory)[]): string {
  return marginToCsv(rows.map((row): MarginCsvRow => ({ ...row })));
}
