# hyperliquid-cli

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
- **Historical data exports**: `candles` and `funding-history` download Hyperliquid historical data with automatic pagination, as JSON or CSV.
- **Account ledger**: `ledger` exports and summarises deposits, withdrawals and transfers across wallets and subaccounts, with optional consolidation of transfers between them.
- **Read-only wallet inspection**: check `account`, `orders`, and `fills` for any Hyperliquid address (`--address 0x...`).
- **Combined wallet portfolio**: `portfolio` values spot balances, native and HIP-3 perpetuals, vault deposits, HYPE staking and subaccounts, with CSV and JSON exports and snapshot comparison.
- **Dry-run-first order lifecycle**: `limit`, `market`, `close`, `cancel`, `cancel-all`, and `leverage` resolve the Hyperliquid asset index, fetch live reference mids, enforce `--max-notional` (default `$1000`), and print the exact typed request payload unless `--live` is passed explicitly.
- **Mainnet and testnet support**: pass `--testnet` (or set `HYPERLIQUID_TESTNET=true`) to target Hyperliquid testnet.
- **Human tables or JSON output**: pass `--json` on any command for shell automation, CI checks, or piping into `jq`.
- **Importable TypeScript library**: reuse the same typed helpers (`createClient`, `fetchMarkets`, `fetchOrderBook`, `executeLimitOrder`, etc.) in Node.js scripts, and import the pure analytics functions from the package root or its `./analytics` subpath.

## Installation

Requires Node.js 20 or newer.

This project is distributed from GitHub and is **not published to npm**. The `hyperliquid-cli` name on the npm registry belongs to an unrelated project, so `npm install hyperliquid-cli` and `npx hyperliquid-cli` do not install this CLI. Clone and build from source instead:

```bash
git clone https://github.com/harbourlark/hyperliquid-cli.git
cd hyperliquid-cli
npm install
npm run build
npm test
```

Every command is then run through the built entry point:

```bash
node dist/cli.js --help
node dist/cli.js --version
```

To get a `hyperliquid-cli` command on your `PATH`, link the local build (pick a different alias if another tool already uses that name):

```bash
npm link
hyperliquid-cli markets --limit 10
```

The examples below use `node dist/cli.js`, which works without linking.

## Quick start

Run public market commands immediately with zero configuration:

```bash
# Top perpetual markets by 24h volume
node dist/cli.js markets --limit 6

# Live mid prices for selected coins
node dist/cli.js mids --symbols BTC,ETH,SOL,HYPE

# L2 order book snapshot with spread in bps
node dist/cli.js book BTC --depth 4

# Order book imbalance, spread, and depth bands within 0.1%, 0.5%, and 1% of mid
node dist/cli.js imbalance ETH --depth 20

# Most negative funding rates among markets with at least $1M 24h volume
node dist/cli.js funding --side negative --min-volume 1000000 --limit 5

# Perpetuals screener ranked by open interest
node dist/cli.js screener --sort oi --limit 5

# Read-only account summary, open orders, and fills for any address
node dist/cli.js account --address 0x0000000000000000000000000000000000000000
node dist/cli.js orders --address 0x0000000000000000000000000000000000000000
node dist/cli.js fills --address 0x0000000000000000000000000000000000000000 --limit 10
```

### Example output

Captured from read-only Hyperliquid mainnet commands on 27 December 2026. Live values change constantly, so your output will differ.

```text
$ node dist/cli.js markets --limit 6
SYMBOL  MARK       FUNDING 8H  OPEN INTEREST  24H VOL   MAX LEV
------  ---------  ----------  -------------  --------  -------
BTC     49,604.00  +0.0061%    $2.51B         $1.42B    40x
ETH     1,589.70   -0.0016%    $1.04B         $225.09M  25x
SOL     60.2096    +0.0080%    $293.11M       $106.26M  20x
ZEC     806.4000   +0.0100%    $296.61M       $89.83M   10x
HYPE    68.9550    +0.0100%    $1.31B         $80.70M   10x
XMR     389.2500   -0.0132%    $49.72M        $21.23M   5x

$ node dist/cli.js book BTC --depth 4
BTC L2 Order Book (spread: 0.20 bps)
BID SIZE  BID PX     ASK PX     ASK SIZE
--------  ---------  ---------  --------
2.6750    49,595.00  49,596.00  13.1893
2.0031    49,594.00  49,597.00  0.0120
0.1762    49,593.00  49,598.00  0.2610
0.0005    49,592.00  49,599.00  3.4003

$ node dist/cli.js imbalance ETH --depth 20
ETH order book analytics (20 levels per side, pressure: bid-heavy)
Best bid: 1,589.30 | Best ask: 1,589.40 | Mid: 1,589.35 | Micro-price: 1,589.38
Spread: 0.63 bps | Imbalance: +0.158 | Bid depth: $7.62M (437 orders) | Ask depth: $5.54M (300 orders)
BAND     BID SIZE    ASK SIZE    BID USD  ASK USD  IMBALANCE
-------  ----------  ----------  -------  -------  ---------
+/-0.1%  3,501.7466  2,556.8058  $5.56M   $4.07M   +0.155
+/-0.5%  4,796.8969  3,483.4365  $7.62M   $5.54M   +0.158
+/-1%    4,796.8969  3,483.4365  $7.62M   $5.54M   +0.158

$ node dist/cli.js funding --side negative --min-volume 1000000 --limit 5
Hyperliquid funding (negative): 37 markets, 24 positive, 13 negative, median hourly +0.0013%
SYMBOL   MARK      FUNDING 1H  FUNDING 8H  ANNUALISED  OPEN INTEREST  24H VOL
-------  --------  ----------  ----------  ----------  -------------  -------
INIT     0.242820  -0.5000%    -4.0000%    -4380.00%   $1.42M         $5.96M
BIGTIME  0.005381  -0.3292%    -2.6336%    -2883.78%   $1.19M         $3.08M
MOVE     0.004307  -0.0773%    -0.6181%    -676.80%    $824.9K        $2.01M
DYM      0.008440  -0.0375%    -0.2996%    -328.11%    $309.6K        $1.11M
kPEPE    0.003793  -0.0062%    -0.0498%    -54.51%     $14.87M        $5.76M

$ node dist/cli.js screener --sort oi --limit 5
SYMBOL  MARK       24H CHG  24H VOL   OPEN INTEREST  VOL/OI  FUNDING ANN  PREMIUM    MAX LEV
------  ---------  -------  --------  -------------  ------  -----------  ---------  -------
BTC     49,596.00  +1.41%   $1.42B    $2.51B         0.56    +6.45%       -4.29 bps  40x
HYPE    68.9350    -0.17%   $80.70M   $1.31B         0.06    +10.95%      +0.00 bps  10x
ETH     1,589.30   +1.69%   $225.10M  $1.03B         0.22    -2.19%       -5.03 bps  25x
ZEC     806.1500   +0.59%   $89.83M   $296.51M       0.30    +10.95%      +0.00 bps  10x
SOL     60.2000    +0.74%   $106.28M  $293.06M       0.36    +8.47%       -4.88 bps  20x
```

