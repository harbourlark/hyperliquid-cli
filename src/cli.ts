#!/usr/bin/env node
import { describeError } from "./errors.js";
import { RestClient, type OrderSide } from "@siebly/hyperliquid-api";
import { fetchVwap, parseVwapOptions, planVwap, vwapToCsv, VwapInputError } from "./vwap.js";
import { resolveSymbol as resolveVwapSymbol } from "./symbols.js";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { fetchWalletPortfolio, normaliseWalletAddress, PortfolioInputError, walletPortfolioToCsv, type WalletPortfolio } from "./portfolio.js";
import { createWalletSnapshotReader } from "./portfolio-stream.js";
import { compareWalletPortfolios, formatWalletPortfolio, parseWalletPortfolio, walletComparisonToCsv, type WalletPortfolioComparison } from "./portfolio-output.js";
import {
  HistoryInputError,
  fetchCandles,
  fetchFundingHistory,
  historyToCsv,
  parseCandleInterval,
  resolveHistoryRange,
  type CandleHistory,
  type CandleInterval,
  type FundingHistoryResult,
} from "./history.js";
import { createClient, requirePrivateKey, resolveReadAddress } from "./client.js";
import { fetchLedger, ledgerToCsv, LedgerInputError, parseLedgerRange, summariseLedger, type LedgerReport } from "./ledger.js";
import { watchMarkets, WatchInputError, type WatchEvent, type WatchMarketSummary } from "./watch.js";
import {
  executeCancel,
  executeCancelAll,
  executeLimitOrder,
  executeMarketClose,
  executeMarketOrder,
  executeUpdateLeverage,
  fetchAccount,
  fetchFills,
  fetchFundingRanking,
  fetchMarkets,
  fetchOrderBookMetrics,
  fetchScreener,
  fetchMids,
  fetchOpenOrders,
  fetchOrderBook,
} from "./commands.js";
import { formatNum, formatPrice, formatUsd, renderTable } from "./format.js";
import {
  fetchAccountMargin,
  fetchMarginReport,
  MarginInputError,
  parseMarginNumber,
  validateMarginOptions,
} from "./margin.js";
import { accountMarginRows, marginReportRows, marginToCsv, type MarginCsvRow } from "./margin-output.js";
import { fetchTwapHistory, fetchTwapFills, twapToCsv, TwapInputError } from "./twap.js";
import { fetchOrderHistory, fetchOrderStatus, orderHistoryToCsv, OrderHistoryInputError } from "./order-history.js";

import {
  AccountHistoryInputError, accountHistoryToCsv, fetchAccountPerformance, fetchFundingPayments,
  isAccountPeriod, parseFundingPaymentsRange,
  type AccountPerformanceReport, type AccountPeriod, type FundingPaymentDirection,
  type FundingPaymentGroup, type FundingPaymentsReport,
} from "./account-history.js";
import { fetchMarketDiscovery, discoveryToCsv, isDiscoverSort, DiscoverInputError } from "./discover.js";

const VERSION = "0.2.0";

const HELP = `hyperliquid-cli v${VERSION}
TypeScript CLI for Hyperliquid perpetuals powered by @siebly/hyperliquid-api.

USAGE
  hyperliquid-cli <command> [args] [flags]

PUBLIC MARKET COMMANDS (no key required)
  mids [--symbols BTC,ETH,SOL] [--limit 25]
  book <SYMBOL> [--depth 10]
  markets [--sort volume|oi|funding] [--limit 20]
  margin <SYMBOL> [--notional 1000 | --size SIZE] [--leverage N] [--json | --csv] [--output FILE]
  margin-account [--address 0x...] [--dexes main,xyz] [--json | --csv] [--output FILE]
  order-history [--address 0x...] [--symbols BTC,ETH] [--status open,filled,cancelled,rejected] [--side buy|sell] [--hours 24 | --start DATE] [--end DATE] [--limit 50] [--oldest-first] [--json | --csv] [--output FILE]
  twap-history [--address 0x...] [--symbols BTC,ETH] [--status active,finished,stopped,terminated,error] [--side buy|sell] [--twap-id 123] [--hours 24 | --start DATE] [--end DATE] [--limit 50] [--oldest-first] [--json | --csv] [--output FILE]
  twap-fills [--address 0x...] [--symbols BTC,ETH] [--side buy|sell] [--twap-id 123] [--hours 168 | --start DATE] [--end DATE] [--limit 50] [--oldest-first] [--json | --csv] [--output FILE]
  discover [--category stocks,commodities] [--search TEXT] [--dexes main,xyz] [--sort volume|oi|change|funding|symbol] [--min-volume 0] [--limit 50] [--summary] [--json | --csv] [--output FILE]
  account-performance [--address 0x...,0x...] [--subaccounts] [--period day,week,month,all-time] [--scope combined|perpetuals|both] [--series] [--json | --csv] [--output FILE]
  funding-payments [--address 0x...,0x...] [--subaccounts] [--symbols BTC,ETH] [--direction received|paid] [--hours 168 | --start DATE] [--end DATE] [--group market|day|month|account] [--summary] [--max-pages 30] [--limit 30] [--json | --csv] [--output FILE]
  order-status <ORDER_ID|CLIENT_ORDER_ID> [--address 0x...] [--json | --csv] [--output FILE]

MARKET INTELLIGENCE COMMANDS (no key required, v0.2.0)
  vwap [SYMBOL] [--symbols BTC,ETH,HYPE/USDC] [--modes daily,weekly,monthly,anchored,rolling|all] [--interval 15m] [--periods 3] [--anchor DATE] [--window 20] [--count 100] [--bands 1,2] [--source typical|close|ohlc4] [--end DATE] [--summary | --series] [--json | --csv] [--output FILE]
  imbalance <SYMBOL> [--depth 20] [--bands 0.1,0.5,1]
  funding [--side both|positive|negative] [--limit 20] [--min-volume 0] [--min-annualised 0]
  screener [--sort volume|oi|turnover|change|funding|premium] [--limit 20] [--min-volume 0] [--min-oi 0] [--min-change 0]

LIVE STREAMING COMMAND (no key required)
  watch [--symbols BTC,ETH,SOL] [--every 5] [--duration 0] [--depth 20] [--alert-percent 1] [--large-trade 100000] [--output FILE]

HISTORICAL DATA COMMANDS (no key required)
  candles <SYMBOL> [--interval 1h] [--hours 24 | --start DATE] [--end DATE] [--json | --csv] [--output FILE]
  funding-history <SYMBOL> [--hours 168 | --start DATE] [--end DATE] [--json | --csv] [--output FILE]

ACCOUNT COMMANDS (requires --address 0x... or HYPERLIQUID_ACCOUNT_ADDRESS)
  account [--address 0x...]
  ledger [--address 0xA,0xB] [--subaccounts [--consolidate]] [--hours 720 | --start DATE] [--end DATE] [--type deposit,withdraw] [--token USDC] [--direction in,out] [--counterparty 0x...] [--min-amount 10] [--group type|day|month|account|token] [--limit 30] [--max-pages 30] [--json | --csv] [--output FILE]
  portfolio [--address 0x...] [--subaccounts] [--orders] [--dexes xyz,flx | --rest] [--compare FILE] [--json | --csv] [--output FILE]
  orders [--address 0x...]
  fills [--address 0x...] [--limit 20]

ORDER & LEVERAGE COMMANDS (dry-run by default; pass --live to sign & submit)
  limit <SYMBOL> <buy|sell> <SIZE> <PRICE> [--tif GTC|IOC] [--post-only] [--reduce-only] [--cloid 0x...] [--max-notional 1000] [--live]
  market <SYMBOL> <buy|sell> <SIZE> [--slippage 0.01] [--reduce-only] [--cloid 0x...] [--max-notional 1000] [--live]
  close <SYMBOL> [--size <SIZE>] [--slippage 0.01] [--cloid 0x...] [--live]
  cancel <SYMBOL> --oid <ID> | --cloid <0x...> [--live]
  cancel-all [--symbol <SYMBOL>] [--address 0x...] [--live]
  leverage <SYMBOL> <1..100> [--isolated] [--live]

GLOBAL FLAGS
  --testnet   Target Hyperliquid testnet instead of mainnet
  --json      Print machine-readable JSON output
  --help      Show this help message
  --version   Show CLI version
`;

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | boolean>;
}

