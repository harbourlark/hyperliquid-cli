# Contributing

Contributions, bug reports, and documentation improvements are welcome.

## Local Development

Requires Node.js 20+.

```bash
npm install
npm run typecheck
npm run build
npm test
npm run smoke
```

## Guidelines

- Keep all Hyperliquid REST and signing calls inside `@siebly/hyperliquid-api`; never hardcode exchange API or WebSocket URLs or raw `fetch` calls.
- Reuse exported TypeScript types from `@siebly/hyperliquid-api` rather than introducing unsafe casts.
- Keep analytics functions in `src/analytics.ts` pure and free of network access so they stay covered by the offline unit tests in `test/`.
- Add or update unit tests for new analytics or validation behaviour.
- Preserve the dry-run-by-default behaviour and `--max-notional` safety guard on all mutating commands.
- Verify `npm run typecheck && npm test && npm run smoke` passes before opening a pull request.

## Security

When documenting or testing signed actions, use a dedicated Hyperliquid API/agent wallet with minimum permissions, apply strict IP whitelists where supported, and never commit private keys. See [SECURITY.md](./SECURITY.md).
