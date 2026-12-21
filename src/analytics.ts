import type {
  OrderBookLevel,
  OrderBookResponse,
  PerpAssetContext,
  PerpMetaAndAssetContexts,
} from "@siebly/hyperliquid-api";

/** Hyperliquid perpetual funding is paid every hour: 24 * 365 intervals per year. */
export const FUNDING_INTERVALS_PER_YEAR = 24 * 365;

export interface BookLevelInput {
  px: string;
  sz: string;
  n?: number;
}

export interface DepthBand {
  /** Percentage distance from the mid price that this band covers (e.g. 0.5 = within 0.5%). */
  bandPct: number;
  bidSize: number;
  askSize: number;
  bidNotionalUsd: number;
  askNotionalUsd: number;
  /** (bidNotional - askNotional) / (bidNotional + askNotional), in [-1, 1]. */
  imbalance: number | null;
}

export interface OrderBookMetrics {
  symbol: string;
  time: number;
  levelsAnalysed: number;
  bestBid: number | null;
  bestAsk: number | null;
  midPrice: number | null;
  spread: number | null;
  spreadBps: number | null;
  /** Size-weighted mid using top-of-book sizes (leans towards the thinner side). */
  microPrice: number | null;
  bidSize: number;
  askSize: number;
  bidNotionalUsd: number;
  askNotionalUsd: number;
  bidOrders: number;
  askOrders: number;
  /** (bidNotional - askNotional) / (bidNotional + askNotional) across analysed levels, in [-1, 1]. */
  imbalance: number | null;
  /** Human-readable interpretation of the imbalance. */
  pressure: "bid-heavy" | "ask-heavy" | "balanced" | "unknown";
  bands: DepthBand[];
}

export interface OrderBookMetricsOptions {
  /** Number of price levels per side to analyse (default: all returned levels). */
  depth?: number;
  /** Percentage bands from mid for cumulative depth (default: [0.1, 0.5, 1]). */
  bandsPct?: number[];
}

interface ParsedLevel {
  price: number;
  size: number;
  orders: number;
}

function parseLevels(levels: readonly BookLevelInput[]): ParsedLevel[] {
  const out: ParsedLevel[] = [];
  for (const lvl of levels) {
    const price = Number(lvl.px);
    const size = Number(lvl.sz);
    if (!Number.isFinite(price) || !Number.isFinite(size) || price <= 0 || size < 0) continue;
    out.push({ price, size, orders: lvl.n ?? 0 });
  }
  return out;
}

function ratio(bid: number, ask: number): number | null {
  const total = bid + ask;
  if (!(total > 0)) return null;
  return (bid - ask) / total;
}

function classifyPressure(imbalance: number | null): OrderBookMetrics["pressure"] {
  if (imbalance === null) return "unknown";
  if (imbalance > 0.1) return "bid-heavy";
  if (imbalance < -0.1) return "ask-heavy";
  return "balanced";
}

