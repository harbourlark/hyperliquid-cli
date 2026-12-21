# Changelog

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
