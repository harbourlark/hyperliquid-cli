# Security Policy

## Scope

`hyperliquid-cli` runs public market data commands (including the `imbalance`, `funding`, and `screener` market intelligence commands) and read-only wallet lookups without a private key. All mutating order and leverage commands run in **dry-run mode by default** and only sign or broadcast requests when `--live` is passed explicitly alongside `HYPERLIQUID_PRIVATE_KEY`.

## Key Handling Best Practices

- Always use a dedicated Hyperliquid API (agent) wallet with zero withdrawal permissions and only the minimum permissions needed for your workflow, rather than your primary wallet key.
- Where your infrastructure or centralised exchange APIs support IP restrictions, apply strict IP whitelists and grant only the minimum API key permissions required.
- Store keys in environment variables or a secret manager. Never commit `.env` files or pass private keys directly on the command line where they can be captured in shell history.
- Keep `--max-notional` enabled as a local safety guard, and validate every order flow in default dry-run mode and on `--testnet` before passing `--live` on mainnet.

## Reporting a Vulnerability

Please report security issues privately via [GitHub Security Advisories](https://github.com/harbourlark/hyperliquid-cli/security/advisories/new) or open an issue without disclosing sensitive exploit details publicly.