Verify everything against live Hyperliquid mainnet (read-only and dry-run, zero keys required):

```bash
npm run smoke
```

## Command reference

| Command | Arguments & flags | Key required | Description |
| --- | --- | --- | --- |
| `mids` | `[--symbols BTC,ETH,SOL] [--limit 25]` | No | Fetch live mid prices for active perpetuals including HIP-3 (alphabetical, spot and outcome coins excluded), or for selected perpetual, spot or HIP-3 symbols |
| `book` | `<SYMBOL> [--depth 10]` | No | Fetch L2 order book bids, asks, and spread in bps |
| `markets` | `[--sort volume\|oi\|funding] [--limit 20]` | No | List perpetual markets, including HIP-3, sorted by 24h volume, open interest, or absolute 8h funding |
| `imbalance` | `<SYMBOL> [--depth 20] [--bands 0.1,0.5,1]` | No | Order book spread, micro-price, bid/ask depth, notional imbalance, and depth bands |
| `funding` | `[--side both\|positive\|negative] [--limit 20] [--min-volume 0] [--min-annualised 0]` | No | Rank funding rate extremes with hourly, 8h, and annualised funding |
| `screener` | `[--sort volume\|oi\|turnover\|change\|funding\|premium] [--limit 20] [--min-volume 0] [--min-oi 0] [--min-change 0]` | No | Screen perpetuals by volume, open interest, turnover, 24h change, funding, or premium |
| `watch` | `[--symbols BTC,ETH,SOL] [--every 5] [--duration 0] [--depth 20] [--alert-percent 1] [--large-trade 100000] [--json] [--output FILE]` | No | Stream live prices, spreads, order book imbalance and trade volume, with optional price and large-trade alerts |
| `candles` | `<SYMBOL> [--interval 1h] [--hours 24 \| --start DATE] [--end DATE] [--json \| --csv] [--output FILE]` | No | Download historical OHLCV candles for perpetual, spot or HIP-3 markets |
| `funding-history` | `<SYMBOL> [--hours 168 \| --start DATE] [--end DATE] [--json \| --csv] [--output FILE]` | No | Download paginated historical funding rates for a perpetual market |
| `account` | `[--address 0x...]` | No (address only) | Show margin summary and open positions for an address |
| `portfolio` | `[--address 0x...] [--subaccounts] [--orders] [--json \| --csv] [--output FILE]` | No (address only) | Read spot, perpetuals across all DEXs, vaults, staking and optional subaccounts |
| `ledger` | `[--address 0x...] [--subaccounts] [--consolidate] [--hours 720] [--group day] [--json] [--csv] [--output FILE]` | No (address only) | Read and export deposits, withdrawals, transfers and vault movements |
| `orders` | `[--address 0x...]` | No (address only) | List open resting orders for an address |
| `order-history` | `[--address 0x...] [--symbols BTC,ETH] [--status open,filled,cancelled,rejected] [--side buy\|sell] [--hours 24 \| --start DATE] [--end DATE] [--limit 50] [--oldest-first] [--json \| --csv] [--output FILE]` | No (address only) | Read, filter and export historical orders |
| `order-status` | `<ORDER_ID\|CLIENT_ORDER_ID> [--address 0x...] [--json \| --csv] [--output FILE]` | No (address only) | Look up an order by exchange ID or client order ID |
| `twap-history` | `[--address 0x...] [--symbols BTC,ETH] [--status active] [--side buy\|sell] [--twap-id 123] [--hours 24 \| --start DATE] [--end DATE] [--limit 50] [--oldest-first] [--json \| --csv] [--output FILE]` | No (address only) | Read and export TWAP orders and execution progress |
| `twap-fills` | `[--address 0x...] [--symbols BTC,ETH] [--side buy\|sell] [--twap-id 123] [--hours 168 \| --start DATE] [--end DATE] [--limit 50] [--oldest-first] [--json \| --csv] [--output FILE]` | No (address only) | Read and export paginated TWAP execution fills |
| `discover` | `[--category stocks,commodities] [--search TEXT] [--dexes main,xyz] [--sort volume\|oi\|change\|funding\|symbol] [--min-volume 0] [--limit 50] [--summary] [--json \| --csv] [--output FILE]` | No | Discover perpetual markets by asset category, company name or keyword |
| `account-performance` | `[--address 0x...,0x...] [--subaccounts] [--period day,week,month,all-time] [--scope combined\|perpetuals\|both] [--series] [--json \| --csv] [--output FILE]` | No (address only) | Read and export historical account value, PnL and drawdowns |
| `funding-payments` | `[--address 0x...,0x...] [--subaccounts] [--symbols BTC,ETH] [--direction received\|paid] [--hours 168 \| --start DATE] [--end DATE] [--group market\|day\|month\|account] [--summary] [--max-pages 30] [--limit 30] [--json \| --csv] [--output FILE]` | No (address only) | Read, filter and export account funding payments |
| `fills` | `[--address 0x...] [--limit 20]` | No (address only) | List recent fills for an address |
| `limit` | `<SYMBOL> <buy\|sell> <SIZE> <PRICE> [--tif GTC\|IOC] [--post-only] [--reduce-only] [--cloid 0x...] [--max-notional 1000] [--live]` | Only with `--live` | Preview or place a limit order |
| `market` | `<SYMBOL> <buy\|sell> <SIZE> [--slippage 0.01] [--reduce-only] [--cloid 0x...] [--max-notional 1000] [--live]` | Only with `--live` | Preview or place an IOC market order with slippage protection |
| `close` | `<SYMBOL> [--size <SIZE>] [--slippage 0.01] [--cloid 0x...] [--live]` | Only with `--live` | Preview or close an open perpetual position |
| `cancel` | `<SYMBOL> --oid <ID> \| --cloid <0x...> [--live]` | Only with `--live` | Preview or cancel a single order by OID or client order ID |
| `cancel-all` | `[--symbol <SYMBOL>] [--address 0x...] [--live]` | Only with `--live` | Preview or cancel all open orders (optionally filtered by symbol) |
| `leverage` | `<SYMBOL> <1..100> [--isolated] [--live]` | Only with `--live` | Preview or update cross/isolated leverage for a market |
| `--help`, `-h` | | No | Print the built-in usage summary |
| `--version`, `-v` | | No | Print the CLI version |