/** Compute spread, micro-price, depth, and imbalance metrics from raw L2 levels. Pure. */
export function computeOrderBookMetrics(
  symbol: string,
  time: number,
  rawBids: readonly BookLevelInput[],
  rawAsks: readonly BookLevelInput[],
  options: OrderBookMetricsOptions = {},
): OrderBookMetrics {
  const depth = options.depth;
  const bandsPct = options.bandsPct ?? [0.1, 0.5, 1];
  const allBids = parseLevels(rawBids).sort((a, b) => b.price - a.price);
  const allAsks = parseLevels(rawAsks).sort((a, b) => a.price - b.price);
  const bids = depth !== undefined ? allBids.slice(0, depth) : allBids;
  const asks = depth !== undefined ? allAsks.slice(0, depth) : allAsks;

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const hasBoth = bestBid !== null && bestAsk !== null;
  const midPrice = hasBoth ? (bestBid + bestAsk) / 2 : null;
  const spread = hasBoth ? bestAsk - bestBid : null;
  const spreadBps = spread !== null && midPrice !== null && midPrice > 0 ? (spread / midPrice) * 10_000 : null;

  const topBidSize = bids[0]?.size ?? 0;
  const topAskSize = asks[0]?.size ?? 0;
  const microPrice =
    hasBoth && topBidSize + topAskSize > 0
      ? (bestBid * topAskSize + bestAsk * topBidSize) / (topBidSize + topAskSize)
      : null;

  const sum = (levels: ParsedLevel[], pick: (l: ParsedLevel) => number) =>
    levels.reduce((acc, l) => acc + pick(l), 0);
  const bidSize = sum(bids, (l) => l.size);
  const askSize = sum(asks, (l) => l.size);
  const bidNotionalUsd = sum(bids, (l) => l.size * l.price);
  const askNotionalUsd = sum(asks, (l) => l.size * l.price);
  const imbalance = ratio(bidNotionalUsd, askNotionalUsd);

  const bands: DepthBand[] = bandsPct.map((bandPct) => {
    if (midPrice === null) {
      return { bandPct, bidSize: 0, askSize: 0, bidNotionalUsd: 0, askNotionalUsd: 0, imbalance: null };
    }
    const minBid = midPrice * (1 - bandPct / 100);
    const maxAsk = midPrice * (1 + bandPct / 100);
    const inBids = allBids.filter((l) => l.price >= minBid);
    const inAsks = allAsks.filter((l) => l.price <= maxAsk);
    const bN = sum(inBids, (l) => l.size * l.price);
    const aN = sum(inAsks, (l) => l.size * l.price);
    return {
      bandPct,
      bidSize: sum(inBids, (l) => l.size),
      askSize: sum(inAsks, (l) => l.size),
      bidNotionalUsd: bN,
      askNotionalUsd: aN,
      imbalance: ratio(bN, aN),
    };
  });

  return {
    symbol,
    time,
    levelsAnalysed: Math.max(bids.length, asks.length),
    bestBid,
    bestAsk,
    midPrice,
    spread,
    spreadBps,
    microPrice,
    bidSize,
    askSize,
    bidNotionalUsd,
    askNotionalUsd,
    bidOrders: sum(bids, (l) => l.orders),
    askOrders: sum(asks, (l) => l.orders),
    imbalance,
    pressure: classifyPressure(imbalance),
    bands,
  };
}

/** Convenience wrapper over an SDK OrderBookResponse. */
export function orderBookMetricsFromResponse(
  book: OrderBookResponse,
  options: OrderBookMetricsOptions = {},
): OrderBookMetrics {
  const [bids = [], asks = []]: [OrderBookLevel[], OrderBookLevel[]] = book.levels;
  return computeOrderBookMetrics(book.coin, book.time, bids, asks, options);
}

export interface PerpSnapshot {
  symbol: string;
  markPx: number;
  oraclePx: number;
  midPx: number | null;
  prevDayPx: number;
  change24hPct: number | null;
  /** Hourly funding rate as a fraction (e.g. 0.0000125). */
  fundingHourly: number;
  fundingHourlyPct: number;
  funding8hPct: number;
  fundingAnnualisedPct: number;
  premiumBps: number | null;
  openInterestContracts: number;
  openInterestUsd: number;
  dayVolumeUsd: number;
  /** 24h notional volume divided by open interest in USD. */
  volumeToOiRatio: number | null;
  maxLeverage: number;
}

/** Normalise SDK perp metadata and asset contexts into one snapshot per live market. Pure. */
export function buildPerpSnapshots([meta, contexts]: PerpMetaAndAssetContexts): PerpSnapshot[] {
  const rows: PerpSnapshot[] = [];
  for (let i = 0; i < meta.universe.length; i++) {
    const asset = meta.universe[i];
    const ctx: PerpAssetContext | undefined = contexts[i];
    if (!asset || !ctx || asset.isDelisted) continue;

    const markPx = Number(ctx.markPx);
    const oraclePx = Number(ctx.oraclePx);
    const prevDayPx = Number(ctx.prevDayPx);
    const fundingHourly = Number(ctx.funding);
    const openInterestContracts = Number(ctx.openInterest);
    const dayVolumeUsd = Number(ctx.dayNtlVlm);
    if (![markPx, fundingHourly, openInterestContracts, dayVolumeUsd].every(Number.isFinite)) continue;

    const openInterestUsd = openInterestContracts * markPx;
    const premium = ctx.premium !== null ? Number(ctx.premium) : null;

    rows.push({
      symbol: asset.name,
      markPx,
      oraclePx,
      midPx: ctx.midPx !== null ? Number(ctx.midPx) : null,
      prevDayPx,
      change24hPct: prevDayPx > 0 ? ((markPx - prevDayPx) / prevDayPx) * 100 : null,
      fundingHourly,
      fundingHourlyPct: fundingHourly * 100,
      funding8hPct: fundingHourly * 8 * 100,
      fundingAnnualisedPct: fundingHourly * FUNDING_INTERVALS_PER_YEAR * 100,
      premiumBps: premium !== null && Number.isFinite(premium) ? premium * 10_000 : null,
      openInterestContracts,
      openInterestUsd,
      dayVolumeUsd,
      volumeToOiRatio: openInterestUsd > 0 ? dayVolumeUsd / openInterestUsd : null,
      maxLeverage: asset.maxLeverage,
    });
  }
  return rows;
}

