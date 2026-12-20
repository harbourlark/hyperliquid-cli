#!/usr/bin/env node
import type { OrderSide } from "@siebly/hyperliquid-api";
import { createClient, requirePrivateKey, resolveReadAddress } from "./client.js";
import {
  executeCancel,
  executeCancelAll,
  executeLimitOrder,
  executeMarketClose,
  executeMarketOrder,
  executeUpdateLeverage,
  fetchAccount,
  fetchFills,
  fetchMarkets,
  fetchMids,
  fetchOpenOrders,
  fetchOrderBook,
} from "./commands.js";
import { formatNum, formatPrice, formatUsd, renderTable } from "./format.js";

const VERSION = "0.1.0";

const HELP = `hyperliquid-cli v${VERSION}
TypeScript CLI for Hyperliquid perpetuals powered by @siebly/hyperliquid-api.

USAGE
  hyperliquid-cli <command> [args] [flags]

PUBLIC MARKET COMMANDS (no key required)
  mids [--symbols BTC,ETH,SOL] [--limit 25]
  book <SYMBOL> [--depth 10]
  markets [--sort volume|oi|funding] [--limit 20]

ACCOUNT COMMANDS (requires --address 0x... or HYPERLIQUID_ACCOUNT_ADDRESS)
  account [--address 0x...]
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

const VALUE_FLAGS = new Set([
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

function parseSide(raw: string | undefined): OrderSide {
  const lower = raw?.toLowerCase();
  if (lower === "buy" || lower === "sell") return lower;
  throw new Error(`Order side must be "buy" or "sell" (received: ${raw ?? "none"}).`);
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

  const client = createClient({ testnet });

  switch (command) {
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
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
});
