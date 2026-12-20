# hyperliquid-cli

A lightweight TypeScript CLI and library for Hyperliquid perpetuals, built on [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api).

Inspect live mid prices, L2 order books, funding rates, open interest, wallet positions, open orders, and recent fills from the terminal, or submit limit, market, close, cancel, and leverage requests with **dry-run enabled by default** and a configurable USD notional guard.

## Features

- **Public market commands (no key required)**: `mids`, `book`, and `markets` sorted by 24h volume, open interest, or funding rate.
- **Read-only wallet inspection**: `account`, `orders`, and `fills` for any Hyperliquid address (`--address 0x...`).
- **Dry-run-first order lifecycle**: `limit`, `market`, `close`, `cancel`, `cancel-all`, and `leverage` validate symbols, fetch live reference mids, enforce `--max-notional` (default `$1000`), and print the typed request payload unless `--live` is passed explicitly.
- **Mainnet & testnet**: pass `--testnet` (or set `HYPERLIQUID_TESTNET=true`) to target Hyperliquid testnet.
- **Human tables or JSON**: pass `--json` on any command for scripting, piping into `jq`, or shell automation.

## Quick start

Requires Node.js 20+.

```bash
git clone https://github.com/harbourlark/hyperliquid-cli.git
cd hyperliquid-cli
npm install
npm run build
```

Run public commands immediately with zero configuration:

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

## Order & leverage commands

Every mutating command runs in **dry-run mode** by default. It resolves the Hyperliquid asset index, checks the live mid price, validates the notional cap, and prints the exact typed request without signing or broadcasting:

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
# Test on Hyperliquid testnet first
HYPERLIQUID_PRIVATE_KEY=0x... node dist/cli.js limit ETH buy 0.05 2000 --post-only --testnet --live
```

## Security & key handling

- Always use a dedicated Hyperliquid API/agent wallet with only the minimum permissions required for your workflow rather than your primary wallet key.
- Where your infrastructure or exchange API supports IP restrictions, apply strict IP whitelists and grant only the minimum permissions needed.
- Keep private keys in environment variables (never commit `.env` files or pass keys in shared shell histories).
- Verify payloads in default dry-run mode and on `--testnet` before passing `--live` on mainnet.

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

## Documentation & SDK links

- Hyperliquid TypeScript SDK: [`@siebly/hyperliquid-api` on GitHub](https://github.com/sieblyio/hyperliquid-api)
- Hyperliquid SDK documentation: [docs.siebly.com/hyperliquid](https://docs.siebly.com/hyperliquid/)
- Siebly multi-exchange SDK docs: [docs.siebly.com](https://docs.siebly.com/)
- Siebly website: [siebly.io](https://siebly.io) / [siebly.com](https://siebly.com)

## Licence

MIT
