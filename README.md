# hyperliquid-cli

[![CI](https://github.com/harbourlark/hyperliquid-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/hyperliquid-cli/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/hyperliquid-cli.svg)](https://www.npmjs.com/package/hyperliquid-cli)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-green.svg)](https://nodejs.org/)
[![Licence: MIT](https://img.shields.io/badge/Licence-MIT-yellow.svg)](./LICENSE)

A lightweight TypeScript CLI and programmatic library for Hyperliquid perpetuals, built on [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api).

Inspect live mid prices, L2 order books, funding rates, open interest, wallet positions, open orders, and recent fills directly from your terminal, or prepare and submit limit, market, close, cancel, and leverage requests with **dry-run enabled by default** and a configurable USD notional guard.

## Features

- **Public market commands (zero keys required)**: query `mids`, `book`, and `markets` sorted by 24h volume, open interest, or funding rate.
- **Read-only wallet inspection**: check `account`, `orders`, and `fills` for any Hyperliquid address (`--address 0x...`).
- **Dry-run-first order lifecycle**: `limit`, `market`, `close`, `cancel`, `cancel-all`, and `leverage` resolve the Hyperliquid asset index, fetch live reference mids, enforce `--max-notional` (default `$1000`), and print the exact typed request payload unless `--live` is passed explicitly.
- **Mainnet and testnet support**: pass `--testnet` (or set `HYPERLIQUID_TESTNET=true`) to target Hyperliquid testnet.
- **Human tables or JSON output**: pass `--json` on any command for shell automation, CI checks, or piping into `jq`.
- **Importable TypeScript library**: reuse the same typed helpers (`createClient`, `fetchMarkets`, `fetchOrderBook`, `executeLimitOrder`, etc.) in Node.js scripts.

## Quick start

Requires Node.js 20+.

Run directly from npm with zero setup:

```bash
npx -y hyperliquid-cli markets --limit 15
npx -y hyperliquid-cli mids --symbols BTC,ETH,SOL,HYPE
npx -y hyperliquid-cli book BTC --depth 8
```

Or install globally:

```bash
npm install -g hyperliquid-cli
hyperliquid-cli markets --sort funding --limit 10
```

Or run from source:

```bash
git clone https://github.com/harbourlark/hyperliquid-cli.git
cd hyperliquid-cli
npm install
npm run build
```

Run public market commands immediately with zero configuration:

```bash
# Top 15 perpetual markets by 24h volume
node dist/cli.js markets --limit 15

# Live mid prices for selected coins
node dist/cli.js mids --symbols BTC,ETH,SOL,HYPE

# L2 order book snapshot with spread in bps
node dist/cli.js book BTC --depth 8

# Read-only account summary, open orders, and fills for any address
node dist/cli.js account --address 0x0000000000000000000000000000000000000000
node dist/cli.js orders --address 0x0000000000000000000000000000000000000000
node dist/cli.js fills --address 0x0000000000000000000000000000000000000000 --limit 10
```

Verify everything against live Hyperliquid mainnet (read-only + dry-run, zero keys required):

```bash
npm run smoke
```

## Command reference

| Command | Arguments & flags | Key required | Description |
| --- | --- | --- | --- |
| `mids` | `[--symbols BTC,ETH,SOL] [--limit 25]` | No | Fetch live mid prices for all or selected perpetuals |
| `book` | `<SYMBOL> [--depth 10]` | No | Fetch L2 order book bids, asks, and spread in bps |
| `markets` | `[--sort volume\|oi\|funding] [--limit 20]` | No | List perpetual markets sorted by 24h volume, open interest, or funding |
| `account` | `[--address 0x...]` | No (address only) | Show margin summary and open positions for an address |
| `orders` | `[--address 0x...]` | No (address only) | List open resting orders for an address |
| `fills` | `[--address 0x...] [--limit 20]` | No (address only) | List recent fills for an address |
| `limit` | `<SYMBOL> <buy\|sell> <SIZE> <PRICE> [--tif GTC\|IOC] [--post-only] [--reduce-only] [--cloid 0x...] [--max-notional 1000] [--live]` | Only with `--live` | Preview or place a limit order |
| `market` | `<SYMBOL> <buy\|sell> <SIZE> [--slippage 0.01] [--reduce-only] [--cloid 0x...] [--max-notional 1000] [--live]` | Only with `--live` | Preview or place an IOC market order with slippage protection |
| `close` | `<SYMBOL> [--size <SIZE>] [--slippage 0.01] [--cloid 0x...] [--live]` | Only with `--live` | Preview or close an open perpetual position |
| `cancel` | `<SYMBOL> --oid <ID> \| --cloid <0x...> [--live]` | Only with `--live` | Preview or cancel a single order by OID or client order ID |
| `cancel-all` | `[--symbol <SYMBOL>] [--address 0x...] [--live]` | Only with `--live` | Preview or cancel all open orders (optionally filtered by symbol) |
| `leverage` | `<SYMBOL> <1..100> [--isolated] [--live]` | Only with `--live` | Preview or update cross/isolated leverage for a market |

### Global flags & environment variables

| Flag / env var | Default | Description |
| --- | --- | --- |
| `--testnet` / `HYPERLIQUID_TESTNET=true` | `false` | Target Hyperliquid testnet instead of mainnet |
| `--json` | `false` | Emit machine-readable JSON for piping into `jq` or scripts |
| `--max-notional <USD>` | `1000` | Reject orders whose estimated USD notional exceeds this cap |
| `--live` | `false` | Sign and broadcast mutating requests (dry-run when omitted) |
| `HYPERLIQUID_PRIVATE_KEY` | unset | Dedicated API/agent wallet private key (only needed with `--live`) |
| `HYPERLIQUID_ACCOUNT_ADDRESS` | unset | Master account address when signing via an API/agent wallet or reading account data |

## Order & leverage commands (dry-run by default)

Every mutating command runs in **dry-run mode** unless `--live` is passed. It resolves the Hyperliquid asset index, checks the live mid price, validates `--max-notional`, and prints the typed request without signing or broadcasting:

```bash
# Dry-run a post-only limit buy (no key needed)
node dist/cli.js limit ETH buy 0.1 2000 --post-only

# Dry-run a market order with a custom notional guard
node dist/cli.js market SOL buy 1 --slippage 0.01 --max-notional 500

# Dry-run a leverage update
node dist/cli.js leverage BTC 5

# Dry-run cancelling an order by OID or client order ID
node dist/cli.js cancel ETH --oid 123456789
node dist/cli.js cancel ETH --cloid 0x00000000000000000000000000000001
```

To broadcast a real request, set `HYPERLIQUID_PRIVATE_KEY` (and `HYPERLIQUID_ACCOUNT_ADDRESS` when signing with a dedicated API/agent wallet) and pass `--live`:

```bash
# Always validate on Hyperliquid testnet first
HYPERLIQUID_PRIVATE_KEY=0x... node dist/cli.js limit ETH buy 0.05 2000 --post-only --testnet --live
```

## Scripting with `--json` and `jq`

```bash
# Top 5 funding rates on Hyperliquid
node dist/cli.js markets --sort funding --limit 5 --json | jq '.[] | {symbol, markPx, funding}'

# Check BTC top-of-book spread in bps
node dist/cli.js book BTC --depth 1 --json | jq '{bestBid: .bids[0].price, bestAsk: .asks[0].price, spreadBps}'
```

## Programmatic usage

```ts
import { createClient, fetchMarkets, executeLimitOrder } from "hyperliquid-cli";

const client = createClient({ testnet: true });
const topMarkets = await fetchMarkets(client, "volume", 5);
console.log(topMarkets);

const preview = await executeLimitOrder(client, {
  symbol: "ETH",
  side: "buy",
  size: "0.05",
  price: "2000",
  postOnly: true,
  maxNotionalUsd: 1000,
  live: false,
  testnet: true,
});
console.log(preview);
```

## Security & key handling

- Always use a dedicated Hyperliquid API/agent wallet with zero withdrawal permissions and only the minimum permissions needed for your workflow, rather than your primary wallet key.
- Where your infrastructure or exchange API supports IP restrictions, apply strict IP whitelists and grant only the minimum API key permissions required.
- Keep private keys in environment variables or a secret manager (never commit `.env` files or pass keys in shared shell histories).
- Verify payloads in default dry-run mode and on `--testnet` before passing `--live` on mainnet.

See [SECURITY.md](./SECURITY.md) for the full security policy.

## Troubleshooting

- **`HYPERLIQUID_PRIVATE_KEY is required when --live is passed`**: omit `--live` for dry-run inspection, or export `HYPERLIQUID_PRIVATE_KEY` in your shell environment.
- **`Notional exceeds --max-notional`**: raise `--max-notional` explicitly if the order size is intentional, or reduce the order size.
- **`Provide --address 0x...`**: pass `--address 0x...` or set `HYPERLIQUID_ACCOUNT_ADDRESS` for `account`, `orders`, or `fills`.
- **Node version error**: confirm `node -v` is `v20.0.0` or newer.

## Documentation & Siebly SDK ecosystem

- Hyperliquid TypeScript SDK: [`@siebly/hyperliquid-api` on GitHub](https://github.com/sieblyio/hyperliquid-api)
- Hyperliquid SDK documentation: [docs.siebly.com/hyperliquid](https://docs.siebly.com/hyperliquid/)
- Siebly multi-exchange SDK docs: [docs.siebly.com](https://docs.siebly.com/)
- Siebly websites: [siebly.io](https://siebly.io) | [siebly.com](https://siebly.com)

Looking for typed TypeScript/JavaScript SDKs across other major exchanges? All 10 active Siebly SDKs share consistent TypeScript conventions:

| Exchange | npm package | GitHub repository |
| --- | --- | --- |
| Hyperliquid | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `binance` | [tiagosiebler/binance](https://github.com/tiagosiebler/binance) |
| Bybit | `bybit-api` | [tiagosiebler/bybit-api](https://github.com/tiagosiebler/bybit-api) |
| OKX | `okx-api` | [tiagosiebler/okx-api](https://github.com/tiagosiebler/okx-api) |
| Bitget | `bitget-api` | [tiagosiebler/bitget-api](https://github.com/tiagosiebler/bitget-api) |
| KuCoin | `kucoin-api` | [tiagosiebler/kucoin-api](https://github.com/tiagosiebler/kucoin-api) |
| Gate.io | `gateio-api` | [tiagosiebler/gateio-api](https://github.com/tiagosiebler/gateio-api) |
| Coinbase | `coinbase-api` | [tiagosiebler/coinbase-api](https://github.com/tiagosiebler/coinbase-api) |
| Kraken | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## Licence

MIT
