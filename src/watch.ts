import { appendFileSync, closeSync, openSync } from "node:fs";
import {
  RestClient,
  WebsocketClient,
  type DefaultLogger,
  type Trade,
  type WebsocketMessageEvent,
  type WebsocketSubscription,
} from "@siebly/hyperliquid-api";
import { describeError } from "./errors.js";
import { resolveSymbol } from "./symbols.js";

export class WatchInputError extends Error {}

export interface WatchOptions {
  symbols: string[];
  testnet?: boolean;
  /** Total watching time in seconds. 0 watches until stopped. */
  duration?: number;
  /** Seconds between periodic snapshots. */
  every?: number;
  depth?: number;
  /** Percentage change from the first mid price that triggers an alert. */
  alertPercent?: number;
  /** Minimum trade value in quote currency for a large-trade alert. */
  largeTrade?: number;
  output?: string;
  signal?: AbortSignal;
  onEvent: (event: WatchEvent) => void;
}

export interface WatchMarketSummary {
  symbol: string;
  coin: string;
  firstMid: number | null;
  lastMid: number | null;
  highMid: number | null;
  lowMid: number | null;
  changePercent: number | null;
  bestBid: number | null;
  bestAsk: number | null;
  spreadBps: number | null;
  bidValue: number;
  askValue: number;
  imbalance: number | null;
  trades: number;
  buyVolume: number;
  sellVolume: number;
  weightedAverageTradePrice: number | null;
  lastUpdate: string | null;
  stale: boolean;
}

type Network = "mainnet" | "testnet";

export type WatchEvent =
  | { type: "snapshot"; network: Network; time: string; markets: WatchMarketSummary[] }
  | {
      type: "price-alert";
      network: Network;
      time: string;
      symbol: string;
      direction: "above" | "below";
      firstMid: number;
      mid: number;
      changePercent: number;
    }
  | {
      type: "large-trade";
      network: Network;
      time: string;
      symbol: string;
      tradeId: number;
      side: "buy" | "sell";
      price: number;
      size: number;
      value: number;
    }
  | {
      type: "connection";
      network: Network;
      time: string;
      status: "reconnecting" | "reconnected" | "warning";
      detail: string | null;
    };

export interface WatchResult {
  network: Network;
  startedAt: string;
  endedAt: string;
  reason: "duration" | "stopped";
  reconnects: number;
  warnings: number;
  alerts: number;
  markets: WatchMarketSummary[];
}

interface State {
  symbol: string;
  coin: string;
  tradeInitialised: boolean;
  seen: Set<string>;
  firstMid: number | null;
  lastMid: number | null;
  highMid: number | null;
  lowMid: number | null;
  bestBid: number | null;
  bestAsk: number | null;
  bidValue: number;
  askValue: number;
  trades: number;
  buyVolume: number;
  sellVolume: number;
  tradeValue: number;
  lastUpdate: number | null;
  priceZone: "above" | "below" | "within";
}

function range(value: number, label: string, min: number, max: number, whole = false): number {
  if (!Number.isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value))) {
    throw new WatchInputError(label + " must be " + (whole ? "an integer" : "a number") + " from " + min + " to " + max + ".");
  }
  return value;
}

const silentLogger: DefaultLogger = { trace: () => {}, info: () => {}, error: () => {} };