Value flags accept either `--limit 10` or `--limit=10`. `--max-notional` applies to `limit` and `market`; reduce-only orders skip the notional check.

### Global flags & environment variables

| Flag / env var | Default | Description |
| --- | --- | --- |
| `--testnet` / `HYPERLIQUID_TESTNET=true` | `false` | Target Hyperliquid testnet instead of mainnet |
| `--json` | `false` | Emit machine-readable JSON for piping into `jq` or scripts |
| `--max-notional <USD>` | `1000` | Reject `limit` and `market` orders whose estimated USD notional exceeds this cap |
| `MAX_NOTIONAL_USD` | `1000` | Default notional cap when `--max-notional` is omitted |
| `--live` | `false` | Sign and broadcast mutating requests (dry-run when omitted) |
| `HYPERLIQUID_PRIVATE_KEY` | unset | Dedicated Hyperliquid API/agent wallet private key (only needed with `--live`) |
| `HYPERLIQUID_ACCOUNT_ADDRESS` | unset | Master account address when signing via an API/agent wallet or reading account data |

The CLI reads environment variables from the process environment. It does not load `.env` files itself, so export variables in your shell or start Node.js with `node --env-file=.env dist/cli.js ...` on Node.js 20.6 or newer (keep any `.env` file out of version control).

### Configuration examples

```bash
# Always query testnet in this shell session
export HYPERLIQUID_TESTNET=true
node dist/cli.js markets --limit 5

# Use one address for every account lookup
export HYPERLIQUID_ACCOUNT_ADDRESS=0x0000000000000000000000000000000000000000
node dist/cli.js account
node dist/cli.js orders --json | jq 'length'

# Lower the default notional guard for dry-runs
MAX_NOTIONAL_USD=250 node dist/cli.js market BTC buy 0.01
```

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

### Historical Hyperliquid data: candles and funding history

Download Hyperliquid OHLCV candles or funding rates without an API key. Candles work for perpetuals (`BTC`), spot pairs (`HYPE/USDC`) and HIP-3 markets (`xyz:TSLA`). Funding history works for perpetuals, including HIP-3 markets.

```bash
# Last 24 hours of one-hour BTC candles
node dist/cli.js candles BTC

# One week of four-hour candles for a spot pair, saved as CSV
node dist/cli.js candles HYPE/USDC --interval 4h --hours 168 --csv --output hype-usdc-4h.csv

# Daily candles for a fixed date range, as JSON
node dist/cli.js candles xyz:TSLA --interval 1d --start 2026-12-01 --end 2026-12-15 --json

# 30 days of funding rates, with every page fetched automatically
node dist/cli.js funding-history BTC --hours 720 --csv > btc-funding.csv
```

