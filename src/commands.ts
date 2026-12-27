import type {
  CancelOrdersByClientOrderIdRequest,
  CancelOrdersRequest,
  ExchangeResponse,
  FrontendOpenOrder,
  OrderBookResponse,
  OrderSide,
  PerpAccountSummaryResponse,
  ResolvedAsset,
  RestClient,
  SubmitLimitOrderRequest,
  SubmitMarketCloseRequest,
  SubmitMarketOrderRequest,
  UpdateLeverageRequest,
  UserFill,
} from "@siebly/hyperliquid-api";
import {
  buildPerpSnapshots,
  orderBookMetricsFromResponse,
  rankFunding,
  screenPerps,
  type FundingRanking,
  type FundingRankingOptions,
  type OrderBookMetrics,
  type PerpSnapshot,
  type ScreenerOptions,
} from "./analytics.js";

export interface MidEntry {
  symbol: string;
  mid: string;
}

export interface MarketRow {
  symbol: string;
  markPx: number;
  midPx: number | null;
  fundingHourlyPct: number;
  funding8hPct: number;
  openInterestUsd: number;
  dayVolumeUsd: number;
  maxLeverage: number;
}

export interface OrderBookSummary {
  symbol: string;
  time: number;
  bestBid: number | null;
  bestAsk: number | null;
  spreadBps: number | null;
  bids: Array<{ price: string; size: string; orders: number }>;
  asks: Array<{ price: string; size: string; orders: number }>;
}

export interface DryRunOrLiveResult<T = unknown> {
  dryRun: boolean;
  network: "testnet" | "mainnet";
  action: string;
  symbol?: string;
  assetId?: number;
  midPrice?: string;
  estimatedNotionalUsd?: number;
  request: unknown;
  response?: T;
}

export async function fetchMids(
  client: RestClient,
  symbols?: string[],
  limit = 25,
): Promise<MidEntry[]> {
  const mids = await client.getAllMids();
  const filterSet = symbols && symbols.length > 0
    ? new Set(symbols.map((s) => s.trim().toUpperCase()))
    : null;

  const entries = Object.entries(mids)
    .filter(([sym]) => {
      if (filterSet) return filterSet.has(sym.toUpperCase());
      // allMids also returns spot books ("@<index>", "PURR/USDC") and outcome sides ("#<id>").
      return !sym.startsWith("@") && !sym.startsWith("#") && !sym.includes("/");
    })
    .map(([symbol, mid]) => ({ symbol, mid }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));

  return filterSet ? entries : entries.slice(0, limit);
}