const VALUE_FLAGS = new Set(["modes", "periods", "anchor", "window", "count", "source","period", "scope",
  "category",
  "search",
  "twap-id",
  "status",
  "notional",
  "leverage",
  "type",
  "token",
  "direction",
  "counterparty",
  "min-amount",
  "group",
  "max-pages",
  "dexes",
  "compare",
  "symbols",
  "limit",
  "depth",
  "sort",
  "address",
  "tif",
  "cloid",
  "max-notional",
  "slippage",
  "size",
  "oid",
  "symbol",
  "bands",
  "side",
  "min-volume",
  "min-oi",
  "min-annualised",
  "min-change",
  "interval",
  "hours",
  "start",
  "end",
  "output",
  "every",
  "duration",
  "alert-percent",
  "large-trade",
]);

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      flags.set("help", true);
      continue;
    }
    if (arg === "-v" || arg === "--version") {
      flags.set("version", true);
      continue;
    }
    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        flags.set(arg.slice(2, eqIdx), arg.slice(eqIdx + 1));
      } else {
        const key = arg.slice(2);
        if (VALUE_FLAGS.has(key) && i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
          flags.set(key, argv[++i]);
        } else {
          flags.set(key, true);
        }
      }
      continue;
    }
    positionals.push(arg);
  }
  return { positionals, flags };
}

function getStringFlag(flags: Map<string, string | boolean>, key: string): string | undefined {
  const v = flags.get(key);
  return typeof v === "string" ? v : undefined;
}

