# Contributing

Contributions, bug reports, and documentation improvements are welcome.

## Local Development

Requires Node.js 20+.

```bash
npm install
npm run typecheck
npm run build
npm run smoke
```

## Guidelines

- Keep all Hyperliquid REST and signing calls inside `@siebly/hyperliquid-api`; never hardcode exchange API or WebSocket URLs or raw `fetch` calls.
- Reuse exported TypeScript types from `@siebly/hyperliquid-api` rather than introducing unsafe casts.
- Preserve the dry-run-by-default behaviour and `--max-notional` safety guard on all mutating commands.
- Verify `npm run typecheck && npm run build && npm run smoke` passes before opening a pull request.
