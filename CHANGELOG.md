# Changelog

## Unreleased

- Added the read-only `vwap` command and library helpers for daily, weekly, monthly, anchored and rolling VWAP across up to five markets, with standard deviation bands, crossovers and JSON or CSV exports.

- Added the read-only `account-performance` and `funding-payments` commands and library helpers for historical account value, PnL, drawdowns and paginated account funding payments across accounts and subaccounts, with JSON and CSV exports.

- Added the read-only `discover` command and `fetchMarketDiscovery()` and `discoveryToCsv()` library helpers for searching perpetual markets by category, name and keywords across the main DEX and HIP-3, with category summaries and JSON or CSV exports.

- Added the read-only `twap-history` and `twap-fills` commands and `fetchTwapHistory()`, `fetchTwapFills()` and `twapToCsv()` library helpers for TWAP orders, execution progress and paginated fills, with filters and JSON or CSV exports.

- Added the read-only `order-history` and `order-status` commands and `fetchOrderHistory()` and `fetchOrderStatus()` library helpers, with symbol, status, side and time filters and JSON or CSV exports.

- Added the read-only `margin` and `margin-account` commands and `fetchMarginReport()` and `fetchAccountMargin()` library helpers for margin tiers, initial and maintenance margin, and account margin across native and HIP-3 perpetuals, with JSON and CSV exports.

- Added the read-only `ledger` command and `fetchLedger()` library helper for paginated deposits, withdrawals and transfers across wallets and subaccounts, with filters, exact per-token summaries, consolidated internal transfers and JSON or CSV exports.

- Added the read-only `watch` command and `watchMarkets()` library helper for live WebSocket prices, order book imbalance, trade volume, price and large-trade alerts, and JSON Lines recording.

- Added the read-only `portfolio` command and library helpers for spot, native and HIP-3 perpetual, vault, staking and subaccount balances, with account-mode-aware totals, CSV and JSON exports and snapshot comparison.

- Added `candles` and `funding-history` commands and library helpers to download Hyperliquid historical data with automatic pagination and CSV or JSON export, plus `examples/hyperliquid-history.ts`.

- Fixed `mids --symbols`: requested symbols are resolved through the SDK, so `KPEPE`, `HYPE/USDC` and `XYZ:TSLA` now match `kPEPE`, `@107` and `xyz:TSLA`. Previously `HYPE/USDC` was dropped and `xyz:TSLA` returned an empty table with exit code 0. A requested symbol with no mid now reports an error.
- Added active HIP-3 builder-deployed perpetuals to the default `mids` list, `markets`, `funding` and `screener`, and left delisted perpetuals out of the default `mids` list.
- Fixed HIP-3 dry-run `market`, `limit` and `close` previews, which had no `midPrice`; HIP-3 `market` orders now get an estimated notional and are checked against `--max-notional`.
- Unknown symbol errors now explain the accepted perpetual, spot and HIP-3 formats instead of the SDK's `refreshAssetMetadata()` hint, and plain-object SDK rejections no longer print as `[object Object]`.
- Added `resolveSymbol`, `loadMidsWithHip3`, `midForAsset`, `listHip3Dexs`, `hip3DexOf`, `fetchAllPerpAssetContexts`, `describeError` and `formatHyperliquidError` to the library entry point.
- Added `examples/hyperliquid-symbols.ts`, `tsconfig.examples.json` and `npm run typecheck:examples`, plus offline tests for symbol and error helpers.
- Documented Hyperliquid symbol formats and the example in the README.

### Earlier unreleased changes

- Fixed `mids` without `--symbols`: the default list now shows perpetual coins only, excluding spot books (`@<index>`, `PURR/USDC`) and outcome sides (`#<id>`) that previously filled the alphabetical output. Explicit `--symbols` lookups are unchanged.
- Rewrote the README installation section: this project is distributed from GitHub and is not published to npm, and the `hyperliquid-cli` npm name belongs to an unrelated package. Removed the npm version badge that pointed at that package.
- Added captured mainnet example output, configuration and environment variable examples (including `MAX_NOTIONAL_USD`), more `--json` and `jq` recipes with a JSON shape table, expanded security notes for signing commands, and a troubleshooting and FAQ section. Corrected troubleshooting messages and programmatic import paths to match the built clone.

## 0.2.0

- Added a pure, typed analytics module (`src/analytics.ts`) for Hyperliquid market intelligence: order book spread, micro-price, depth, and notional imbalance with percentage depth bands; perpetual snapshots with hourly, 8h, and annualised funding, 24h change, premium, and turnover; funding extremes ranking; and a perpetuals volume and open-interest screener.
- Added CLI commands `imbalance <SYMBOL>`, `funding`, and `screener`, each with `--json` output, strict input validation, and exit code `2` for invalid usage or input. All v0.1.0 commands are unchanged.
- Added SDK-backed helpers `fetchOrderBookMetrics`, `fetchPerpSnapshots`, `fetchFundingRanking`, and `fetchScreener`.
- Added package exports for the root entry and `hyperliquid-cli/analytics`.
- Added an offline `node:test` unit test suite (`npm test`), wired into `prepublishOnly` and GitHub Actions CI.
- Expanded the live mainnet smoke test (`npm run smoke`) to cover the v0.2.0 commands and exit codes.
- Expanded `README.md` with market intelligence usage, exit codes, programmatic analytics examples, and testing instructions.
- Documentation improvements previously staged under 0.1.1 (expanded README, smoke test, `SECURITY.md`, `CONTRIBUTING.md`) ship as part of 0.2.0.

## 0.1.0

- Initial release: TypeScript CLI and library for Hyperliquid perpetuals (`mids`, `book`, `markets`, `account`, `orders`, `fills`, `limit`, `market`, `close`, `cancel`, `cancel-all`, `leverage`) powered by `@siebly/hyperliquid-api`.