function getNumberFlag(flags: Map<string, string | boolean>, key: string, fallback: number): number {
  const raw = getStringFlag(flags, key);
  if (raw === undefined) return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value for --${key}: ${raw}`);
  }
  return num;
}

const BOOLEAN_FLAGS = new Set(["series",
  "summary",
  "oldest-first",
  "help",
  "version",
  "json",
  "testnet",
  "live",
  "post-only",
  "reduce-only",
  "isolated",
  "csv",
  "subaccounts",
  "orders",
  "rest",
  "consolidate",
]);

const COMMAND_FLAGS: Record<string, readonly string[]> = {
  vwap: ["symbols", "modes", "interval", "periods", "anchor", "window", "count", "bands", "source", "end", "summary", "series", "output"],
  "account-performance": ["address", "period", "scope", "output"],
  "funding-payments": ["address", "hours", "start", "end", "symbols", "direction", "group", "max-pages", "limit", "output"],
  discover: ["category", "search", "dexes", "sort", "min-volume", "limit", "summary", "output"],
  "twap-history": ["address", "symbols", "status", "side", "twap-id", "hours", "start", "end", "limit", "oldest-first", "output"],
  "twap-fills": ["address", "symbols", "side", "twap-id", "hours", "start", "end", "limit", "oldest-first", "output"],
  "order-history": ["address", "symbols", "status", "side", "hours", "start", "end", "limit", "oldest-first", "output"],
  "order-status": ["address", "output"],
  margin: ["notional", "size", "leverage", "output"],
  "margin-account": ["address", "dexes", "output"],
  ledger: ["address", "hours", "start", "end", "type", "token", "direction", "counterparty", "min-amount", "group", "limit", "max-pages", "output"],
  watch: ["symbols", "every", "duration", "depth", "alert-percent", "large-trade", "output"],
  imbalance: ["depth", "bands"],
  funding: ["side", "limit", "min-volume", "min-annualised"],
  screener: ["sort", "limit", "min-volume", "min-oi", "min-change"],
  candles: ["interval", "hours", "start", "end", "output"],
  "funding-history": ["hours", "start", "end", "output"],
  portfolio: ["address", "dexes", "compare", "output"],
};

/** Exit code 2 marks invalid usage or input; exit code 1 marks runtime or network failures. */
class UsageError extends Error {}

function parseSide(raw: string | undefined): OrderSide {
  const lower = raw?.toLowerCase();
  if (lower === "buy" || lower === "sell") return lower;
  throw new Error(`Order side must be "buy" or "sell" (received: ${raw ?? "none"}).`);
}

function parsePositiveInt(raw: string, label: string, max: number): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > max) {
    throw new UsageError(`${label} must be an integer between 1 and ${max} (received: ${raw}).`);
  }
  return num;
}

function getIntFlag(
  flags: Map<string, string | boolean>,
  key: string,
  fallback: number,
  max: number,
): number {
  const v = flags.get(key);
  if (v === undefined) return fallback;
  if (typeof v !== "string") throw new UsageError(`--${key} requires a numeric value.`);
  return parsePositiveInt(v, `--${key}`, max);
}

function getNonNegativeFlag(
  flags: Map<string, string | boolean>,
  key: string,
  fallback: number,
): number {
  const v = flags.get(key);
  if (v === undefined) return fallback;
  if (typeof v !== "string" || v.trim() === "") throw new UsageError(`--${key} requires a numeric value.`);
  const num = Number(v);
  if (!Number.isFinite(num) || num < 0) {
    throw new UsageError(`--${key} must be a non-negative number (received: ${v}).`);
  }
  return num;
}

function validateNewCommandArgs(
  command: string,
  positionals: string[],
  flags: Map<string, string | boolean>,
): void {
  const allowed = COMMAND_FLAGS[command];
  if (!allowed) return;
  for (const [key, value] of flags) {
    if (BOOLEAN_FLAGS.has(key)) {
      if (value !== true) throw new UsageError(`--${key} does not take a value.`);
      continue;
    }
    if (!allowed.includes(key)) {
      throw new UsageError(`Unknown flag --${key} for "${command}". Run "hyperliquid-cli --help" for usage.`);
    }
    if (value === true) throw new UsageError(`--${key} requires a value.`);
  }
  if (flags.has("csv") && command !== "vwap" && command !== "account-performance" && command !== "funding-payments" && command !== "discover" && command !== "twap-history" && command !== "twap-fills" && command !== "order-history" && command !== "order-status" && command !== "candles" && command !== "funding-history" && command !== "portfolio" && command !== "ledger" && command !== "margin" && command !== "margin-account") {
      throw new UsageError('--csv is only supported by "candles", "funding-history", "portfolio", "ledger", "margin", "margin-account", "order-history", "order-status", "twap-history", "twap-fills", "discover", "account-performance" and "funding-payments".');
  }
  const maxPositionals = command === "vwap" ? 2 : command === "order-status" || command === "margin" || command === "imbalance" || command === "candles" || command === "funding-history" ? 2 : 1;
  if (positionals.length > maxPositionals) {
    throw new UsageError(`Unexpected argument "${positionals[maxPositionals]}" for "${command}".`);
  }
}

function parseBands(raw: string | undefined): number[] {
  if (raw === undefined) return [0.1, 0.5, 1];
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 10) {
    throw new UsageError("--bands must list between 1 and 10 comma-separated percentages.");
  }
  return parts.map((p) => {
    const num = Number(p);
    if (!Number.isFinite(num) || num <= 0 || num > 50) {
      throw new UsageError(`--bands values must be percentages above 0 and at most 50 (received: ${p}).`);
    }
    return num;
  });
}

function fmtSignedPct(value: number | null, decimals = 4): string {
  if (value === null || !Number.isFinite(value)) return "-";
  return `${value >= 0 ? "+" : ""}${value.toFixed(decimals)}%`;
}

function fmtImbalance(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "-";
  return `${value >= 0 ? "+" : ""}${value.toFixed(3)}`;
}

function watchTable(markets: WatchMarketSummary[]): string {
  return renderTable(
    ["SYMBOL", "MID", "CHANGE", "SPREAD", "IMBALANCE", "TRADES", "STATUS"],
    markets.map((m) => [
      m.symbol,
      m.lastMid === null ? "-" : formatPrice(m.lastMid),
      fmtSignedPct(m.changePercent, 3),
      m.spreadBps === null ? "-" : m.spreadBps.toFixed(2) + " bps",
      fmtImbalance(m.imbalance),
      String(m.trades),
      m.stale ? "stale" : "live",
    ]),
  );
}

async function main(): Promise<void> {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  if (flags.get("version")) {
    console.log(VERSION);
    return;
  }
  const command = positionals[0];
  if (!command || flags.get("help")) {
    console.log(HELP);
    return;
  }

  const testnet =
    Boolean(flags.get("testnet")) ||
    process.env.HYPERLIQUID_TESTNET?.toLowerCase() === "true";
  const asJson = Boolean(flags.get("json"));
  const live = Boolean(flags.get("live"));
  const defaultMaxNotional = Number(process.env.MAX_NOTIONAL_USD ?? "1000");

  validateNewCommandArgs(command, positionals, flags);

  if (command === "watch") {
    if (flags.has("live")) throw new UsageError('The "watch" command is read-only and does not support --live.');
    const numeric = (key: string): number | undefined => {
      const raw = getStringFlag(flags, key);
      if (raw === undefined) return undefined;
      if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) throw new UsageError("--" + key + " requires a non-negative number.");
      return Number(raw);
    };
    const symbols = (getStringFlag(flags, "symbols") ?? "BTC,ETH,SOL").split(",").map((symbol) => symbol.trim());
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    try {
      const result = await watchMarkets({
        symbols,
        testnet,
        duration: numeric("duration"),
        every: numeric("every"),
        depth: numeric("depth"),
        alertPercent: numeric("alert-percent"),
        largeTrade: numeric("large-trade"),
        output: getStringFlag(flags, "output"),
        signal: controller.signal,
        onEvent: (event: WatchEvent) => {
          if (asJson) {
            console.log(JSON.stringify(event));
          } else if (event.type === "snapshot") {
            console.log(event.time + " (" + event.network + ")\n" + watchTable(event.markets) + "\n");
          } else if (event.type === "price-alert") {
            console.log(event.time + " Price alert: " + event.symbol + " moved " + fmtSignedPct(event.changePercent, 3) + " to " + formatPrice(event.mid));
          } else if (event.type === "large-trade") {
            console.log(event.time + " Large trade: " + event.symbol + " " + event.side + " " + formatNum(event.size, 6) + " at " + formatPrice(event.price) + " (value " + formatNum(event.value, 2) + ")");
          } else {
            console.error("WebSocket " + event.status + (event.detail ? ": " + event.detail : ""));
          }
        },
      });
      if (asJson) console.log(JSON.stringify({ type: "summary", ...result }));
      else console.log("Watch finished\n" + watchTable(result.markets));
      if (result.reason === "duration" && result.markets.every((market) => market.lastUpdate === null)) {
        console.error("No market data received. Check the selected network and symbols.");
        process.exitCode = 1;
      }
    } catch (error) {
      if (error instanceof WatchInputError) throw new UsageError(error.message);
      throw error;
    } finally {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    }
    return;
  }


  if (command === "account-performance" || command === "funding-payments") {
    try {
      const performanceFlags = ["help", "version", "json", "csv", "testnet", "subaccounts", "series", "address", "period", "scope", "output"];
      const paymentFlags = ["help", "version", "json", "csv", "testnet", "subaccounts", "summary", "address", "hours", "start", "end", "symbols", "direction", "group", "max-pages", "limit", "output"];
      const allowed = command === "account-performance" ? performanceFlags : paymentFlags;
      for (const key of flags.keys()) {
        if (!allowed.includes(key)) throw new UsageError('Unsupported flag --' + key + ' for "' + command + '". This command is read-only.');
      }
      if (positionals.length > 1) throw new UsageError('Unexpected argument "' + positionals[1] + '" for "' + command + '".');
      const asCsv = flags.has("csv");
      if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");
      const list = (key: string): string[] | undefined => {
        const raw = getStringFlag(flags, key);
        if (raw === undefined) return undefined;
        const items = raw.split(",").map((v) => v.trim());
        if (items.some((v) => !v)) throw new UsageError("--" + key + " must contain non-empty comma-separated values.");
        return items;
      };
      const configured = process.env.HYPERLIQUID_ACCOUNT_ADDRESS?.trim();
      const addresses = list("address") ?? (configured ? [configured] : undefined);
      if (!addresses) throw new UsageError("Provide --address 0x... or set HYPERLIQUID_ACCOUNT_ADDRESS.");
      for (const address of addresses) {
        try {
          normaliseWalletAddress(address);
        } catch {
          throw new UsageError("Invalid Hyperliquid address: " + address);
        }
      }
      const destination = getStringFlag(flags, "output");
      if (destination !== undefined) {
        if (!destination.trim()) throw new UsageError("--output requires a file path.");
        try {
          await lstat(destination);
          throw new UsageError("Output file already exists: " + destination + ". Choose another path or remove the existing file first.");
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        }
      }
      const publicClient = new RestClient({ testnet });
      let report: AccountPerformanceReport | FundingPaymentsReport;
      let content: string;
      if (command === "account-performance") {
        const periods = list("period");
        const selected: AccountPeriod[] = [];
        for (const period of periods ?? []) {
          if (!isAccountPeriod(period)) throw new UsageError("--period must be a comma-separated list of day, week, month, all-time.");
          selected.push(period);
        }
        const scope = getStringFlag(flags, "scope") ?? "combined";
        if (scope !== "combined" && scope !== "perpetuals" && scope !== "both") {
          throw new UsageError("--scope must be combined, perpetuals or both.");
        }
        const result = await fetchAccountPerformance(publicClient, {
          addresses,
          includeSubaccounts: flags.has("subaccounts"),
          periods: periods ? selected : undefined,
          scopes: scope === "both" ? ["combined", "perpetuals"] : [scope],
        });
        report = result;
        const series = flags.has("series");
        const n = (value: number | null): string => value === null ? "-" : formatNum(value);
        if (asJson) {
          const { series: points, ...summary } = result;
          content = JSON.stringify(series ? result : summary, null, 2);
        } else if (asCsv) {
          content = series
            ? accountHistoryToCsv(result.series, ["account", "period", "scope", "time", "accountValue", "pnl"])
            : accountHistoryToCsv(result.summaries, ["account", "period", "scope", "startTime", "endTime", "startValue", "endValue", "minValue", "maxValue", "valueChange", "pnl", "maxPnlDrawdown", "drawdownPeakTime", "drawdownTroughTime", "volume"]);
        } else if (series) {
          content = renderTable(
            ["ACCOUNT", "PERIOD", "SCOPE", "TIME (UTC)", "ACCOUNT VALUE", "PNL"],
            result.series.map((r) => [r.account, r.period, r.scope, r.time, n(r.accountValue), n(r.pnl)]),
          );
        } else {
          content = renderTable(
            ["ACCOUNT", "PERIOD", "SCOPE", "START VALUE", "END VALUE", "VALUE CHANGE", "PNL", "MAX PNL DRAWDOWN", "VOLUME"],
            result.summaries.map((r) => [r.account, r.period, r.scope, n(r.startValue), n(r.endValue), n(r.valueChange), n(r.pnl), n(r.maxPnlDrawdown), n(r.volume)]),
          );
          if (result.accounts.length > 1) {
            content += "\n\nTotals across accounts\n" + renderTable(
              ["PERIOD", "SCOPE", "ACCOUNTS", "START VALUE", "END VALUE", "VALUE CHANGE", "PNL", "VOLUME"],
              result.totals.map((r) => [r.period, r.scope, String(r.accounts), n(r.startValue), n(r.endValue), n(r.valueChange), n(r.pnl), n(r.volume)]),
            );
          }
        }
      } else {
        const range = parseFundingPaymentsRange(
          flags.has("hours") ? getIntFlag(flags, "hours", 168, 87600) : undefined,
          getStringFlag(flags, "start"),
          getStringFlag(flags, "end"),
        );
        const group = getStringFlag(flags, "group");
        const groups: readonly string[] = ["market", "day", "month", "account"];
        if (group !== undefined && !groups.includes(group)) throw new UsageError("--group must be market, day, month or account.");
        const direction = getStringFlag(flags, "direction");
        if (direction !== undefined && direction !== "received" && direction !== "paid") {
          throw new UsageError("--direction must be received or paid.");
        }
        const limit = getIntFlag(flags, "limit", 30, 100_000);
        const summary = flags.has("summary") || group !== undefined;
        if (summary && flags.has("limit")) throw new UsageError("--limit cannot be used with grouped funding summaries.");
        const result = await fetchFundingPayments(publicClient, {
          addresses, ...range,
          includeSubaccounts: flags.has("subaccounts"),
          symbols: list("symbols"),
          direction: direction as FundingPaymentDirection | undefined,
          group: (group ?? "market") as FundingPaymentGroup,
          maxPages: getIntFlag(flags, "max-pages", 30, 1000),
        });
        report = result;
        if (asJson) {
          const { entries: _entries, ...rest } = result;
          content = JSON.stringify(summary ? rest : result, null, 2);
        } else if (asCsv) {
          content = summary
            ? accountHistoryToCsv(result.summary, ["group", "count", "received", "paid", "net"])
            : accountHistoryToCsv(result.entries, ["account", "time", "symbol", "positionSize", "fundingRate", "amount", "samples"]);
        } else {
          const summaryTable = renderTable(
            [result.groupBy.toUpperCase(), "PAYMENTS", "RECEIVED (USDC)", "PAID (USDC)", "NET (USDC)"],
            [...result.summary, result.total].map((r) => [r.group, String(r.count), r.received, r.paid, r.net]),
          );
          if (summary) {
            content = summaryTable;
          } else {
            const shown = destination !== undefined && !flags.has("limit") ? result.entries : result.entries.slice(-limit);
            if (shown.length < result.count) {
              console.error("Showing the latest " + shown.length + " of " + result.count + " funding payments. Use --json, --csv, --limit or --output for more.");
            }
            content = renderTable(
              ["TIME (UTC)", "ACCOUNT", "SYMBOL", "POSITION SIZE", "FUNDING RATE", "AMOUNT (USDC)"],
              shown.map((r) => [r.time, r.account, r.symbol, r.positionSize, r.fundingRate, r.amount]),
            ) + "\n\n" + summaryTable;
          }
        }
      }
      for (const warning of report.warnings) console.error("Warning: " + warning);
      if (!report.complete) process.exitCode = 1;
      const normalisedContent = content.endsWith("\n") ? content : content + "\n";
      if (destination !== undefined) {
        try {
          await writeFile(destination, normalisedContent, { encoding: "utf8", flag: "wx", mode: 0o600 });
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "EEXIST") {
            throw new UsageError("Output file already exists: " + destination + ". Choose another path or remove the existing file first.");
          }
          throw error;
        }
      } else {
        process.stdout.write(normalisedContent);
      }
    } catch (error) {
      if (error instanceof AccountHistoryInputError) throw new UsageError(error.message);
      throw error;
    }
    return;
  }

  const client = createClient({ testnet });

  switch (command) {
    case "vwap": {
      try {
        if (flags.has("live")) throw new UsageError('"vwap" is read-only and does not support --live.');
        const asCsv = flags.has("csv");
        if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");
        if (positionals[1] !== undefined && flags.has("symbols")) {
          throw new UsageError("Use either a positional symbol or --symbols, not both.");
        }
        if (flags.has("summary") && flags.has("series")) {
          throw new UsageError("Use either --summary or --series, not both.");
        }
        const options = parseVwapOptions(
          (name) => getStringFlag(flags, name),
          [positionals[1] ?? "BTC"],
        );
        planVwap(options);
        const publicClient = new RestClient({ testnet });
        const report = await fetchVwap(
          publicClient,
          async (symbol) => (await resolveVwapSymbol(publicClient, symbol)).canonicalName,
          options,
        );
        for (const warning of report.warnings) console.error("Warning: " + warning);
        if (report.markets.every((m) => m.status === "error")) process.exitCode = 1;
        else if (report.warnings.length) process.exitCode = 2;
        const series = flags.has("series");
        const price = (v: number | null): string => v === null ? "-" : formatPrice(v);
        let output: string;
        if (asJson) {
          output = JSON.stringify(series ? report : {
            ...report,
            markets: report.markets.map((m) => ({
              ...m,
              series: m.series.map(({ points, ...rest }) => ({ ...rest, pointCount: points.length })),
            })),
          }, null, 2);
        } else if (asCsv) {
          output = vwapToCsv(report, flags.has("summary"));
        } else if (series || flags.has("summary")) {
          const summary = flags.has("summary");
          output = renderTable(
            ["SYMBOL", "MODE", "START (UTC)", "CANDLE (UTC)", "CLOSE", "VWAP", "DEVIATION", "CROSS", "MISSING"],
            report.markets.flatMap((m) => m.series.flatMap((s) =>
              (summary ? (s.mode === "rolling" ? (s.latest ? [s.latest] : []) : s.periods) : s.points)
                .map((p) => [
                  (m.symbol.startsWith("@") && m.symbol !== m.requestedSymbol ? m.requestedSymbol + " (" + m.symbol + ")" : m.symbol), s.mode, p.periodStart, p.time, price(p.close), price(p.vwap),
                  price(p.standardDeviation), p.cross ?? "-", String(p.missingCandles),
                ]))),
          );
        } else {
          output = "VWAP, " + report.interval + " candles, ending " + report.endTime + String.fromCharCode(10) + renderTable(
            ["SYMBOL", "MODE", "CANDLE (UTC)", "CLOSE", "VWAP", "DISTANCE", "BANDS", "LAST CROSS"],
            report.markets.flatMap((m) => m.series.map((s) => {
              const p = s.latest;
              const cross = s.crosses.at(-1);
              return [
                (m.symbol.startsWith("@") && m.symbol !== m.requestedSymbol ? m.requestedSymbol + " (" + m.symbol + ")" : m.symbol), s.mode, p?.time ?? "-", price(p?.close ?? null), price(p?.vwap ?? null),
                p?.distancePercent == null ? "-" : p.distancePercent.toFixed(2) + "%",
                p ? p.bands.map((b) => b.multiplier + ": " + price(b.lower) + " / " + price(b.upper)).join("; ") : "-",
                cross ? cross.direction + " " + cross.time : "-",
              ];
            })),
          );
        }
        const destination = getStringFlag(flags, "output");
        if (destination) await writeFile(destination, output + String.fromCharCode(10), { flag: "wx", mode: 0o600 });
        else console.log(output.trimEnd());
      } catch (error) {
        if (error instanceof VwapInputError) throw new UsageError(error.message);
        throw error;
      }
      return;
    }
    case "discover": {
      try {
        if (flags.has("live")) throw new UsageError('"discover" is read-only and does not support --live.');
        const asCsv = flags.has("csv");
        if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");
        const sort = (getStringFlag(flags, "sort") ?? "volume").toLowerCase();
        if (!isDiscoverSort(sort)) throw new UsageError("--sort must be one of volume, oi, change, funding, symbol.");
        const rawDexes = getStringFlag(flags, "dexes");
        const result = await fetchMarketDiscovery(new RestClient({ testnet }), {
          category: getStringFlag(flags, "category"),
          search: getStringFlag(flags, "search"),
          dexes: rawDexes === undefined ? undefined : rawDexes.split(",").map((d) => d.trim()),
          sort,
          minVolume: getNonNegativeFlag(flags, "min-volume", 0),
          limit: getIntFlag(flags, "limit", 50, 10000),
        });
        for (const warning of result.warnings) console.error("Warning: " + warning);
        if (result.warnings.some((w) => !w.startsWith("No active markets found in category "))) process.exitCode = 2;
        const summary = flags.has("summary");
        const display = (value: number | null, suffix = ""): string => value === null ? "-" : value.toFixed(2) + suffix;
        let output: string;
        if (asJson) {
          output = JSON.stringify(summary ? { capturedAt: result.capturedAt, totalMatched: result.totalMatched, categories: result.categories, warnings: result.warnings } : result, null, 2);
        } else if (asCsv) {
          output = discoveryToCsv(summary ? result.categories : result.markets);
        } else if (summary) {
          output = renderTable(["CATEGORY", "MARKETS", "24H VOLUME", "OPEN INTEREST", "UP", "DOWN", "MEDIAN 24H"],
            result.categories.map((c) => [c.category, String(c.markets), formatUsd(c.volume24hUsd), formatUsd(c.openInterestUsd), String(c.advancing), String(c.declining), display(c.medianChange24hPercent, "%")]));
        } else {
          output = renderTable(["SYMBOL", "NAME", "CATEGORY", "MARK PRICE", "24H CHANGE", "24H VOLUME", "OPEN INTEREST", "HOURLY FUNDING"],
            result.markets.map((m) => [m.symbol, m.displayName, m.category, m.markPrice === null ? "-" : formatPrice(m.markPrice), display(m.change24hPercent, "%"), m.volume24hUsd === null ? "-" : formatUsd(m.volume24hUsd), m.openInterestUsd === null ? "-" : formatUsd(m.openInterestUsd), m.fundingRate === null ? "-" : (m.fundingRate * 100).toFixed(5) + "%"]));
        }
        const destination = getStringFlag(flags, "output");
        if (destination) await writeFile(destination, output + String.fromCharCode(10), { flag: "wx", mode: 0o600 });
        else console.log(output);
      } catch (error) {
        if (error instanceof DiscoverInputError) throw new UsageError(error.message);
        throw error;
      }
      return;
    }
    case "order-history":
    case "order-status": {
      try {
        if (flags.has("live")) throw new UsageError('The "' + command + '" command is read-only and does not support --live.');
        const asCsv = flags.has("csv");
        if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");
        const wallet = getStringFlag(flags, "address") ?? process.env.HYPERLIQUID_ACCOUNT_ADDRESS;
        if (!wallet) throw new UsageError("Provide --address 0x... or HYPERLIQUID_ACCOUNT_ADDRESS.");
        const publicClient = new RestClient({ testnet });
        let data: unknown;
        let tableRows: Record<string, string | number | boolean | null>[];
        let csvText: string;
        if (command === "order-status") {
          const id = positionals[1];
          if (!id) throw new UsageError("Usage: hyperliquid-cli order-status <ORDER_ID|CLIENT_ORDER_ID> --address 0x...");
          const result = await fetchOrderStatus(publicClient, wallet, id);
          data = result;
          tableRows = [{ ...result.order }];
          csvText = orderHistoryToCsv([result.order]);
        } else {
          const symbols = getStringFlag(flags, "symbols");
          const statuses = getStringFlag(flags, "status");
          const side = getStringFlag(flags, "side");
          if (side !== undefined && side !== "buy" && side !== "sell") {
            throw new UsageError("--side must be buy or sell.");
          }
          const hours = getStringFlag(flags, "hours");
          const result = await fetchOrderHistory(publicClient, wallet, {
            symbols: symbols === undefined ? undefined : symbols.split(",").map((v) => v.trim()),
            statuses: statuses === undefined ? undefined : statuses.split(",").map((v) => v.trim()),
            side,
            hours: hours === undefined ? undefined : Number(hours),
            start: getStringFlag(flags, "start"),
            end: getStringFlag(flags, "end"),
            limit: getIntFlag(flags, "limit", 50, 10000),
            oldestFirst: flags.has("oldest-first"),
          });
          data = result;
          tableRows = result.orders.map((order) => ({ ...order }));
          csvText = orderHistoryToCsv(result.orders);
          for (const warning of result.warnings) console.error("Warning: " + warning);
        }
        const columns = ["updatedAt", "orderId", "symbol", "side", "status", "orderType", "limitPrice", "originalSize", "remainingSize"];
        const table = renderTable(
          ["UPDATED", "ORDER ID", "SYMBOL", "SIDE", "STATUS", "TYPE", "LIMIT", "ORIGINAL SIZE", "REMAINING"],
          tableRows.map((row) => columns.map((column) => String(row[column] ?? "-"))),
        );
        const output = asJson || (!asCsv && command === "order-status")
          ? JSON.stringify(data, null, 2)
          : asCsv ? csvText : table;
        const destination = getStringFlag(flags, "output");
        if (destination) await writeFile(destination, output + "\n", { flag: "wx", mode: 0o600 });
        else console.log(output);
      } catch (error) {
        if (error instanceof OrderHistoryInputError) throw new UsageError(error.message);
        throw error;
      }
      return;
    }

    case "twap-history":
    case "twap-fills": {
      try {
        if (flags.has("live")) throw new UsageError('"' + command + '" is read-only and does not support --live.');
        const asCsv = flags.has("csv");
        if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");
        const wallet = getStringFlag(flags, "address") ?? process.env.HYPERLIQUID_ACCOUNT_ADDRESS;
        if (!wallet) throw new UsageError("Provide --address 0x... or HYPERLIQUID_ACCOUNT_ADDRESS.");
        const symbols = getStringFlag(flags, "symbols");
        const statuses = getStringFlag(flags, "status");
        const side = getStringFlag(flags, "side");
        if (side !== undefined && side !== "buy" && side !== "sell") throw new UsageError("--side must be buy or sell.");
        const hours = getStringFlag(flags, "hours");
        if (hours !== undefined && !hours.trim()) throw new UsageError("--hours must be greater than 0.");
        const id = getStringFlag(flags, "twap-id");
        if (id !== undefined && (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)))) {
          throw new UsageError("--twap-id must be a non-negative integer.");
        }
        const options: import("./twap.js").TwapOptions = {
          symbols: symbols === undefined ? undefined : symbols.split(",").map((v) => v.trim()),
          statuses: statuses === undefined ? undefined : statuses.split(",").map((v) => v.trim()),
          side,
          twapId: id === undefined ? undefined : Number(id),
          hours: hours === undefined ? undefined : Number(hours),
          start: getStringFlag(flags, "start"),
          end: getStringFlag(flags, "end"),
          limit: getIntFlag(flags, "limit", 50, 10000),
          oldestFirst: flags.has("oldest-first"),
        };
        const publicClient = new RestClient({ testnet });
        let data: unknown;
        let rows: Record<string, string | number | boolean | null>[];
        let csv: string;
        let columns: [string, string][];
        if (command === "twap-history") {
          const result = await fetchTwapHistory(publicClient, wallet, options);
          for (const warning of result.warnings) console.error("Warning: " + warning);
          data = result;
          rows = result.orders.map((r) => ({ ...r }));
          csv = twapToCsv(result.orders);
          columns = [["startedAt", "STARTED"], ["twapId", "TWAP ID"], ["symbol", "SYMBOL"], ["side", "SIDE"], ["status", "STATUS"], ["size", "SIZE"], ["executedSize", "EXECUTED"], ["completedPercent", "COMPLETED %"], ["averagePrice", "AVERAGE PRICE"]];
        } else {
          const result = await fetchTwapFills(publicClient, wallet, options);
          data = result;
          rows = result.fills.map((r) => ({ ...r }));
          csv = twapToCsv(result.fills);
          columns = [["time", "TIME"], ["twapId", "TWAP ID"], ["symbol", "SYMBOL"], ["side", "SIDE"], ["price", "PRICE"], ["size", "SIZE"], ["value", "VALUE"]];
        }
        const output = asJson ? JSON.stringify(data, null, 2) : asCsv ? csv :
          renderTable(columns.map((c) => c[1]), rows.map((r) => columns.map(([c]) => String(r[c] ?? "-"))));
        const destination = getStringFlag(flags, "output");
        if (destination) await writeFile(destination, output + "\n", { flag: "wx", mode: 0o600 });
        else console.log(output);
      } catch (error) {
        if (error instanceof TwapInputError) throw new UsageError(error.message);
        throw error;
      }
      return;
    }
    case "margin":
    case "margin-account": {
      try {
        if (live) throw new UsageError('The "' + command + '" command is read-only and does not support --live.');
        const asCsv = flags.has("csv");
        if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");
        const publicClient = new RestClient({ testnet });
        let data: unknown;
        let rows: MarginCsvRow[];
        let heading = "";
        if (command === "margin") {
          const symbol = positionals[1];
          if (!symbol) throw new UsageError("Usage: hyperliquid-cli margin <SYMBOL> [--notional 1000 | --size SIZE] [--leverage N]");
          const options = {
            notional: parseMarginNumber(getStringFlag(flags, "notional"), "--notional"),
            size: parseMarginNumber(getStringFlag(flags, "size"), "--size"),
            leverage: parseMarginNumber(getStringFlag(flags, "leverage"), "--leverage"),
          };
          validateMarginOptions(options);
          const report = await fetchMarginReport(publicClient, symbol, options);
          data = report;
          rows = marginReportRows(report);
          heading = [
            report.symbol + " | " + report.marginMode + " | mark " + formatPrice(report.markPrice) +
              " | maximum leverage " + report.maxLeverage + "x",
            "",
            renderTable(
              ["FROM", "TO", "MAX LEV", "MAINTENANCE RATE", "DEDUCTION"],
              report.tiers.map((tier) => [
                formatNum(tier.lowerBound),
                tier.upperBound === null ? "-" : formatNum(tier.upperBound),
                tier.maxLeverage + "x",
                formatNum(tier.maintenanceRate * 100, 3) + "%",
                formatNum(tier.maintenanceDeduction),
              ]),
            ),
            "",
          ].join("\n");
        } else {
          const address = getStringFlag(flags, "address") ?? process.env.HYPERLIQUID_ACCOUNT_ADDRESS;
          if (!address) throw new UsageError("Provide --address 0x... or HYPERLIQUID_ACCOUNT_ADDRESS.");
          const rawDexes = getStringFlag(flags, "dexes");
          const dexes = rawDexes === undefined ? undefined : rawDexes.split(",").map((dex) => dex.trim());
          if (dexes?.some((dex) => !dex)) throw new UsageError("--dexes must list DEX names, for example main,xyz.");
          const reports = await fetchAccountMargin(publicClient, address.trim(), dexes);
          data = reports;
          rows = accountMarginRows(reports);
        }
        const columns = rows.length ? Object.keys(rows[0]) : [];
        const table = heading + renderTable(
          columns,
          rows.map((row) => columns.map((column) => {
            const value = row[column];
            if (value === null || value === undefined) return "-";
            return typeof value === "number" ? String(Number(value.toFixed(6))) : String(value);
          })),
        );
        const output = asJson ? JSON.stringify(data, null, 2) : asCsv ? marginToCsv(rows) : table;
        const destination = getStringFlag(flags, "output");
        if (destination) await writeFile(destination, output + "\n");
        else console.log(output);
      } catch (error) {
        if (error instanceof MarginInputError) throw new UsageError(error.message);
        throw error;
      }
      return;
    }


    case "portfolio": {
      const asCsv = flags.get("csv") === true;
      if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");
      if (flags.has("live")) throw new UsageError('The "portfolio" command is read-only and does not support --live.');

      const rawAddress =
        getStringFlag(flags, "address") ??
        process.env.HYPERLIQUID_ACCOUNT_ADDRESS ??
        "";
      let address: string;
      let previous: WalletPortfolio | undefined;
      try {
        address = rawAddress.trim()
          ? normaliseWalletAddress(rawAddress)
          : normaliseWalletAddress(await resolveReadAddress(client));
      } catch (err) {
        throw new UsageError(describeError(err));
      }

      let dexes: string[] | undefined;
      if (flags.has("dexes")) {
        const raw = getStringFlag(flags, "dexes") ?? "";
        dexes = raw.trim().toLowerCase() === "none" ? [] : raw.split(",").map((d) => d.trim());
        if (dexes.some((d) => !d)) throw new UsageError("--dexes requires comma-separated HIP-3 DEX names, or none for only the default DEX.");
      }

      const comparePath = getStringFlag(flags, "compare");
      if (comparePath !== undefined) {
        if (!comparePath.trim()) throw new UsageError("--compare requires a JSON snapshot file.");
        let saved: string;
        try {
          saved = await readFile(comparePath, "utf8");
        } catch (err) {
          throw new UsageError("Cannot read comparison file " + comparePath + ": " + describeError(err));
        }
        try {
          previous = parseWalletPortfolio(saved);
        } catch (err) {
          if (err instanceof PortfolioInputError) throw new UsageError(err.message);
          throw err;
        }
      }

      const output = getStringFlag(flags, "output");
      if (output !== undefined) {
        if (!output.trim()) throw new UsageError("--output requires a file path.");
        try {
          await lstat(output);
          throw new UsageError("Output file already exists: " + output + ". Choose another path or remove the existing file first.");
        } catch (err) {
          if (!(err instanceof Error && "code" in err && err.code === "ENOENT")) throw err;
        }
      }

      const network = testnet ? "testnet" : "mainnet";
      const reader = flags.has("rest") ? null : createWalletSnapshotReader({ testnet });
      let portfolio: WalletPortfolio;
      let comparison: WalletPortfolioComparison | undefined;
      try {
        portfolio = await fetchWalletPortfolio(new RestClient({ testnet }), address, {
          includeSubaccounts: flags.has("subaccounts"),
          includeOrders: flags.has("orders"),
          network,
          ...(dexes !== undefined ? { dexes } : {}),
          ...(reader ? { loadAllDexStates: reader.load } : {}),
        });
        if (previous) comparison = compareWalletPortfolios(previous, portfolio);
      } catch (err) {
        if (err instanceof PortfolioInputError) throw new UsageError(err.message);
        throw err;
      } finally {
        reader?.close();
      }

      for (const warning of [...portfolio.warnings, ...(comparison?.warnings ?? [])]) {
        console.error("Warning: " + warning);
      }
      if (portfolio.selectedDexes !== null) {
        console.error(
          "Perpetual DEXs included: " + ["default", ...portfolio.selectedDexes].join(", ") +
          ". Spot, vault and staking balances include all assets.",
        );
      }

      let content: string;
      if (asCsv) {
        content = comparison ? walletComparisonToCsv(comparison) : walletPortfolioToCsv(portfolio);
      } else if (asJson) {
        content = JSON.stringify(comparison ? { ...portfolio, comparison } : portfolio, null, 2) + "\n";
      } else {
        content = formatWalletPortfolio(portfolio, comparison, output !== undefined);
      }
      if (output !== undefined) {
        try {
          await writeFile(output, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
        } catch (err) {
          if (err instanceof Error && "code" in err && err.code === "EEXIST") {
            throw new UsageError("Output file already exists: " + output + ". Choose another path or remove the existing file first.");
          }
          throw err;
        }
        console.error("Wrote portfolio to " + output);
      } else {
        process.stdout.write(content);
      }
      return;
    }
    case "imbalance": {
      const symbol = positionals[1]?.trim();
      if (!symbol) throw new UsageError("Usage: hyperliquid-cli imbalance <SYMBOL> [--depth 20] [--bands 0.1,0.5,1]");
      const depth = getIntFlag(flags, "depth", 20, 100);
      const bandsPct = parseBands(getStringFlag(flags, "bands"));
      const m = await fetchOrderBookMetrics(client, symbol, { depth, bandsPct });
      if (asJson) {
        console.log(JSON.stringify(m, null, 2));
        return;
      }
      console.log(`${m.symbol} order book analytics (${m.levelsAnalysed} levels per side, pressure: ${m.pressure})`);
      console.log(
        `Best bid: ${m.bestBid !== null ? formatPrice(m.bestBid) : "-"} | Best ask: ${m.bestAsk !== null ? formatPrice(m.bestAsk) : "-"} | Mid: ${m.midPrice !== null ? formatPrice(m.midPrice) : "-"} | Micro-price: ${m.microPrice !== null ? formatPrice(m.microPrice) : "-"}`,
      );
      console.log(
        `Spread: ${m.spreadBps !== null ? `${m.spreadBps.toFixed(2)} bps` : "-"} | Imbalance: ${fmtImbalance(m.imbalance)} | Bid depth: ${formatUsd(m.bidNotionalUsd)} (${m.bidOrders} orders) | Ask depth: ${formatUsd(m.askNotionalUsd)} (${m.askOrders} orders)`,
      );
      console.log(
        renderTable(
          ["BAND", "BID SIZE", "ASK SIZE", "BID USD", "ASK USD", "IMBALANCE"],
          m.bands.map((b) => [
            `+/-${b.bandPct}%`,
            formatNum(b.bidSize, 4),
            formatNum(b.askSize, 4),
            formatUsd(b.bidNotionalUsd),
            formatUsd(b.askNotionalUsd),
            fmtImbalance(b.imbalance),
          ]),
        ),
      );
      return;
    }

    case "funding": {
      const sideRaw = (getStringFlag(flags, "side") ?? "both").toLowerCase();
      if (sideRaw !== "both" && sideRaw !== "positive" && sideRaw !== "negative") {
        throw new UsageError(`--side must be both, positive, or negative (received: ${sideRaw}).`);
      }
      const ranking = await fetchFundingRanking(client, {
        side: sideRaw,
        limit: getIntFlag(flags, "limit", 20, 1000),
        minVolumeUsd: getNonNegativeFlag(flags, "min-volume", 0),
        minAbsAnnualisedPct: getNonNegativeFlag(flags, "min-annualised", 0),
      });
      if (asJson) {
        console.log(JSON.stringify(ranking, null, 2));
        return;
      }
      console.log(
        `Hyperliquid funding (${ranking.side}): ${ranking.marketsConsidered} markets, ${ranking.positiveCount} positive, ${ranking.negativeCount} negative, median hourly ${fmtSignedPct(ranking.medianHourlyPct)}`,
      );
      console.log(
        renderTable(
          ["SYMBOL", "MARK", "FUNDING 1H", "FUNDING 8H", "ANNUALISED", "OPEN INTEREST", "24H VOL"],
          ranking.rows.map((r) => [
            r.symbol,
            formatPrice(r.markPx),
            fmtSignedPct(r.fundingHourlyPct),
            fmtSignedPct(r.funding8hPct),
            fmtSignedPct(r.fundingAnnualisedPct, 2),
            formatUsd(r.openInterestUsd),
            formatUsd(r.dayVolumeUsd),
          ]),
        ),
      );
      return;
    }

    case "screener": {
      const sortRaw = (getStringFlag(flags, "sort") ?? "volume").toLowerCase();
      const sorts = ["volume", "oi", "turnover", "change", "funding", "premium"] as const;
      const sort = sorts.find((s) => s === sortRaw);
      if (!sort) {
        throw new UsageError(`--sort must be one of ${sorts.join(", ")} (received: ${sortRaw}).`);
      }
      const rows = await fetchScreener(client, {
        sort,
        limit: getIntFlag(flags, "limit", 20, 1000),
        minVolumeUsd: getNonNegativeFlag(flags, "min-volume", 0),
        minOiUsd: getNonNegativeFlag(flags, "min-oi", 0),
        minAbsChangePct: getNonNegativeFlag(flags, "min-change", 0),
      });
      if (asJson) {
        console.log(JSON.stringify(rows, null, 2));
        return;
      }
      console.log(
        renderTable(
          ["SYMBOL", "MARK", "24H CHG", "24H VOL", "OPEN INTEREST", "VOL/OI", "FUNDING ANN", "PREMIUM", "MAX LEV"],
          rows.map((r) => [
            r.symbol,
            formatPrice(r.markPx),
            fmtSignedPct(r.change24hPct, 2),
            formatUsd(r.dayVolumeUsd),
            formatUsd(r.openInterestUsd),
            r.volumeToOiRatio !== null ? r.volumeToOiRatio.toFixed(2) : "-",
            fmtSignedPct(r.fundingAnnualisedPct, 2),
            r.premiumBps !== null ? `${r.premiumBps >= 0 ? "+" : ""}${r.premiumBps.toFixed(2)} bps` : "-",
            `${r.maxLeverage}x`,
          ]),
        ),
      );
      return;
    }

    case "mids": {
      const symbolsRaw = getStringFlag(flags, "symbols");
      const symbols = symbolsRaw ? symbolsRaw.split(",").filter(Boolean) : undefined;
      const limit = getNumberFlag(flags, "limit", 25);
      const mids = await fetchMids(client, symbols, limit);
      if (asJson) {
        console.log(JSON.stringify(mids, null, 2));
        return;
      }
      console.log(
        renderTable(
          ["SYMBOL", "MID"],
          mids.map((m) => [m.symbol, formatPrice(m.mid)]),
        ),
      );
      return;
    }

    case "book": {
      const symbol = positionals[1];
      if (!symbol) throw new Error("Usage: hyperliquid-cli book <SYMBOL> [--depth 10]");
      const depth = getNumberFlag(flags, "depth", 10);
      const book = await fetchOrderBook(client, symbol, depth);
      if (asJson) {
        console.log(JSON.stringify(book, null, 2));
        return;
      }
      const spreadStr = book.spreadBps !== null ? `${book.spreadBps.toFixed(2)} bps` : "-";
      console.log(`${book.symbol} L2 Order Book (spread: ${spreadStr})`);
      const rows: string[][] = [];
      const maxLen = Math.max(book.bids.length, book.asks.length);
      for (let i = 0; i < maxLen; i++) {
        const b = book.bids[i];
        const a = book.asks[i];
        rows.push([
          b ? formatNum(b.size, 4) : "",
          b ? formatPrice(b.price) : "",
          a ? formatPrice(a.price) : "",
          a ? formatNum(a.size, 4) : "",
        ]);
      }
      console.log(renderTable(["BID SIZE", "BID PX", "ASK PX", "ASK SIZE"], rows));
      return;
    }

    case "ledger": {
      if (live) throw new UsageError('The "ledger" command is read-only and does not support --live.');
      const asCsv = flags.get("csv") === true;
      if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");
      const groupNames = ["type", "day", "month", "account", "token"] as const;
      const group = getStringFlag(flags, "group");
      if (group !== undefined && !(groupNames as readonly string[]).includes(group)) {
        throw new UsageError("--group must be type, day, month, account or token.");
      }
      const list = (key: string): string[] | undefined => {
        const raw = getStringFlag(flags, key);
        if (raw === undefined) return undefined;
        const items = raw.split(",").map((v) => v.trim());
        if (items.some((v) => !v)) throw new UsageError("--" + key + " must contain non-empty comma-separated values.");
        return items;
      };
      if (flags.has("consolidate") && !flags.has("subaccounts")) {
        const addresses = list("address");
        if (!addresses || addresses.length < 2) {
          throw new UsageError("--consolidate requires --subaccounts or several addresses in --address.");
        }
      }
      const output = getStringFlag(flags, "output");
      if (output !== undefined) {
        if (!output.trim()) throw new UsageError("--output requires a file path.");
        try {
          await lstat(output);
          throw new UsageError("Output file already exists: " + output + ". Choose another path or remove the existing file first.");
        } catch (err) {
          if (!(err instanceof Error && "code" in err && err.code === "EEXIST")) {
            if (!(err instanceof Error && "code" in err && err.code === "ENOENT")) throw err;
          }
        }
      }
      const publicClient = new RestClient({ testnet });
      let report: LedgerReport;
      try {
        const range = parseLedgerRange(
          flags.has("hours") ? getIntFlag(flags, "hours", 720, 87600) : undefined,
          getStringFlag(flags, "start"),
          getStringFlag(flags, "end"),
        );
        let addresses = list("address");
        if (!addresses) {
          const configured = process.env.HYPERLIQUID_ACCOUNT_ADDRESS?.trim();
          if (!configured) throw new UsageError("Provide --address 0x... or set HYPERLIQUID_ACCOUNT_ADDRESS.");
          addresses = [configured];
        }
        report = await fetchLedger(publicClient, {
          addresses,
          ...range,
          includeSubaccounts: flags.has("subaccounts"),
          consolidate: flags.has("consolidate"),
          types: list("type"),
          tokens: list("token"),
          directions: list("direction"),
          counterparty: getStringFlag(flags, "counterparty"),
          minAmount: getStringFlag(flags, "min-amount"),
          maxPages: getIntFlag(flags, "max-pages", 30, 1000),
        });
      } catch (err) {
        if (err instanceof LedgerInputError) throw new UsageError(err.message);
        throw err;
      }
      for (const warning of report.warnings) console.error("Warning: " + warning);
      if (!report.complete) process.exitCode = 1;

      const grouped = group !== undefined
        ? summariseLedger(report.entries, group as (typeof groupNames)[number])
        : undefined;
      let content: string;
      if (asCsv) {
        content = ledgerToCsv(grouped ? { ...report, summary: grouped } : report, grouped !== undefined);
      } else if (asJson) {
        content = JSON.stringify(grouped ? { ...report, summary: grouped } : report, null, 2) + "\n";
      } else if (grouped) {
        content = renderTable(
          ["GROUP", "TOKEN", "COUNT", "IN", "OUT", "NET", "INTERNAL", "OTHER"],
          grouped.map((r) => [r.group, r.token, String(r.count), r.incoming, r.outgoing, r.net, r.internal, r.other]),
        ) + "\n";
      } else {
        const limit = getIntFlag(flags, "limit", 30, 100_000);
        const shown = output !== undefined && !flags.has("limit") ? report.entries : report.entries.slice(-limit);
        if (shown.length < report.count) {
          console.error("Showing the latest " + shown.length + " of " + report.count + " ledger entries. Use --json, --csv, --limit or --output for more.");
        }
        content =
          "Hyperliquid ledger: " + report.count + " entries across " + report.accounts.length + " account(s)\n" +
          renderTable(
            ["TIME (UTC)", "TYPE", "DIRECTION", "AMOUNT", "TOKEN", "FROM", "TO", "HASH"],
            shown.map((r) => [r.time, r.type, r.direction, r.amount ?? "-", r.token ?? "-", r.from ?? "-", r.to ?? "-", r.hash]),
          ) + "\n" +
          renderTable(
            ["TOKEN", "IN", "OUT", "NET", "INTERNAL", "OTHER"],
            report.summary.map((r) => [r.token, r.incoming, r.outgoing, r.net, r.internal, r.other]),
          ) + "\n";
      }
      if (output !== undefined) {
        try {
          await writeFile(output, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
        } catch (err) {
          if (err instanceof Error && "code" in err && err.code === "EEXIST") {
            throw new UsageError("Output file already exists: " + output + ". Choose another path or remove the existing file first.");
          }
          throw err;
        }
      } else {
        process.stdout.write(content);
      }
      return;
    }

    case "candles":
    case "funding-history": {
      const symbol = positionals[1];
      const usage =
        command === "candles"
          ? "Usage: hyperliquid-cli candles <SYMBOL> [--interval 1h] [--hours 24 | --start DATE] [--end DATE] [--json | --csv] [--output FILE]"
          : "Usage: hyperliquid-cli funding-history <SYMBOL> [--hours 168 | --start DATE] [--end DATE] [--json | --csv] [--output FILE]";
      if (!symbol || !symbol.trim()) throw new UsageError(usage);
      const asCsv = flags.get("csv") === true;
      if (asCsv && asJson) throw new UsageError("Use either --json or --csv, not both.");

      let range: ReturnType<typeof resolveHistoryRange>;
      let interval: CandleInterval = "1h";
      try {
        range = resolveHistoryRange(command, {
          hours: flags.has("hours") ? getIntFlag(flags, "hours", 24, command === "candles" ? 3650 * 24 : 365 * 24) : undefined,
          start: getStringFlag(flags, "start"),
          end: getStringFlag(flags, "end"),
        });
        interval = parseCandleInterval(getStringFlag(flags, "interval") ?? "1h");
      } catch (err) {
        if (err instanceof HistoryInputError) throw new UsageError(err.message);
        throw err;
      }

      const output = getStringFlag(flags, "output");
      if (output !== undefined) {
        if (!output.trim()) throw new UsageError("--output requires a file path.");
        try {
          await lstat(output);
          throw new UsageError("Output file already exists: " + output + ". Choose another path or remove the existing file first.");
        } catch (err) {
          if (!(err instanceof Error && "code" in err && err.code === "ENOENT")) throw err;
        }
      }

      const publicClient = new RestClient({ testnet });
      let data: CandleHistory | FundingHistoryResult;
      try {
        data =
          command === "candles"
            ? await fetchCandles(publicClient, symbol, { ...range, interval })
            : await fetchFundingHistory(publicClient, symbol, range);
      } catch (err) {
        if (err instanceof HistoryInputError) throw new UsageError(err.message);
        throw err;
      }
      for (const warning of data.warnings) console.error("Warning: " + warning);

      let content: string;
      if (asCsv) {
        content = historyToCsv(data);
      } else if (asJson) {
        content = JSON.stringify(data, null, 2) + "\n";
      } else if ("candles" in data) {
        const shown = output !== undefined ? data.candles : data.candles.slice(-30);
        if (shown.length < data.count) {
          console.error("Showing the latest " + shown.length + " of " + data.count + " candles. Use --json, --csv or --output for all of them.");
        }
        content =
          "Hyperliquid " + data.symbol + " candles (" + data.interval + "): " + data.count + " rows\n" +
          renderTable(
            ["OPEN TIME (UTC)", "OPEN", "HIGH", "LOW", "CLOSE", "VOLUME", "TRADES"],
            shown.map((c) => [new Date(c.t).toISOString(), c.o, c.h, c.l, c.c, c.v, String(c.n)]),
          ) + "\n";
      } else {
        const shown = output !== undefined ? data.history : data.history.slice(-30);
        if (shown.length < data.count) {
          console.error("Showing the latest " + shown.length + " of " + data.count + " funding records. Use --json, --csv or --output for all of them.");
        }
        content =
          "Hyperliquid " + data.symbol + " funding history: " + data.count + " rows\n" +
          renderTable(
            ["TIME (UTC)", "FUNDING RATE", "PREMIUM"],
            shown.map((f) => [new Date(f.time).toISOString(), f.fundingRate, f.premium]),
          ) + "\n";
        if (data.summary) {
          content +=
            "Sum of funding rates: " + (data.summary.cumulativeFundingRate * 100).toFixed(6) +
            "%, average: " + (data.summary.averageFundingRate * 100).toFixed(6) + "%\n";
        }
      }

      if (output !== undefined) {
        try {
          await writeFile(output, content, { encoding: "utf8", flag: "wx" });
        } catch (err) {
          if (err instanceof Error && "code" in err && err.code === "EEXIST") {
            throw new UsageError("Output file already exists: " + output + ". Choose another path or remove the existing file first.");
          }
          throw err;
        }
        console.error("Wrote " + data.count + " rows to " + output);
      } else {
        process.stdout.write(content);
      }
      return;
    }

    case "markets": {
      const sortRaw = getStringFlag(flags, "sort") ?? "volume";
      if (sortRaw !== "volume" && sortRaw !== "oi" && sortRaw !== "funding") {
        throw new Error(`--sort must be volume, oi, or funding (received: ${sortRaw}).`);
      }
      const limit = getNumberFlag(flags, "limit", 20);
      const markets = await fetchMarkets(client, sortRaw, limit);
      if (asJson) {
        console.log(JSON.stringify(markets, null, 2));
        return;
      }
      console.log(
        renderTable(
          ["SYMBOL", "MARK", "FUNDING 8H", "OPEN INTEREST", "24H VOL", "MAX LEV"],
          markets.map((m) => [
            m.symbol,
            formatPrice(m.markPx),
            `${m.funding8hPct >= 0 ? "+" : ""}${m.funding8hPct.toFixed(4)}%`,
            formatUsd(m.openInterestUsd),
            formatUsd(m.dayVolumeUsd),
            `${m.maxLeverage}x`,
          ]),
        ),
      );
      return;
    }

    case "account": {
      const address = await resolveReadAddress(client, getStringFlag(flags, "address"));
      const summary = await fetchAccount(client, address);
      if (asJson) {
        console.log(JSON.stringify(summary, null, 2));
        return;
      }
      const ms = summary.marginSummary;
      console.log(`Account: ${address}`);
      console.log(
        `Account Value: ${formatUsd(ms.accountValue)} | Notional: ${formatUsd(ms.totalNtlPos)} | Margin Used: ${formatUsd(ms.totalMarginUsed)} | Withdrawable: ${formatUsd(summary.withdrawable)}`,
      );
      const active = summary.assetPositions.filter((p) => Number(p.position.szi) !== 0);
      if (active.length === 0) {
        console.log("No open perpetual positions.");
        return;
      }
      console.log(
        renderTable(
          ["COIN", "SIZE", "ENTRY", "VALUE", "UNREALISED PNL", "LIQ PX"],
          active.map(({ position: p }) => [
            p.coin,
            p.szi,
            p.entryPx ? formatPrice(p.entryPx) : "-",
            formatUsd(p.positionValue),
            formatUsd(p.unrealizedPnl),
            p.liquidationPx ? formatPrice(p.liquidationPx) : "-",
          ]),
        ),
      );
      return;
    }

    case "orders": {
      const address = await resolveReadAddress(client, getStringFlag(flags, "address"));
      const orders = await fetchOpenOrders(client, address);
      if (asJson) {
        console.log(JSON.stringify(orders, null, 2));
        return;
      }
      if (orders.length === 0) {
        console.log(`No open orders for ${address}.`);
        return;
      }
      console.log(
        renderTable(
          ["OID", "COIN", "SIDE", "SIZE", "LIMIT PX", "TYPE", "REDUCE ONLY"],
          orders.map((o) => [
            String(o.oid),
            o.coin,
            o.side === "B" ? "BUY" : "SELL",
            o.sz,
            formatPrice(o.limitPx),
            o.orderType,
            o.reduceOnly ? "yes" : "no",
          ]),
        ),
      );
      return;
    }

    case "fills": {
      const address = await resolveReadAddress(client, getStringFlag(flags, "address"));
      const limit = getNumberFlag(flags, "limit", 20);
      const fills = await fetchFills(client, address, limit);
      if (asJson) {
        console.log(JSON.stringify(fills, null, 2));
        return;
      }
      if (fills.length === 0) {
        console.log(`No recent fills for ${address}.`);
        return;
      }
      console.log(
        renderTable(
          ["TIME (UTC)", "COIN", "SIDE", "SIZE", "PRICE", "FEE", "CLOSED PNL"],
          fills.map((f) => [
            new Date(f.time).toISOString().slice(0, 19),
            f.coin,
            f.side === "B" ? "BUY" : "SELL",
            f.sz,
            formatPrice(f.px),
            f.fee,
            f.closedPnl,
          ]),
        ),
      );
      return;
    }

    case "limit": {
      const [, symbol, sideRaw, size, price] = positionals;
      if (!symbol || !sideRaw || !size || !price) {
        throw new Error(
          "Usage: hyperliquid-cli limit <SYMBOL> <buy|sell> <SIZE> <PRICE> [--tif GTC|IOC] [--post-only] [--reduce-only] [--live]",
        );
      }
      if (live) requirePrivateKey({ testnet });
      const tifRaw = getStringFlag(flags, "tif")?.toUpperCase();
      if (tifRaw && tifRaw !== "GTC" && tifRaw !== "IOC") {
        throw new Error(`--tif must be GTC or IOC (received: ${tifRaw}).`);
      }
      const result = await executeLimitOrder(client, {
        symbol,
        side: parseSide(sideRaw),
        size,
        price,
        timeInForce: tifRaw === "GTC" || tifRaw === "IOC" ? tifRaw : undefined,
        postOnly: Boolean(flags.get("post-only")),
        reduceOnly: Boolean(flags.get("reduce-only")),
        clientOrderId: getStringFlag(flags, "cloid"),
        maxNotionalUsd: getNumberFlag(flags, "max-notional", defaultMaxNotional),
        live,
        testnet,
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    case "market": {
      const [, symbol, sideRaw, size] = positionals;
      if (!symbol || !sideRaw || !size) {
        throw new Error(
          "Usage: hyperliquid-cli market <SYMBOL> <buy|sell> <SIZE> [--slippage 0.01] [--reduce-only] [--live]",
        );
      }
      if (live) requirePrivateKey({ testnet });
      const slippageRaw = getStringFlag(flags, "slippage");
      const result = await executeMarketOrder(client, {
        symbol,
        side: parseSide(sideRaw),
        size,
        maxSlippage: slippageRaw !== undefined ? Number(slippageRaw) : undefined,
        reduceOnly: Boolean(flags.get("reduce-only")),
        clientOrderId: getStringFlag(flags, "cloid"),
        maxNotionalUsd: getNumberFlag(flags, "max-notional", defaultMaxNotional),
        live,
        testnet,
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    case "close": {
      const [, symbol] = positionals;
      if (!symbol) {
        throw new Error("Usage: hyperliquid-cli close <SYMBOL> [--size <SIZE>] [--slippage 0.01] [--live]");
      }
      if (live) requirePrivateKey({ testnet });
      const slippageRaw = getStringFlag(flags, "slippage");
      const result = await executeMarketClose(client, {
        symbol,
        size: getStringFlag(flags, "size"),
        maxSlippage: slippageRaw !== undefined ? Number(slippageRaw) : undefined,
        clientOrderId: getStringFlag(flags, "cloid"),
        live,
        testnet,
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    case "cancel": {
      const [, symbol] = positionals;
      if (!symbol) {
        throw new Error("Usage: hyperliquid-cli cancel <SYMBOL> --oid <ID> | --cloid <0x...> [--live]");
      }
      if (live) requirePrivateKey({ testnet });
      const oidRaw = getStringFlag(flags, "oid");
      const result = await executeCancel(client, {
        symbol,
        oid: oidRaw !== undefined ? Number(oidRaw) : undefined,
        cloid: getStringFlag(flags, "cloid"),
        live,
        testnet,
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    case "cancel-all": {
      if (live) requirePrivateKey({ testnet });
      const address = await resolveReadAddress(client, getStringFlag(flags, "address"));
      const result = await executeCancelAll(
        client,
        address,
        getStringFlag(flags, "symbol"),
        live,
        testnet,
      );
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    case "leverage": {
      const [, symbol, levRaw] = positionals;
      if (!symbol || !levRaw) {
        throw new Error("Usage: hyperliquid-cli leverage <SYMBOL> <1..100> [--isolated] [--live]");
      }
      if (live) requirePrivateKey({ testnet });
      const result = await executeUpdateLeverage(
        client,
        symbol,
        Number(levRaw),
        !Boolean(flags.get("isolated")),
        live,
        testnet,
      );
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    default:
      throw new Error(`Unknown command "${command}". Run "hyperliquid-cli --help" for usage.`);
  }
}

main().catch((err: unknown) => {
  const message = describeError(err);
  console.error(`Error: ${message}`);
  process.exitCode = err instanceof UsageError ? 2 : 1;
});