/** Watch public Hyperliquid order books and trades over one managed WebSocket. */
export async function watchMarkets(options: WatchOptions): Promise<WatchResult> {
  const duration = range(options.duration ?? 0, "--duration", 0, 604800, true);
  const every = range(options.every ?? 5, "--every", 1, 3600, true);
  const depth = range(options.depth ?? 20, "--depth", 1, 20, true);
  const alertPercent = options.alertPercent === undefined
    ? undefined
    : range(options.alertPercent, "--alert-percent", 0.000001, 1000);
  const largeTrade = options.largeTrade === undefined
    ? undefined
    : range(options.largeTrade, "--large-trade", 0.000001, Number.MAX_SAFE_INTEGER);
  const testnet = options.testnet ?? false;
  const network: Network = testnet ? "testnet" : "mainnet";
  if (!options.symbols.length || options.symbols.length > 20) {
    throw new WatchInputError("--symbols must list between 1 and 20 markets.");
  }

  const rest = new RestClient({ testnet }, { timeout: 10_000 });
  const states = new Map<string, State>();
  for (const input of options.symbols) {
    let asset;
    try {
      asset = await resolveSymbol(rest, input);
    } catch (error) {
      throw new WatchInputError(describeError(error));
    }
    if (states.has(asset.canonicalName)) continue;
    states.set(asset.canonicalName, {
      symbol: input.trim(),
      coin: asset.canonicalName,
      tradeInitialised: false,
      seen: new Set(),
      firstMid: null,
      lastMid: null,
      highMid: null,
      lowMid: null,
      bestBid: null,
      bestAsk: null,
      bidValue: 0,
      askValue: 0,
      trades: 0,
      buyVolume: 0,
      sellVolume: 0,
      tradeValue: 0,
      lastUpdate: null,
      priceZone: "within",
    });
  }

  if (options.signal?.aborted) {
    const time = new Date().toISOString();
    return { network, startedAt: time, endedAt: time, reason: "stopped", reconnects: 0, warnings: 0, alerts: 0, markets: [] };
  }

  let file: number | undefined;
  if (options.output !== undefined) {
    if (!options.output.trim()) throw new WatchInputError("--output requires a file path.");
    try {
      file = openSync(options.output, "wx", 0o600);
    } catch (error) {
      throw new WatchInputError("Cannot create output file " + options.output + ": " + describeError(error));
    }
  }

  const startedAt = Date.now();
  let reconnects = 0;
  let warnings = 0;
  let alerts = 0;
  let reconnecting = false;

  const summary = (): WatchMarketSummary[] => [...states.values()].map((s) => ({
    symbol: s.symbol,
    coin: s.coin,
    firstMid: s.firstMid,
    lastMid: s.lastMid,
    highMid: s.highMid,
    lowMid: s.lowMid,
    changePercent:
      s.firstMid !== null && s.firstMid > 0 && s.lastMid !== null
        ? ((s.lastMid - s.firstMid) / s.firstMid) * 100
        : null,
    bestBid: s.bestBid,
    bestAsk: s.bestAsk,
    spreadBps:
      s.bestBid !== null && s.bestAsk !== null && s.lastMid
        ? ((s.bestAsk - s.bestBid) / s.lastMid) * 10_000
        : null,
    bidValue: s.bidValue,
    askValue: s.askValue,
    imbalance:
      s.bidValue + s.askValue > 0
        ? (s.bidValue - s.askValue) / (s.bidValue + s.askValue)
        : null,
    trades: s.trades,
    buyVolume: s.buyVolume,
    sellVolume: s.sellVolume,
    weightedAverageTradePrice:
      s.buyVolume + s.sellVolume > 0
        ? s.tradeValue / (s.buyVolume + s.sellVolume)
        : null,
    lastUpdate: s.lastUpdate === null ? null : new Date(s.lastUpdate).toISOString(),
    stale: reconnecting || s.lastUpdate === null || Date.now() - s.lastUpdate > 30_000,
  }));

  const ws = new WebsocketClient({ testnet }, silentLogger);
  try {
    const reason = await new Promise<WatchResult["reason"]>((resolve, reject) => {
      let finished = false;
      const clean = () => {
        finished = true;
        clearInterval(periodic);
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener("abort", stop);
      };
      const finish = (why: WatchResult["reason"]) => {
        if (finished) return;
        clean();
        resolve(why);
      };
      const fail = (error: unknown) => {
        if (finished) return;
        clean();
        reject(error instanceof Error ? error : new Error(describeError(error)));
      };
      const stop = () => finish("stopped");
      const emit = (event: WatchEvent) => {
        if (finished) return;
        try {
          if (event.type === "price-alert" || event.type === "large-trade") alerts++;
          if (file !== undefined) appendFileSync(file, JSON.stringify(event) + "\n");
          options.onEvent(event);
        } catch (error) {
          fail(error);
        }
      };
      const now = () => new Date().toISOString();

      const periodic = setInterval(() => {
        emit({ type: "snapshot", network, time: now(), markets: summary() });
      }, every * 1000);
      const timer = duration > 0 ? setTimeout(() => finish("duration"), duration * 1000) : undefined;

      const onTrades = (trades: Trade[]) => {
        const initial = new Set<State>();
        for (const trade of trades) {
          const state = states.get(trade.coin);
          if (!state) continue;
          const key = trade.time + ":" + trade.tid;
          if (!state.tradeInitialised || initial.has(state)) {
            initial.add(state);
            state.tradeInitialised = true;
          }
          if (state.seen.has(key)) continue;
          state.seen.add(key);
          if (state.seen.size > 5000) {
            const oldest = state.seen.values().next().value;
            if (oldest !== undefined) state.seen.delete(oldest);
          }
          // The first trades message contains history from before the watch started.
          if (initial.has(state)) continue;
          const price = Number(trade.px);
          const size = Number(trade.sz);
          state.trades++;
          state.tradeValue += price * size;
          if (trade.side === "B") state.buyVolume += size;
          else state.sellVolume += size;
          state.lastUpdate = Date.now();
          if (largeTrade !== undefined && price * size >= largeTrade) {
            emit({
              type: "large-trade",
              network,
              time: new Date(trade.time).toISOString(),
              symbol: state.symbol,
              tradeId: trade.tid,
              side: trade.side === "B" ? "buy" : "sell",
              price,
              size,
              value: price * size,
            });
          }
        }
      };

      ws.on("message", (event: WebsocketMessageEvent) => {
        if (finished) return;
        if (event.channel === "l2Book") {
          const state = states.get(event.data.coin);
          if (!state) return;
          const [bids, asks] = event.data.levels;
          state.bestBid = bids[0] ? Number(bids[0].px) : null;
          state.bestAsk = asks[0] ? Number(asks[0].px) : null;
          state.bidValue = bids.slice(0, depth).reduce((sum, level) => sum + Number(level.px) * Number(level.sz), 0);
          state.askValue = asks.slice(0, depth).reduce((sum, level) => sum + Number(level.px) * Number(level.sz), 0);
          state.lastUpdate = Date.now();
          if (state.bestBid === null || state.bestAsk === null) return;
          const mid = (state.bestBid + state.bestAsk) / 2;
          state.firstMid ??= mid;
          state.lastMid = mid;
          state.highMid = state.highMid === null ? mid : Math.max(state.highMid, mid);
          state.lowMid = state.lowMid === null ? mid : Math.min(state.lowMid, mid);
          if (alertPercent !== undefined && state.firstMid > 0) {
            const change = ((mid - state.firstMid) / state.firstMid) * 100;
            const zone = change >= alertPercent ? "above" : change <= -alertPercent ? "below" : "within";
            if (zone !== state.priceZone) {
              state.priceZone = zone;
              if (zone !== "within") {
                emit({
                  type: "price-alert",
                  network,
                  time: now(),
                  symbol: state.symbol,
                  direction: zone,
                  firstMid: state.firstMid,
                  mid,
                  changePercent: change,
                });
              }
            }
          }
        } else if (event.channel === "trades") {
          onTrades(event.data);
        }
      });
      ws.on("exception", (error: unknown) => {
        warnings++;
        emit({ type: "connection", network, time: now(), status: "warning", detail: describeError(error) });
      });
      ws.on("reconnecting", () => {
        reconnecting = true;
        emit({ type: "connection", network, time: now(), status: "reconnecting", detail: null });
      });
      ws.on("reconnected", () => {
        reconnecting = false;
        reconnects++;
        // Trades sent after reconnecting may replay history; use the first batch as a new baseline.
        for (const state of states.values()) state.tradeInitialised = false;
        emit({ type: "connection", network, time: now(), status: "reconnected", detail: null });
      });

      options.signal?.addEventListener("abort", stop, { once: true });
      if (options.signal?.aborted) {
        stop();
        return;
      }
      const topics: WebsocketSubscription[] = [];
      for (const coin of states.keys()) {
        topics.push({ type: "l2Book", coin });
        topics.push({ type: "trades", coin });
      }
      ws.subscribe(topics).catch(fail);
    });

    const result: WatchResult = {
      network,
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date().toISOString(),
      reason,
      reconnects,
      warnings,
      alerts,
      markets: summary(),
    };
    if (file !== undefined) appendFileSync(file, JSON.stringify({ type: "summary", ...result }) + "\n");
    return result;
  } finally {
    ws.closeAll();
    if (file !== undefined) closeSync(file);
  }
}