- `--start` and `--end` accept a date such as `2026-12-01`, read as midnight UTC, or a timestamp with a time zone such as `2026-12-01T08:00:00Z` or `2026-12-01T09:00:00+01:00`. Both boundaries are inclusive; a date passed to `--end` is the beginning of that day. An end time in the future is limited to the current time.
- Without `--start`, the range is the number of hours before the end: 24 for `candles` and 168 for `funding-history` by default. Use `--hours` to change it, but do not combine `--hours` with `--start`. A single request can cover up to 3650 days of candles or 365 days of funding.
- Hyperliquid retains about the latest 5000 candles per interval. If the returned candles start well after the requested start, the CLI prints a warning to stderr. The newest candle may still be open.
- Hyperliquid returns 500 funding records per request. The CLI requests further pages until the whole range is covered, so long ranges include the most recent records.
- `--json` and `--csv` always contain every returned row, oldest first. A table printed to the terminal shows the latest 30 rows. Funding rates and premiums are decimal fractions, as returned by the API.
- `--output` saves the complete result and never overwrites an existing file.

`examples/hyperliquid-history.ts` downloads 30 days of HYPE spot candles and HYPE funding history through [`@siebly/hyperliquid-api`](https://docs.siebly.com/hyperliquid/):

```bash
npx tsc -p tsconfig.examples.json
node dist-examples/examples/hyperliquid-history.js

# Also save both series as CSV files in an existing directory
mkdir -p historical-data
node dist-examples/examples/hyperliquid-history.js historical-data
```

More developer tools are listed on [siebly.io](https://siebly.io), and the full set of exchange SDKs is on [siebly.com](https://siebly.com).

### `portfolio`: spot, perpetuals, HIP-3, vaults and staking

`portfolio` is a read-only overview of a public Hyperliquid wallet. It estimates values in USDC using spot mark prices, converting tokens and HIP-3 collateral that trade against other quote assets. It covers HyperCore only, not HyperEVM.

```bash
node dist/cli.js portfolio --address 0x... --subaccounts --orders
node dist/cli.js portfolio --address 0x... --csv --output portfolio.csv
node dist/cli.js portfolio --address 0x... --subaccounts --json --output portfolio.json

# Later, compare the current wallet with that saved snapshot
node dist/cli.js portfolio --address 0x... --subaccounts --compare portfolio.json

# Limit perpetual reads to selected HIP-3 DEXs plus the default DEX
node dist/cli.js portfolio --address 0x... --dexes xyz --rest --json
```

- `--subaccounts` adds subaccounts and combines perpetual exposure across accounts.
- `--orders` includes open orders on the default DEX (including spot orders) and HIP-3 DEXs.
- `--dexes xyz,flx` limits perpetual and order reads to the default DEX and the named HIP-3 DEXs. Use `--dexes none` for only the default DEX.
- The CLI reads all perpetual DEXs through one public WebSocket subscription from the [Hyperliquid SDK](https://docs.siebly.com/hyperliquid/). If that subscription fails on a network with at most 20 DEXs, it falls back to REST. `--rest` always uses separate REST requests, which can take considerably longer on testnet.
- Standard accounts add perpetual equity to spot balances. Unified accounts and portfolio margin accounts count their shared spot balances once, while still listing perpetual positions. Negative spot balances are preserved.
- If data or prices are missing, warnings go to stderr and JSON sets `complete` to `false`. Add `--testnet` to read testnet.
- `--output` never overwrites an existing file and creates the new file with permissions restricted to its owner.
- `--compare` requires the same address, network, subaccount setting and DEX selection. Changes include transfers and are not trading profit. With `--csv`, the output contains the changes instead of the current holdings.

In the full CSV export, only rows with `included_in_total=true` contribute to the wallet total. Position and order rows are informational.

### `ledger`: deposits, withdrawals and transfers

`ledger` downloads Hyperliquid deposits, withdrawals, transfers and vault movements through the [Hyperliquid SDK](https://docs.siebly.com/hyperliquid/). It needs only public addresses and defaults to the last 30 days.

```bash
node dist/cli.js ledger --address 0x... --type deposit,withdraw --csv --output deposits.csv
node dist/cli.js ledger --address 0x... --start 2026-12-01 --end 2026-12-15 --token USDC --group day
node dist/cli.js ledger --address 0xA...,0xB... --subaccounts --consolidate --json
```

- Filter with `--type`, `--token`, `--direction` (`in`, `out`, `internal` or `other`), `--counterparty` and `--min-amount`. Use commas to select several types, tokens or directions.
- `--subaccounts` includes the subaccounts of each address. Add `--consolidate` to show a transfer between selected accounts once, as an internal movement.
- `--group` groups exact decimal totals by `type`, UTC `day` or `month`, `account` or `token`.
- The command fetches up to 30 pages per account by default. Change this with `--max-pages`. If the result is incomplete, it still writes the collected data, sets `complete` to `false` in JSON and exits with code 1.
- `--output` never overwrites an existing file.

Libraries can call `fetchLedger(client, options)` with the same options.

### `watch`: live prices, order flow and alerts

```sh
hyperliquid-cli watch --symbols BTC,ETH,PURR/USDC --every 5 --duration 60
hyperliquid-cli watch --symbols BTC --alert-percent 0.5 --large-trade 100000
hyperliquid-cli watch --symbols BTC,ETH --json --output watch.jsonl
```

The read-only `watch` command streams perpetual, spot and HIP-3 markets over WebSocket. It prints a snapshot every five seconds by default and runs until Ctrl+C unless `--duration` sets a number of seconds. With `--json`, each event is one JSON line, ending with a `summary` event. `--output` records the same events to a new JSON Lines file and never overwrites an existing file.

`--alert-percent` reports when the mid price moves by at least that percentage above or below the first mid price received. It alerts again only after the price returns within the range or crosses to the other side. `--large-trade` reports individual trades whose price multiplied by size reaches the given value. Trade totals exclude the initial historical trades sent when subscribing. A market is marked stale if it has received no update for 30 seconds or the connection is reconnecting. The SDK reconnects automatically.

`--depth` controls how many order book levels are used for bid and ask values, from 1 to 20. Libraries can call `watchMarkets()` with a `signal` and an `onEvent` callback.

### `margin` and `margin-account`: margin tiers and leverage

```sh
# Compare margin at several leverage settings for a default position value of 1000
hyperliquid-cli margin BTC
hyperliquid-cli margin ETH --size 2 --leverage 5
hyperliquid-cli margin xyz:TSLA --notional 5000 --json

# Read a wallet's margin on the default perpetual DEX and a HIP-3 DEX
hyperliquid-cli margin-account --address 0xYOUR_PUBLIC_WALLET --dexes main,xyz --csv --output margin.csv
```

Both commands are read-only. `margin-account` reads every perpetual DEX unless you pass `--dexes`, and keeps each DEX's amounts in its own collateral token. The library exports `fetchMarginReport()` and `fetchAccountMargin()`. For details, see the [Hyperliquid positions API guide](https://docs.siebly.com/hyperliquid/guides/hyperliquid-positions-api.html).

### `order-history` and `order-status`: historical orders

```sh
hyperliquid-cli order-history --address 0xYOUR_ADDRESS --symbols BTC,HYPE/USDC --status cancelled,rejected --hours 24
hyperliquid-cli order-history --address 0xYOUR_ADDRESS --limit 2000 --oldest-first --csv --output orders.csv
hyperliquid-cli order-status 645682049385 --address 0xYOUR_ADDRESS --json
```

These commands are read-only. `order-history` keeps the latest reported state of each order. Time filters apply to the time of that status update. `--status` also accepts exact Hyperliquid statuses, such as `badAloPxRejected`. JSON includes counts and per-symbol summaries for all matched orders, while `--limit` controls the exported order list. Hyperliquid returns only recent order history; the CLI warns when the response reaches 2,000 entries. `--output` creates a new file and fails if the file already exists.



| Code | Meaning |
| --- | --- |
| `0` | Success, help, or version output |
| `1` | Runtime or network failure, or an error in a v0.1.0 command |
| `2` | Invalid usage or input on `imbalance`, `funding`, `screener`, `candles`, `funding-history`, `watch`, `portfolio` or `ledger` (unknown flag, missing value, out-of-range number, unsupported sort) |

### `twap-history` and `twap-fills`: TWAP orders and executions

```sh
hyperliquid-cli twap-history --address 0xYOUR_ADDRESS --status active
hyperliquid-cli twap-history --address 0xYOUR_ADDRESS --symbols BTC,HYPE/USDC --csv --output twaps.csv
hyperliquid-cli twap-fills --address 0xYOUR_ADDRESS --twap-id 123 --hours 168 --json
```

Both commands are read-only and need only a public address. `twap-history` keeps the latest state of each TWAP order and shows execution progress and average price. For active orders, it also reads slice fills to update execution progress. Its time filters apply to the time the TWAP was created. `--status active` selects orders that are activated or waiting for a trigger.

`twap-fills` downloads individual executions and follows further pages automatically. It defaults to the last seven days. JSON output includes per-symbol and per-side summaries of all matched records, before `--limit` is applied. The library exports `fetchTwapHistory()`, `fetchTwapFills()` and `twapToCsv()`. For more examples, see the [Hyperliquid TWAP API guide](https://docs.siebly.com/hyperliquid/guides/hyperliquid-twap-api.html).

### `discover`: find markets by category or name

```sh
hyperliquid-cli discover --summary
hyperliquid-cli discover --category commodities,indices --limit 20
hyperliquid-cli discover --search apple
hyperliquid-cli discover --dexes main,xyz --sort oi --json
hyperliquid-cli discover --category preipo --csv --output preipo.csv
```

`discover` reads active perpetual markets from the main DEX and every HIP-3 DEX without credentials. It groups them by the categories reported by Hyperliquid, such as crypto, stocks, commodities, indices, FX and pre-IPO companies. Search matches the symbol, display name, category and keywords. The default DEX is classified as crypto when Hyperliquid provides no category; HIP-3 markets without a category appear as `uncategorised`.

Use `--summary` for market counts, 24-hour volume, open interest and advancing and declining markets in each category. Summaries include every matching market before `--limit` is applied. Funding sorting uses the absolute hourly funding rate. If some DEXs cannot be read, the command prints the available results and exits with code 2. The library exports `fetchMarketDiscovery()` and `discoveryToCsv()`. See the [Hyperliquid HIP-3 API guide](https://docs.siebly.com/hyperliquid/guides/hyperliquid-hip3-api.html).

### `account-performance` and `funding-payments`: historical account data

```sh
hyperliquid-cli account-performance --address 0x...
hyperliquid-cli account-performance --address 0x...,0x... --subaccounts --scope both --period week,month --json
hyperliquid-cli account-performance --address 0x... --period month --series --csv --output performance.csv
hyperliquid-cli funding-payments --address 0x... --hours 168 --group market
hyperliquid-cli funding-payments --address 0x... --subaccounts --start 2026-12-01 --end 2026-12-08 --group day --json
hyperliquid-cli funding-payments --address 0x... --symbols BTC,xyz:TSLA --direction paid --csv --output funding.csv
```

Both commands read public account data through [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api). Pass one or more comma-separated public addresses to `--address`, or set `HYPERLIQUID_ACCOUNT_ADDRESS`. Add `--subaccounts` to include subaccounts, or `--testnet` to query Testnet.

`account-performance` compares the account over the last day, week, month and all time. By default it reads the combined account; use `--scope perpetuals` for perpetual accounts only, or `--scope both` for both. The value change includes deposits and withdrawals, while the PnL series reported by Hyperliquid measures trading results. Maximum PnL drawdown is the largest decline, in USDC, from a previous peak in the sampled PnL series. The actual decline between samples may be larger. Add `--series` to export every returned sample; a missing value means Hyperliquid returned no point for that series at that timestamp. Totals across several accounts include only accounts with both value and PnL data, and their sampling times can differ.

`funding-payments` downloads the funding paid or received by an account over the last seven days by default. Positive amounts were received and negative amounts were paid, in USDC. It follows further pages automatically and removes overlapping records at page boundaries. Use `--max-pages` to change the limit of 30 pages per account. The `funding-history` command reads market funding rates instead. Group payments by market, UTC day, UTC month or account with `--group`, or omit individual entries and group by market with `--summary`. Symbol and direction filters apply before totals are calculated.

Output files are created with private permissions and never overwrite an existing file. If some data cannot be read, both commands print the available results, write warnings to standard error and exit with code 1. Check that `complete` is `true` in JSON output before importing a report. The library exports `fetchAccountPerformance()`, `fetchFundingPayments()` and `accountHistoryToCsv()`. See the [Hyperliquid portfolio API guide](https://docs.siebly.com/hyperliquid/guides/hyperliquid-portfolio-api.html) and the [Hyperliquid funding rate API guide](https://docs.siebly.com/hyperliquid/guides/hyperliquid-funding-rate-api.html).

### `vwap`: daily, weekly, monthly and anchored VWAP

```sh
# Compare several markets and VWAP periods
hyperliquid-cli vwap --symbols BTC,ETH,HYPE/USDC --modes daily,weekly,monthly

# VWAP anchored to a UTC time, exported for every candle
hyperliquid-cli vwap BTC --modes anchored --anchor 2026-12-01 --interval 1h --end 2026-12-03 --csv

# Rolling and daily VWAP, with the final value of each period
hyperliquid-cli vwap SOL --modes daily,rolling --window 24 --summary --json
```

Supports up to five perpetual, Spot or HIP-3 markets. Daily periods reset at 00:00 UTC, weekly periods on Monday and monthly periods on the first day of the month. The default is daily VWAP for the current day and the previous two days. Monthly VWAP defaults to the current month. `--modes all` includes daily, weekly, monthly and rolling VWAP, plus anchored VWAP when `--anchor` is set.

VWAP uses the typical price of each closed candle unless `--source close` or `--source ohlc4` is selected. `--bands` sets standard deviation multipliers and defaults to 1 and 2. `--end` is exclusive. CSV contains every candle by default, or one row per period with `--summary`. Use `--series --json` to include every calculated candle in JSON. The command uses only public market data.

The `fetchVwap()`, `planVwap()`, `buildVwap()` and `vwapToCsv()` functions are exported by the library.

## Order & leverage commands (dry-run by default)

Every mutating command runs in **dry-run mode** unless `--live` is passed. It resolves the Hyperliquid asset index, checks the live mid price, validates `--max-notional`, and prints the typed request without signing or broadcasting:

```bash
# Dry-run a post-only limit buy (no key needed)
node dist/cli.js limit ETH buy 0.1 1500 --post-only

# Dry-run a market order with a custom notional guard
node dist/cli.js market SOL buy 1 --slippage 0.01 --max-notional 500

# Dry-run a leverage update
node dist/cli.js leverage BTC 5

# Dry-run cancelling an order by OID or client order ID
node dist/cli.js cancel ETH --oid 123456789
node dist/cli.js cancel ETH --cloid 0x00000000000000000000000000000001
```

Example dry-run output (mainnet, 27 December 2026):

```json
{
  "dryRun": true,
  "network": "mainnet",
  "action": "limit",
  "symbol": "ETH",
  "assetId": 1,
  "midPrice": "1589.35",
  "estimatedNotionalUsd": 150,
  "request": {
    "symbol": "ETH",
    "side": "buy",
    "size": "0.1",
    "price": "1500",
    "postOnly": true,
    "reduceOnly": false
  }
}
```

Order, cancel, and leverage commands always print JSON, with or without `--json`.

To broadcast a real request, provide `HYPERLIQUID_PRIVATE_KEY` (and `HYPERLIQUID_ACCOUNT_ADDRESS` when signing with a dedicated API/agent wallet) through your environment and pass `--live`. Check the flow on Hyperliquid testnet first:

```bash
# HYPERLIQUID_PRIVATE_KEY is read from the environment, never typed inline
node dist/cli.js limit ETH buy 0.05 2000 --post-only --testnet --live
```

## Scripting with `--json` and `jq`

```bash
# Markets with the largest absolute funding, with the 8h rate
node dist/cli.js markets --sort funding --limit 3 --json | jq '.[] | {symbol, markPx, funding8hPct}'

# BTC top-of-book prices and spread in bps
node dist/cli.js book BTC --depth 1 --json | jq '{bestBid: .bids[0].price, bestAsk: .asks[0].price, spreadBps}'

# Order book pressure label for SOL
node dist/cli.js imbalance SOL --json | jq -r '.pressure'

# Annualised funding for the top funding extremes
node dist/cli.js funding --json | jq '.rows[0:3][] | {symbol, fundingAnnualisedPct}'

# Turnover ranking as CSV
node dist/cli.js screener --sort turnover --min-oi 5000000 --json \
  | jq -r '.[] | [.symbol, .volumeToOiRatio, .openInterestUsd] | @csv'

# Number of open orders for an address
node dist/cli.js orders --address 0x0000000000000000000000000000000000000000 --json | jq 'length'

# Stop a script when a command fails, using the exit code
if ! node dist/cli.js funding --side negative --json > funding.json; then
  echo "funding query failed with exit code $?" >&2
fi
```

Example `jq` output for the funding query:

```json
{
  "symbol": "INIT",
  "fundingAnnualisedPct": -4380
}
{
  "symbol": "BIGTIME",
  "fundingAnnualisedPct": -2892.307596
}
{
  "symbol": "MOVE",
  "fundingAnnualisedPct": -681.8093712
}
```

JSON shapes by command:

| Command | JSON shape |
| --- | --- |
| `mids` | Array of `{ symbol, mid }` |
| `book` | `{ symbol, time, bestBid, bestAsk, spreadBps, bids[], asks[] }` with `price`, `size`, `orders` per level |
| `markets` | Array of `{ symbol, markPx, midPx, fundingHourlyPct, funding8hPct, openInterestUsd, dayVolumeUsd, maxLeverage }` |
| `imbalance` | Metrics object with `spreadBps`, `microPrice`, `imbalance`, `pressure`, depth totals, and `bands[]` |
| `funding` | `{ side, marketsConsidered, positiveCount, negativeCount, medianHourlyPct, rows[] }` |
| `screener` | Array of perpetual snapshots (`markPx`, `change24hPct`, `dayVolumeUsd`, `openInterestUsd`, `volumeToOiRatio`, `fundingAnnualisedPct`, `premiumBps`, `maxLeverage`, ...) |
| `candles` | `{ symbol, market, interval, startTime, endTime, count, candles[], warnings[] }`; candles use the SDK `Candle` fields |
| `funding-history` | `{ symbol, market, startTime, endTime, count, history[], summary, warnings[] }` |
| `account`, `orders`, `fills` | The Hyperliquid API responses as returned through `@siebly/hyperliquid-api` |
| Order and leverage commands | `{ dryRun, network, action, symbol, assetId, request, response? }` |

## Programmatic usage

The library is consumed from the built clone. From a script inside the repository:

```ts
import { createClient, fetchMarkets, executeLimitOrder } from "./dist/index.js";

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

From another project on the same machine, install the clone by path (`npm install /path/to/hyperliquid-cli`), which registers it under the name `hyperliquid-cli` inside that project only, or import the built files by relative path.

Pure analytics on data you already fetched, or live analytics through the SDK client:

```ts
import { createClient, fetchFundingRanking, fetchOrderBookMetrics } from "./dist/index.js";
import { computeOrderBookMetrics } from "./dist/analytics.js";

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

For direct access to every Hyperliquid REST info endpoint, exchange action, and WebSocket subscription, use the underlying SDK [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) and its [documentation](https://docs.siebly.com/hyperliquid/).

## Hyperliquid symbols: perpetuals, spot and HIP-3

Every command that takes a symbol resolves it through the `@siebly/hyperliquid-api` SDK (`resolveAsset()`), which maps display names to the canonical coin that the Hyperliquid API expects and accepts different letter case. You can pass:

| You type | Canonical coin | Market |
| --- | --- | --- |
| `BTC`, `btc` | `BTC` | Default perpetual |
| `kPEPE`, `KPEPE`, `kpepe` | `kPEPE` | Default perpetual with the lowercase `k` prefix |
| `PURR/USDC` | `PURR/USDC` | Spot pair |
| `HYPE/USDC`, `hype/usdc`, `@107` | `@107` | Spot pair (most spot books use an `@<index>` coin) |
| `xyz:TSLA`, `XYZ:TSLA` | `xyz:TSLA` | HIP-3 builder-deployed perpetual |

`mids`, `markets`, `funding` and `screener` include active HIP-3 perpetuals from every builder DEX alongside the default perpetuals, and leave out delisted markets. The default `allMids` response does not contain HIP-3 mids, so the CLI loads each HIP-3 DEX separately. Dry-run `market`, `limit` and `close` previews for HIP-3 markets now show the live mid, and `market` applies the `--max-notional` guard to HIP-3 orders.

```bash
# Spot pairs and HIP-3 markets in one mids lookup
node dist/cli.js mids --symbols KPEPE,PURR/USDC,HYPE/USDC,xyz:TSLA
```

Captured from Hyperliquid mainnet at 23:37 UK on 27 December 2026:

```text
SYMBOL     MID
---------  --------
@107       69.1085
kPEPE      0.003729
PURR/USDC  0.075690
xyz:TSLA   392.6050
```

### Symbol resolution example

`examples/hyperliquid-symbols.ts` resolves perpetual, spot and HIP-3 inputs, reads their mids, books and imbalance, and previews a dry-run HIP-3 market order with the library helpers. It uses public mainnet data only.

```bash
npm run build
npm run typecheck:examples   # tsc --strict over src and examples
npx tsc -p tsconfig.examples.json && node dist-examples/examples/hyperliquid-symbols.js
```

Captured output (27 December 2026, live values change):

```text
Input        Canonical    Kind   Asset ID
BTC          BTC          perp   0
kpepe        kPEPE        perp   15
KPEPE        kPEPE        perp   15
PURR/USDC    PURR/USDC    spot   10000
HYPE/USDC    @107         spot   10107
hype/usdc    @107         spot   10107
@107         @107         spot   10107
xyz:TSLA     xyz:TSLA     hip3   110001
XYZ:TSLA     xyz:TSLA     hip3   110001

Mids for KPEPE, PURR/USDC, HYPE/USDC and xyz:TSLA:
  @107       69.124
  kPEPE      0.00373
  PURR/USDC  0.0756995
  xyz:TSLA   392.645

HYPE/USDC book (@107): best bid 69.128, best ask 69.129, spread 0.14 bps
xyz:TSLA imbalance over 10 levels: 0.087 (balanced)

Dry-run market buy 1 xyz:TSLA: mid 392.645, estimated notional $392.64, dryRun=true

BTCUSDT: Unknown Hyperliquid symbol "BTCUSDT". Use a perpetual such as BTC or kPEPE, a spot pair such as PURR/USDC or HYPE/USDC (or its @index), or a HIP-3 market such as xyz:TSLA.
```

## Testing

```bash
# Offline unit tests (builds first, no network access)
npm test

# Live Hyperliquid mainnet smoke test (read-only and dry-run, no keys required)
npm run smoke
```

## Security & key handling

- Public market and read-only account commands never need a private key. Only `--live` requests sign anything.
- Always use a dedicated Hyperliquid API/agent wallet with no withdrawal or transfer rights and only the minimum permissions needed for your workflow, rather than your primary wallet key. Set `HYPERLIQUID_ACCOUNT_ADDRESS` to the master account address when signing with an agent wallet.
- Where your infrastructure or exchange API supports IP restrictions, apply strict IP whitelists and grant only the minimum API key permissions required.
- Keep private keys in environment variables or a secret manager. Never commit `.env` files, and never type a key inline on the command line, where it can be captured in shared shell histories or process listings.
- Review payloads in default dry-run mode, keep `--max-notional` (or `MAX_NOTIONAL_USD`) at a level you are comfortable with, and use `--testnet` to check that order signing and submission work as expected before passing `--live` on mainnet.
- Revoke or replace an agent wallet from the Hyperliquid app if you suspect its key has been exposed.

See [SECURITY.md](./SECURITY.md) for the full security policy.

## Troubleshooting and FAQ

- **`npm install hyperliquid-cli` or `npx hyperliquid-cli` gives a different tool or an error**: this project is not published to npm, and the npm name belongs to an unrelated package. Clone this repository and run `node dist/cli.js` as described under [Installation](#installation).
- **`Cannot find module ... dist/cli.js`**: run `npm install && npm run build` in the repository root first.
- **`HYPERLIQUID_PRIVATE_KEY is required when --live is passed`**: omit `--live` for dry-run inspection, or export `HYPERLIQUID_PRIVATE_KEY` in your shell environment.
- **`Estimated order notional ($...) exceeds max notional cap ($...)`**: raise `--max-notional` explicitly if the order size is intentional, or reduce the order size.
- **`Provide --address 0x... or set HYPERLIQUID_ACCOUNT_ADDRESS`**: pass `--address 0x...` or set `HYPERLIQUID_ACCOUNT_ADDRESS` for `account`, `orders`, `fills`, or `cancel-all`.
- **`Unknown flag --... for "screener"` with exit code `2`**: the v0.2.0 commands reject flags they do not support. Check the [command reference](#command-reference).
- **`Unknown Hyperliquid symbol "..."`**: the symbol is not a listed Hyperliquid market. Use a perpetual such as `BTC` or `kPEPE`, a spot pair such as `PURR/USDC` or `HYPE/USDC`, or a HIP-3 market such as `xyz:TSLA` (see [Hyperliquid symbols](#hyperliquid-symbols-perpetuals-spot-and-hip-3)). Exchange pair names such as `BTCUSDT` are not Hyperliquid coins.
- **`No mid price returned for ...`**: every requested `mids --symbols` entry resolved, but Hyperliquid returned no mid for it, for example a delisted market. Remove it from the list or check the market on Hyperliquid.
- **Which network am I using?** Mainnet by default. Pass `--testnet` or set `HYPERLIQUID_TESTNET=true`; dry-run and live order output includes a `network` field.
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