export async function fetchOrderBook(
  client: RestClient,
  symbol: string,
  depth = 10,
): Promise<OrderBookSummary> {
  const resolved: ResolvedAsset = await client.resolveAsset(symbol);
  const book: OrderBookResponse | null = await client.getOrderBook({
    coin: resolved.canonicalName,
  });
  if (!book) {
    throw new Error(`No order book returned for ${resolved.canonicalName}.`);
  }

  const [rawBids = [], rawAsks = []] = book.levels;
  const bids = rawBids.slice(0, depth).map((lvl) => ({
    price: lvl.px,
    size: lvl.sz,
    orders: lvl.n,
  }));
  const asks = rawAsks.slice(0, depth).map((lvl) => ({
    price: lvl.px,
    size: lvl.sz,
    orders: lvl.n,
  }));

  const bestBid = bids[0] ? Number(bids[0].price) : null;
  const bestAsk = asks[0] ? Number(asks[0].price) : null;
  const spreadBps =
    bestBid !== null && bestAsk !== null && bestBid > 0
      ? ((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 10_000
      : null;

  return {
    symbol: resolved.canonicalName,
    time: book.time,
    bestBid,
    bestAsk,
    spreadBps,
    bids,
    asks,
  };
}

export async function fetchMarkets(
  client: RestClient,
  sortBy: "volume" | "oi" | "funding" = "volume",
  limit = 20,
): Promise<MarketRow[]> {
  const [meta, ctxs] = await client.getPerpAssetContexts();
  const rows: MarketRow[] = [];

  for (let i = 0; i < meta.universe.length; i++) {
    const asset = meta.universe[i];
    const ctx = ctxs[i];
    if (!asset || !ctx || asset.isDelisted) continue;
    const markPx = Number(ctx.markPx);
    const midPx = ctx.midPx !== null ? Number(ctx.midPx) : null;
    const funding = Number(ctx.funding);
    const oiContracts = Number(ctx.openInterest);
    const dayVolumeUsd = Number(ctx.dayNtlVlm);

    rows.push({
      symbol: asset.name,
      markPx,
      midPx,
      fundingHourlyPct: funding * 100,
      funding8hPct: funding * 8 * 100,
      openInterestUsd: oiContracts * markPx,
      dayVolumeUsd,
      maxLeverage: asset.maxLeverage,
    });
  }

  rows.sort((a, b) => {
    if (sortBy === "oi") return b.openInterestUsd - a.openInterestUsd;
    if (sortBy === "funding") return Math.abs(b.funding8hPct) - Math.abs(a.funding8hPct);
    return b.dayVolumeUsd - a.dayVolumeUsd;
  });

  return rows.slice(0, limit);
}

export async function fetchAccount(
  client: RestClient,
  address: string,
): Promise<PerpAccountSummaryResponse> {
  return client.getPerpAccountSummary({ user: address });
}

export async function fetchOpenOrders(
  client: RestClient,
  address: string,
): Promise<FrontendOpenOrder[]> {
  return client.getFrontendOpenOrders({ user: address });
}

export async function fetchFills(
  client: RestClient,
  address: string,
  limit = 20,
): Promise<UserFill[]> {
  const fills = await client.getUserFills({ user: address });
  return fills.slice(0, limit);
}

function checkNotionalLimit(
  estimatedNotionalUsd: number | undefined,
  maxNotionalUsd: number,
  reduceOnly?: boolean,
): void {
  if (
    !reduceOnly &&
    maxNotionalUsd > 0 &&
    estimatedNotionalUsd !== undefined &&
    estimatedNotionalUsd > maxNotionalUsd
  ) {
    throw new Error(
      `Estimated order notional ($${estimatedNotionalUsd.toFixed(2)}) exceeds max notional cap ($${maxNotionalUsd.toFixed(2)}). Pass --max-notional to raise the limit.`,
    );
  }
}

export interface LimitOrderOptions {
  symbol: string;
  side: OrderSide;
  size: string;
  price: string;
  timeInForce?: "GTC" | "IOC";
  postOnly?: boolean;
  reduceOnly?: boolean;
  clientOrderId?: string;
  maxNotionalUsd: number;
  live: boolean;
  testnet: boolean;
}

export async function executeLimitOrder(
  client: RestClient,
  opts: LimitOrderOptions,
): Promise<DryRunOrLiveResult<ExchangeResponse<unknown>>> {
  const resolved = await client.resolveAsset(opts.symbol);
  const mids = await client.getAllMids();
  const midPrice = mids[resolved.canonicalName];
  const estimatedNotionalUsd = Number(opts.size) * Number(opts.price);

  if (!Number.isFinite(estimatedNotionalUsd) || estimatedNotionalUsd <= 0) {
    throw new Error("Size and price must be positive numbers.");
  }
  checkNotionalLimit(estimatedNotionalUsd, opts.maxNotionalUsd, opts.reduceOnly);

  const req: SubmitLimitOrderRequest = {
    symbol: resolved.canonicalName,
    side: opts.side,
    size: opts.size,
    price: opts.price,
    timeInForce: opts.timeInForce,
    postOnly: opts.postOnly,
    reduceOnly: opts.reduceOnly,
    clientOrderId: opts.clientOrderId,
  };

  if (!opts.live) {
    return {
      dryRun: true,
      network: opts.testnet ? "testnet" : "mainnet",
      action: "limit",
      symbol: resolved.canonicalName,
      assetId: resolved.assetId,
      midPrice,
      estimatedNotionalUsd,
      request: req,
    };
  }

  const response = await client.submitLimitOrder(req);
  return {
    dryRun: false,
    network: opts.testnet ? "testnet" : "mainnet",
    action: "limit",
    symbol: resolved.canonicalName,
    assetId: resolved.assetId,
    midPrice,
    estimatedNotionalUsd,
    request: req,
    response,
  };
}

export interface MarketOrderOptions {
  symbol: string;
  side: OrderSide;
  size: string;
  maxSlippage?: number;
  reduceOnly?: boolean;
  clientOrderId?: string;
  maxNotionalUsd: number;
  live: boolean;
  testnet: boolean;
}

export async function executeMarketOrder(
  client: RestClient,
  opts: MarketOrderOptions,
): Promise<DryRunOrLiveResult<ExchangeResponse<unknown>>> {
  const resolved = await client.resolveAsset(opts.symbol);
  const mids = await client.getAllMids();
  const midPrice = mids[resolved.canonicalName];
  const refPrice = Number(midPrice ?? 0);
  const estimatedNotionalUsd =
    Number.isFinite(refPrice) && refPrice > 0 ? Number(opts.size) * refPrice : undefined;

  if (!Number.isFinite(Number(opts.size)) || Number(opts.size) <= 0) {
    throw new Error("Size must be a positive number.");
  }
  checkNotionalLimit(estimatedNotionalUsd, opts.maxNotionalUsd, opts.reduceOnly);

  const req: SubmitMarketOrderRequest = {
    symbol: resolved.canonicalName,
    side: opts.side,
    size: opts.size,
    maxSlippage: opts.maxSlippage,
    reduceOnly: opts.reduceOnly,
    clientOrderId: opts.clientOrderId,
  };

  if (!opts.live) {
    return {
      dryRun: true,
      network: opts.testnet ? "testnet" : "mainnet",
      action: "market",
      symbol: resolved.canonicalName,
      assetId: resolved.assetId,
      midPrice,
      estimatedNotionalUsd,
      request: req,
    };
  }

  const response = await client.submitMarketOrder(req);
  return {
    dryRun: false,
    network: opts.testnet ? "testnet" : "mainnet",
    action: "market",
    symbol: resolved.canonicalName,
    assetId: resolved.assetId,
    midPrice,
    estimatedNotionalUsd,
    request: req,
    response,
  };
}

export interface ClosePositionOptions {
  symbol: string;
  size?: string;
  maxSlippage?: number;
  clientOrderId?: string;
  live: boolean;
  testnet: boolean;
}

export async function executeMarketClose(
  client: RestClient,
  opts: ClosePositionOptions,
): Promise<DryRunOrLiveResult<ExchangeResponse<unknown>>> {
  const resolved = await client.resolveAsset(opts.symbol);
  const mids = await client.getAllMids();
  const midPrice = mids[resolved.canonicalName];

  const req: SubmitMarketCloseRequest = {
    symbol: resolved.canonicalName,
    size: opts.size,
    maxSlippage: opts.maxSlippage,
    clientOrderId: opts.clientOrderId,
  };

  if (!opts.live) {
    return {
      dryRun: true,
      network: opts.testnet ? "testnet" : "mainnet",
      action: "close",
      symbol: resolved.canonicalName,
      assetId: resolved.assetId,
      midPrice,
      request: req,
    };
  }

  const response = await client.submitMarketClose(req);
  return {
    dryRun: false,
    network: opts.testnet ? "testnet" : "mainnet",
    action: "close",
    symbol: resolved.canonicalName,
    assetId: resolved.assetId,
    midPrice,
    request: req,
    response,
  };
}

export interface CancelOptions {
  symbol: string;
  oid?: number;
  cloid?: string;
  live: boolean;
  testnet: boolean;
}

export async function executeCancel(
  client: RestClient,
  opts: CancelOptions,
): Promise<DryRunOrLiveResult<ExchangeResponse<unknown>>> {
  const resolved = await client.resolveAsset(opts.symbol);

  if (opts.cloid) {
    const req: CancelOrdersByClientOrderIdRequest = {
      cancels: [{ asset: resolved.canonicalName, cloid: opts.cloid }],
    };
    if (!opts.live) {
      return {
        dryRun: true,
        network: opts.testnet ? "testnet" : "mainnet",
        action: "cancel_cloid",
        symbol: resolved.canonicalName,
        assetId: resolved.assetId,
        request: req,
      };
    }
    const response = await client.cancelOrdersByClientOrderId(req);
    return {
      dryRun: false,
      network: opts.testnet ? "testnet" : "mainnet",
      action: "cancel_cloid",
      symbol: resolved.canonicalName,
      assetId: resolved.assetId,
      request: req,
      response,
    };
  }

  if (opts.oid === undefined || !Number.isInteger(opts.oid) || opts.oid <= 0) {
    throw new Error("Provide either --oid <orderId> or --cloid <0x...>.");
  }

  const req: CancelOrdersRequest = {
    cancels: [{ a: resolved.canonicalName, o: opts.oid }],
  };
  if (!opts.live) {
    return {
      dryRun: true,
      network: opts.testnet ? "testnet" : "mainnet",
      action: "cancel",
      symbol: resolved.canonicalName,
      assetId: resolved.assetId,
      request: req,
    };
  }

  const response = await client.cancelOrders(req);
  return {
    dryRun: false,
    network: opts.testnet ? "testnet" : "mainnet",
    action: "cancel",
    symbol: resolved.canonicalName,
    assetId: resolved.assetId,
    request: req,
    response,
  };
}

export async function executeCancelAll(
  client: RestClient,
  address: string,
  symbolFilter: string | undefined,
  live: boolean,
  testnet: boolean,
): Promise<DryRunOrLiveResult<ExchangeResponse<unknown>>> {
  const openOrders = await client.getFrontendOpenOrders({ user: address });
  const targetCoin = symbolFilter ? (await client.resolveAsset(symbolFilter)).canonicalName : undefined;
  const matching = targetCoin
    ? openOrders.filter((o) => o.coin === targetCoin)
    : openOrders;

  const req: CancelOrdersRequest = {
    cancels: matching.map((o) => ({ a: o.coin, o: o.oid })),
  };

  if (!live || matching.length === 0) {
    return {
      dryRun: !live,
      network: testnet ? "testnet" : "mainnet",
      action: "cancel-all",
      symbol: targetCoin,
      request: req,
    };
  }

  const response = await client.cancelOrders(req);
  return {
    dryRun: false,
    network: testnet ? "testnet" : "mainnet",
    action: "cancel-all",
    symbol: targetCoin,
    request: req,
    response,
  };
}

export async function executeUpdateLeverage(
  client: RestClient,
  symbol: string,
  leverage: number,
  isCross: boolean,
  live: boolean,
  testnet: boolean,
): Promise<DryRunOrLiveResult<ExchangeResponse>> {
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > 100) {
    throw new Error("Leverage must be an integer between 1 and 100.");
  }
  const resolved = await client.resolveAsset(symbol);
  const req: UpdateLeverageRequest = {
    asset: resolved.canonicalName,
    isCross,
    leverage,
  };

  if (!live) {
    return {
      dryRun: true,
      network: testnet ? "testnet" : "mainnet",
      action: "leverage",
      symbol: resolved.canonicalName,
      assetId: resolved.assetId,
      request: req,
    };
  }

  const response = await client.updateLeverage(req);
  return {
    dryRun: false,
    network: testnet ? "testnet" : "mainnet",
    action: "leverage",
    symbol: resolved.canonicalName,
    assetId: resolved.assetId,
    request: req,
    response,
  };
}

export interface ImbalanceOptions {
  depth?: number;
  bandsPct?: number[];
}

/** Fetch an L2 order book via the SDK and compute spread, depth, and imbalance metrics. */
export async function fetchOrderBookMetrics(
  client: RestClient,
  symbol: string,
  options: ImbalanceOptions = {},
): Promise<OrderBookMetrics> {
  const resolved: ResolvedAsset = await client.resolveAsset(symbol);
  const book: OrderBookResponse | null = await client.getOrderBook({
    coin: resolved.canonicalName,
  });
  if (!book) {
    throw new Error(`No order book returned for ${resolved.canonicalName}.`);
  }
  return { ...orderBookMetricsFromResponse(book, options), symbol: resolved.canonicalName };
}

/** Fetch every live perpetual market snapshot (mark, funding, open interest, volume) via the SDK. */
export async function fetchPerpSnapshots(client: RestClient): Promise<PerpSnapshot[]> {
  return buildPerpSnapshots(await client.getPerpAssetContexts());
}

export async function fetchFundingRanking(
  client: RestClient,
  options: FundingRankingOptions = {},
): Promise<FundingRanking> {
  return rankFunding(await fetchPerpSnapshots(client), options);
}

export async function fetchScreener(
  client: RestClient,
  options: ScreenerOptions = {},
): Promise<PerpSnapshot[]> {
  return screenPerps(await fetchPerpSnapshots(client), options);
}
