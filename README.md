# hyperliquid-cli

[![npm version](https://img.shields.io/npm/v/hyperliquid-cli.svg)](https://www.npmjs.com/package/hyperliquid-cli)
[![CI](https://github.com/harbourlark/hyperliquid-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/hyperliquid-cli/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-green.svg)](https://nodejs.org/)
[![Licence: MIT](https://img.shields.io/badge/Licence-MIT-yellow.svg)](./LICENSE)

A lightweight **Hyperliquid CLI** and programmatic TypeScript library for Hyperliquid perpetuals, built on the **Hyperliquid TypeScript SDK** [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api). Use it as a terminal tool for the Hyperliquid API, or import its typed helpers into Node.js scripts, bots, and dashboards.

Inspect live mid prices, L2 order books, order book imbalance and depth, funding rate extremes with annualised funding, a perpetuals volume and open-interest screener, wallet positions, open orders, and recent fills directly from your terminal, or prepare and submit limit, market, close, cancel, and leverage requests with **dry-run enabled by default** and a configurable USD notional guard.

## Features

- **Public market commands (zero keys required)**: query `mids`, `book`, and `markets` sorted by 24h volume, open interest, or funding rate.
- **Market intelligence (v0.2.0)**: `imbalance` reports spread, micro-price, bid/ask depth, and notional imbalance with percentage depth bands; `funding` ranks funding extremes with hourly, 8h, and annualised rates; `screener` ranks perpetuals by 24h volume, open interest, turnover (volume/OI), 24h change, funding, or premium.
- **Strict input validation and exit codes**: invalid flags or values on the v0.2.0 commands exit with code `2`, runtime and network failures exit with code `1`, and success exits with `0`.
- **Offline unit tests**: a zero-network `node:test` suite (`npm test`) covers the pure analytics module and CLI argument validation, and runs in GitHub Actions CI on Node.js 20 and 22.
- **Read-only wallet inspection**: check `account`, `orders`, and `fills` for any Hyperliquid address (`--address 0x...`).
- **Dry-run-first order lifecycle**: `limit`, `market`, `close`, `cancel`, `cancel-all`, and `leverage` resolve the Hyperliquid asset index, fetch live reference mids, enforce `--max-notional` (default `$1000`), and print the exact typed request payload unless `--live` is passed explicitly.
- **Mainnet and testnet support**: pass `--testnet` (or set `HYPERLIQUID_TESTNET=true`) to target Hyperliquid testnet.
- **Human tables or JSON output**: pass `--json` on any command for shell automation, CI checks, or piping into `jq`.
- **Importable TypeScript library**: reuse the same typed helpers (`createClient`, `fetchMarkets`, `fetchOrderBook`, `executeLimitOrder`, etc.) in Node.js scripts, and import the pure analytics functions from `hyperliquid-cli` or `hyperliquid-cli/analytics`.

## Quick start

Requires Node.js 20+.

Clone and build from source:

```bash
git clone https://github.com/harbourlark/hyperliquid-cli.git
cd hyperliquid-cli
npm install
npm run build
npm test
```

Run public market commands immediately with zero configuration:

```bash
# Top 15 perpetual markets by 24h volume
node dist/cli.js markets --limit 15

# Live mid prices for selected coins
node dist/cli.js mids --symbols BTC,ETH,SOL,HYPE

# L2 order book snapshot with spread in bps
node dist/cli.js book BTC --depth 8

# Order book imbalance, spread, and depth bands within 0.1%, 0.5%, and 1% of mid
node dist/cli.js imbalance BTC --depth 20

# Most negative funding rates among markets with at least $1M 24h volume
node dist/cli.js funding --side negative --min-volume 1000000 --limit 10

# Perpetuals screener ranked by turnover (24h volume divided by open interest)
node dist/cli.js screener --sort turnover --min-oi 5000000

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
| `imbalance` | `<SYMBOL> [--depth 20] [--bands 0.1,0.5,1]` | No | Order book spread, micro-price, bid/ask depth, notional imbalance, and depth bands |
| `funding` | `[--side both\|positive\|negative] [--limit 20] [--min-volume 0] [--min-annualised 0]` | No | Rank funding rate extremes with hourly, 8h, and annualised funding |
| `screener` | `[--sort volume\|oi\|turnover\|change\|funding\|premium] [--limit 20] [--min-volume 0] [--min-oi 0] [--min-change 0]` | No | Screen perpetuals by volume, open interest, turnover, 24h change, funding, or premium |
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

## Market intelligence commands (v0.2.0)

### `imbalance`: order book imbalance, spread, and depth

```bash
node dist/cli.js imbalance ETH --depth 15 --bands 0.25,0.5,2
node dist/cli.js imbalance SOL --json | jq '{spreadBps, microPrice, imbalance, pressure}'
```

- `spreadBps` is the best ask minus best bid, divided by the mid price, in basis points.
- `microPrice` is the top-of-book size-weighted mid, which leans towards the thinner side.
- `imbalance` is `(bidNotional - askNotional) / (bidNotional + askNotional)` across the analysed levels, from `-1` (all ask liquidity) to `+1` (all bid liquidity). Values above `+0.1` are labelled `bid-heavy`, below `-0.1` `ask-heavy`, and otherwise `balanced`.
- Each depth band sums resting liquidity within the given percentage distance from the mid price.
- `--depth` accepts 1 to 100 levels per side; `--bands` accepts 1 to 10 percentages above 0 and up to 50.

### `funding`: funding rate extremes and annualised funding

```bash
node dist/cli.js funding --limit 15
node dist/cli.js funding --side positive --min-annualised 20
node dist/cli.js funding --json | jq '.rows[] | {symbol, fundingAnnualisedPct}'
```

Hyperliquid perpetual funding is paid every hour. The CLI shows the hourly rate, the 8h equivalent, and the annualised rate (`hourly * 24 * 365`). With `--side both` (default), markets are ranked by absolute funding so the largest positive and negative extremes appear first. The header reports how many markets were considered, how many have positive or negative funding, and the median hourly rate.

### `screener`: perpetuals volume and open-interest screener

```bash
node dist/cli.js screener --sort oi --limit 10
node dist/cli.js screener --sort change --min-volume 5000000
node dist/cli.js screener --sort premium --min-oi 1000000 --json
```

Each row includes mark price, 24h change, 24h notional volume, open interest in USD, turnover (`VOL/OI`), annualised funding, mark premium over the oracle in bps, and maximum leverage. Delisted markets are excluded.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success, help, or version output |
| `1` | Runtime or network failure, or an error in a v0.1.0 command |
| `2` | Invalid usage or input on `imbalance`, `funding`, or `screener` (unknown flag, missing value, out-of-range number, unsupported sort) |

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
# Check the order flow on Hyperliquid testnet first, without risking real money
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

Pure analytics on data you already fetched, or live analytics through the SDK client:

```ts
import { createClient, fetchFundingRanking, fetchOrderBookMetrics } from "hyperliquid-cli";
import { computeOrderBookMetrics, rankFunding, buildPerpSnapshots } from "hyperliquid-cli/analytics";

const client = createClient();

const btc = await fetchOrderBookMetrics(client, "BTC", { depth: 20 });
console.log(btc.spreadBps, btc.imbalance, btc.bands);

const extremes = await fetchFundingRanking(client, { side: "negative", minVolumeUsd: 1_000_000, limit: 10 });
console.log(extremes.rows.map((r) => [r.symbol, r.fundingAnnualisedPct]));

// Pure functions take plain levels or SDK responses and never touch the network
const metrics = computeOrderBookMetrics(
  "TEST",
  Date.now(),
  [{ px: "100", sz: "3" }],
  [{ px: "101", sz: "1" }],
);
```

## Testing

```bash
# Offline unit tests (builds first, no network access)
npm test

# Live Hyperliquid mainnet smoke test (read-only and dry-run, no keys required)
npm run smoke
```

## Security & key handling

- Always use a dedicated Hyperliquid API/agent wallet with zero withdrawal permissions and only the minimum permissions needed for your workflow, rather than your primary wallet key.
- Where your infrastructure or exchange API supports IP restrictions, apply strict IP whitelists and grant only the minimum API key permissions required.
- Keep private keys in environment variables or a secret manager (never commit `.env` files or pass keys in shared shell histories).
- Verify payloads in default dry-run mode, and use `--testnet` as a playground to check that order signing and submission work as expected without risking real money.

See [SECURITY.md](./SECURITY.md) for the full security policy.

## Troubleshooting

- **`HYPERLIQUID_PRIVATE_KEY is required when --live is passed`**: omit `--live` for dry-run inspection, or export `HYPERLIQUID_PRIVATE_KEY` in your shell environment.
- **`Notional exceeds --max-notional`**: raise `--max-notional` explicitly if the order size is intentional, or reduce the order size.
- **`Provide --address 0x...`**: pass `--address 0x...` or set `HYPERLIQUID_ACCOUNT_ADDRESS` for `account`, `orders`, or `fills`.
- **Node version error**: confirm `node -v` is `v20.0.0` or newer.

## Documentation & Siebly SDK ecosystem

For full Hyperliquid API coverage in TypeScript and JavaScript, including REST info endpoints, exchange actions, and WebSocket subscriptions, see the Hyperliquid TypeScript SDK documentation and source:

- Hyperliquid TypeScript SDK: [`@siebly/hyperliquid-api` on GitHub](https://github.com/sieblyio/hyperliquid-api)
- Hyperliquid SDK documentation: [docs.siebly.com/hyperliquid](https://docs.siebly.com/hyperliquid/)
- Siebly multi-exchange SDK docs: [docs.siebly.com](https://docs.siebly.com/)
- Siebly websites: [siebly.io](https://siebly.io) | [siebly.com](https://siebly.com)

Looking for typed TypeScript/JavaScript SDKs across other major exchanges? All 10 active Siebly SDKs share consistent TypeScript conventions:

| Exchange | npm package | GitHub repository |
| --- | --- | --- |
| Hyperliquid | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `binance` | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | `bybit-api` | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | `okx-api` | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | `bitget-api` | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | `kucoin-api` | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `gateio-api` | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | `coinbase-api` | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## Licence

MIT