export type FundingSide = "positive" | "negative" | "both";

export interface FundingRankingOptions {
  side?: FundingSide;
  limit?: number;
  minVolumeUsd?: number;
  /** Only include markets whose absolute annualised funding is at least this percentage. */
  minAbsAnnualisedPct?: number;
}

export interface FundingRanking {
  side: FundingSide;
  marketsConsidered: number;
  /** Median hourly funding across considered markets, as a percentage. */
  medianHourlyPct: number | null;
  positiveCount: number;
  negativeCount: number;
  rows: PerpSnapshot[];
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Rank perpetuals by funding extremes. Pure. */
export function rankFunding(snapshots: readonly PerpSnapshot[], options: FundingRankingOptions = {}): FundingRanking {
  const side = options.side ?? "both";
  const limit = options.limit ?? 20;
  const minVolumeUsd = options.minVolumeUsd ?? 0;
  const minAbs = options.minAbsAnnualisedPct ?? 0;

  const considered = snapshots.filter((s) => s.dayVolumeUsd >= minVolumeUsd);
  const filtered = considered.filter((s) => {
    if (Math.abs(s.fundingAnnualisedPct) < minAbs) return false;
    if (side === "positive") return s.fundingHourly > 0;
    if (side === "negative") return s.fundingHourly < 0;
    return true;
  });

  const rows = [...filtered].sort((a, b) => {
    if (side === "positive") return b.fundingHourly - a.fundingHourly;
    if (side === "negative") return a.fundingHourly - b.fundingHourly;
    return Math.abs(b.fundingHourly) - Math.abs(a.fundingHourly);
  });

  return {
    side,
    marketsConsidered: considered.length,
    medianHourlyPct: median(considered.map((s) => s.fundingHourlyPct)),
    positiveCount: considered.filter((s) => s.fundingHourly > 0).length,
    negativeCount: considered.filter((s) => s.fundingHourly < 0).length,
    rows: rows.slice(0, limit),
  };
}

export type ScreenerSort = "volume" | "oi" | "turnover" | "change" | "funding" | "premium";

export interface ScreenerOptions {
  sort?: ScreenerSort;
  limit?: number;
  minVolumeUsd?: number;
  minOiUsd?: number;
  /** Minimum absolute 24h price change in percent. */
  minAbsChangePct?: number;
}

/** Screen perpetuals by volume, open interest, turnover, 24h change, funding, or premium. Pure. */
export function screenPerps(snapshots: readonly PerpSnapshot[], options: ScreenerOptions = {}): PerpSnapshot[] {
  const sort = options.sort ?? "volume";
  const limit = options.limit ?? 20;
  const minVolumeUsd = options.minVolumeUsd ?? 0;
  const minOiUsd = options.minOiUsd ?? 0;
  const minAbsChangePct = options.minAbsChangePct ?? 0;

  const rows = snapshots.filter(
    (s) =>
      s.dayVolumeUsd >= minVolumeUsd &&
      s.openInterestUsd >= minOiUsd &&
      (minAbsChangePct === 0 || (s.change24hPct !== null && Math.abs(s.change24hPct) >= minAbsChangePct)),
  );

  const key = (s: PerpSnapshot): number => {
    switch (sort) {
      case "oi":
        return s.openInterestUsd;
      case "turnover":
        return s.volumeToOiRatio ?? Number.NEGATIVE_INFINITY;
      case "change":
        return s.change24hPct ?? Number.NEGATIVE_INFINITY;
      case "funding":
        return Math.abs(s.fundingHourly);
      case "premium":
        return s.premiumBps !== null ? Math.abs(s.premiumBps) : Number.NEGATIVE_INFINITY;
      default:
        return s.dayVolumeUsd;
    }
  };

  return rows.sort((a, b) => key(b) - key(a) || a.symbol.localeCompare(b.symbol)).slice(0, limit);
}
