import type {
  FrontendOpenOrder,
  PerpAccountSummaryResponse,
  PerpPosition,
  RestClient,
  SpotBalance,
  SpotMetaAndAssetContexts,
  UserAbstraction,
} from "@siebly/hyperliquid-api";
import { describeError } from "./errors.js";
import type { AllDexStates } from "./portfolio-stream.js";

export type WalletPortfolioClient = Pick<
  RestClient,
  | "getPerpDexs"
  | "getAllPerpMetadata"
  | "getSpotAssetContexts"
  | "getUserAbstraction"
  | "getSpotBalances"
  | "getPerpAccountSummary"
  | "getSubAccountsWithAllDexStates"
  | "getUserVaultDeposits"
  | "getStakingSummary"
  | "getFrontendOpenOrders"
>;

export type WalletCategory = "spot" | "perps" | "vaults" | "staking";
export type WalletTotals = Record<WalletCategory, number> & { totalUsdc: number };

export interface WalletPortfolioOptions {
  /** Include the subaccounts of this master address. Default false. */
  includeSubaccounts?: boolean;
  /** Include open orders across the default and HIP-3 perpetual DEXs. Default false. */
  includeOrders?: boolean;
  network?: "mainnet" | "testnet";
  /** HIP-3 DEXs to include alongside the default perpetual DEX. Omit to include every DEX. */
  dexes?: readonly string[];
  /** Optional combined reader. Without it, each DEX is read through REST. */
  loadAllDexStates?: (address: string) => Promise<AllDexStates>;
}

export interface SpotTokenPrice {
  priceUsdc: number;
  /** Spot market used to price the token; null for USDC itself. */
  market: string | null;
}

export interface WalletSpotBalance {
  token: SpotBalance["token"];
  coin: SpotBalance["coin"];
  total: number;
  hold: number;
  available: number;
  priceUsdc: number | null;
  valueUsdc: number | null;
}

export interface WalletPerpAccount {
  /** Empty string for the default perpetual DEX. */
  dex: string;
  collateralToken: number | null;
  collateral: string | null;
  accountValue: number;
  marginUsed: number;
  valueUsdc: number | null;
  /** False when the value is already represented by spot balances or the mode is unknown. */
  includedInTotal: boolean;
}

export interface WalletPosition {
  dex: string;
  coin: PerpPosition["coin"];
  size: number;
  entryPrice: number | null;
  markPrice: number | null;
  liquidationPrice: number | null;
  liquidationDistancePct: number | null;
  leverage: number;
  marginMode: PerpPosition["leverage"]["type"];
  valueUsdc: number | null;
  unrealizedPnlUsdc: number | null;
}

export interface WalletVault {
  vaultAddress: string;
  equityUsdc: number;
  lockedUntil: string | null;
}

export interface WalletStaking {
  delegated: number;
  undelegated: number;
  pendingWithdrawal: number;
  totalHype: number;
  valueUsdc: number | null;
}

export interface WalletOrder {
  dex: string;
  coin: FrontendOpenOrder["coin"];
  oid: FrontendOpenOrder["oid"];
  side: "buy" | "sell";
  size: number;
  limitPrice: number;
  orderType: FrontendOpenOrder["orderType"];
  reduceOnly: boolean;
  isTrigger: boolean;
}

export interface WalletAccount {
  address: string;
  name: string;
  isSubaccount: boolean;
  mode: UserAbstraction | null;
  spot: WalletSpotBalance[];
  perpetuals: WalletPerpAccount[];
  positions: WalletPosition[];
  vaults: WalletVault[];
  staking: WalletStaking | null;
  orders: WalletOrder[];
  totals: WalletTotals;
}

export interface WalletExposure {
  dex: string;
  coin: string;
  netSize: number;
  longValueUsdc: number;
  shortValueUsdc: number;
  netValueUsdc: number;
  unrealizedPnlUsdc: number;
  accounts: number;
}

export interface WalletPortfolio {
  version: 1;
  address: string;
  fetchedAt: string;
  network: "mainnet" | "testnet" | null;
  includeSubaccounts: boolean;
  includeOrders: boolean;
  /** Selected HIP-3 DEXs, or null when every DEX was requested. */
  selectedDexes: string[] | null;
  /** False if any requested data or price was unavailable. Totals then contain only known values. */
  complete: boolean;
  warnings: string[];
  accounts: WalletAccount[];
  exposure: WalletExposure[];
  totals: WalletTotals;
}

export class PortfolioInputError extends Error {}

export function normaliseWalletAddress(address: string): string {
  const value = address.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(value)) {
    throw new PortfolioInputError("Provide a Hyperliquid address with 0x followed by 40 hexadecimal characters.");
  }
  return value.toLowerCase();
}

function numeric(raw: string | number): number {
  const n = Number(raw);
  if ((typeof raw === "string" && raw.trim() === "") || !Number.isFinite(n)) {
    throw new Error("Hyperliquid returned an invalid numeric portfolio value.");
  }
  return n;
}

function nullableNumber(raw: string | null): number | null {
  if (raw === null || raw === undefined) return null;
  return numeric(raw);
}

function positive(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function emptyTotals(): WalletTotals {
  return { spot: 0, perps: 0, vaults: 0, staking: 0, totalUsdc: 0 };
}

function limiter(max: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    while (active < max && queue.length) queue.shift()?.();
  };
  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        active++;
        Promise.resolve()
          .then(fn)
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
}

/**
 * Price spot tokens in USDC by token index. Direct USDC markets are preferred;
 * other quote tokens are converted through their own USDC price.
 */
export function buildSpotPrices(data: SpotMetaAndAssetContexts): Map<number, SpotTokenPrice> {
  const [meta, contexts] = data;
  const byCoin = new Map(contexts.map((c) => [c.coin, c]));
  const usdc = meta.tokens.find((t) => t.index === 0 && t.name === "USDC");
  const prices = new Map<number, SpotTokenPrice>();
  if (!usdc) return prices;
  prices.set(usdc.index, { priceUsdc: 1, market: null });

  while (true) {
    const candidates = new Map<number, SpotTokenPrice & { volume: number }>();
    for (const pair of meta.universe) {
      const [base, quote] = pair.tokens;
      if (prices.has(base)) continue;
      const quotePrice = prices.get(quote);
      const ctx = byCoin.get(pair.name);
      if (!quotePrice || !ctx) continue;
      const px = positive(ctx.markPx) ?? positive(ctx.midPx);
      if (px === null) continue;
      const priceUsdc = px * quotePrice.priceUsdc;
      if (!Number.isFinite(priceUsdc) || priceUsdc <= 0) continue;
      const volume = (positive(ctx.dayNtlVlm) ?? 0) * quotePrice.priceUsdc;
      const current = candidates.get(base);
      if (!current || volume > current.volume) {
        candidates.set(base, { priceUsdc, market: pair.name, volume });
      }
    }
    if (!candidates.size) break;
    for (const [token, c] of candidates) {
      prices.set(token, { priceUsdc: c.priceUsdc, market: c.market });
    }
  }
  return prices;
}

interface AccountSeed {
  address: string;
  name: string;
  isSubaccount: boolean;
}

/**
 * Read-only HyperCore wallet overview. All values are estimates in USDC.
 * HyperEVM assets are not included. Individual SDK requests are not an atomic snapshot.
 */
export async function fetchWalletPortfolio(
  client: WalletPortfolioClient,
  address: string,
  options: WalletPortfolioOptions = {},
): Promise<WalletPortfolio> {
  const user = normaliseWalletAddress(address);
  const includeSubaccounts = options.includeSubaccounts ?? false;
  const includeOrders = options.includeOrders ?? false;
  const run = limiter(8);
  const warnings: string[] = [];

  async function attempt<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await run(fn);
    } catch (err) {
      warnings.push(label + ": " + describeError(err));
      return null;
    }
  }

  const [dexList, allMeta, spotData, subList] = await Promise.all([
    attempt("HIP-3 DEX list", () => client.getPerpDexs()),
    attempt("Perpetual collateral metadata", () => client.getAllPerpMetadata()),
    attempt("Spot prices", () => client.getSpotAssetContexts()),
    includeSubaccounts
      ? run(() => client.getSubAccountsWithAllDexStates({ user })).then(
          (value) => ({ ok: true as const, value }),
          (err: unknown) => {
            warnings.push("Subaccounts: " + describeError(err));
            return { ok: false as const, value: null };
          },
        )
      : Promise.resolve({ ok: true as const, value: null }),
  ]);

  const prices = spotData ? buildSpotPrices(spotData) : new Map<number, SpotTokenPrice>();
  if (!spotData) prices.set(0, { priceUsdc: 1, market: null });
  const tokens = new Map((spotData?.[0].tokens ?? []).map((t) => [t.index, t]));

  const dexs: Array<{ dex: string; collateralToken: number | null }> = [{ dex: "", collateralToken: 0 }];
  (dexList ?? []).forEach((d, i) => {
    if (d && d.name && !dexs.some((x) => x.dex === d.name)) {
      // getAllPerpMetadata() is documented to use the same indexes as getPerpDexs().
      const meta = allMeta && allMeta.length === dexList?.length ? allMeta[i] : undefined;
      dexs.push({ dex: d.name, collateralToken: meta ? meta.collateralToken : null });
    }
  });
  if (allMeta?.[0]) dexs[0]!.collateralToken = allMeta[0].collateralToken;

  let selectedDexes: string[] | null = null;
  if (options.dexes !== undefined) {
    selectedDexes = [];
    for (const raw of options.dexes) {
      const name = raw.trim();
      const exact = dexs.find((d) => d.dex === name && d.dex !== "");
      const matches = dexs.filter((d) => d.dex !== "" && d.dex.toLowerCase() === name.toLowerCase());
      const found = exact ?? (matches.length === 1 ? matches[0] : undefined);
      if (!found) {
        if (!dexList) throw new Error("Could not load HIP-3 DEXs to resolve " + name + ".");
        throw new PortfolioInputError("Unknown or ambiguous HIP-3 DEX: " + name + ".");
      }
      if (!selectedDexes.includes(found.dex)) selectedDexes.push(found.dex);
    }
    selectedDexes.sort();
    const selected = new Set(selectedDexes);
    const kept = dexs.filter((d) => d.dex === "" || selected.has(d.dex));
    dexs.splice(0, dexs.length, ...kept);
  }

  const priceOf = (token: number | null): number | null =>
    token === null ? null : prices.get(token)?.priceUsdc ?? null;

  const seeds: AccountSeed[] = [{ address: user, name: "Main", isSubaccount: false }];
  const subs = new Map<string, NonNullable<typeof subList.value>[number]>();
  for (const sub of subList.value ?? []) {
    const key = sub.subAccountUser.toLowerCase();
    if (key === user || subs.has(key)) continue;
    subs.set(key, sub);
    seeds.push({ address: key, name: sub.name, isSubaccount: true });
  }

  async function loadAccount(seed: AccountSeed): Promise<WalletAccount> {
    const account = seed.address;
    const label = seed.isSubaccount ? "Subaccount " + seed.name + " (" + account + ")" : "Account";
    const sub = subList.value ? subs.get(account) : undefined;
    const localWarnings: string[] = [];

    const [mode, spotResponse, vaultResponse, stakeResponse] = await Promise.all([
      sub?.abstraction !== undefined
        ? Promise.resolve<UserAbstraction>(sub.abstraction)
        : attempt(label + " mode", () => client.getUserAbstraction({ user: account })),
      sub
        ? Promise.resolve(sub.spotState)
        : attempt(label + " spot balances", () => client.getSpotBalances({ user: account })),
      attempt(label + " vault deposits", () => client.getUserVaultDeposits({ user: account })),
      attempt(label + " staking", () => client.getStakingSummary({ user: account })),
    ]);

    let streamed: Map<string, PerpAccountSummaryResponse> | null = null;
    if (!(sub && sub.dexToClearinghouseState.length > 0) && options.loadAllDexStates) {
      try {
        streamed = new Map(await options.loadAllDexStates(account));
      } catch (err) {
        if (dexs.length > 20) {
          warnings.push(label + " all-DEX perpetuals: " + describeError(err) + ". Only the default DEX was read; use --dexes to select HIP-3 DEXs.");
          streamed = new Map();
          const main = await attempt(label + " default DEX perpetuals", () => client.getPerpAccountSummary({ user: account }));
          if (main) streamed.set("", main);
        }
      }
    }

    // The combined subaccount response omits empty DEXs. An entirely empty list is
    // ambiguous, so read those accounts individually.
    const bulk = sub && sub.dexToClearinghouseState.length > 0
      ? new Map<string, PerpAccountSummaryResponse>(sub.dexToClearinghouseState)
      : streamed;

    const dexResults = await Promise.all(
      dexs.map(async ({ dex }) => {
        const params = dex ? { user: account, dex } : { user: account };
        const dexLabel = label + " " + (dex || "default DEX");
        let state: PerpAccountSummaryResponse | null = null;
        if (bulk) {
          state = bulk.get(dex) ?? null;
        }
        if (!bulk) {
          state = await attempt(dexLabel + " perpetuals", () => client.getPerpAccountSummary(params));
        }
        const orders = includeOrders
          ? await attempt(dexLabel + " open orders", () => client.getFrontendOpenOrders(params))
          : null;
        return { dex, state, orders };
      }),
    );

    if (!seed.isSubaccount && mode === null && !spotResponse && dexResults.every((d) => !d.state)) {
      throw new Error("Could not load Hyperliquid wallet " + user + ". " + [...new Set(warnings)].join("; "));
    }

    const unified = mode === "unifiedAccount" || mode === "portfolioMargin";
    const countPerps = mode !== null && !unified;
    if (mode === null) {
      localWarnings.push(label + ": account mode is unavailable; perpetual equity was excluded from totals to avoid double counting.");
    } else if (mode === "dexAbstraction") {
      localWarnings.push(label + ": discontinued DEX abstraction mode; check the separate spot and perpetual values, which may overlap.");
    }

    const totals = emptyTotals();
    const unpriced = new Set<string>();
    const spot: WalletSpotBalance[] = [];
    for (const b of spotResponse?.balances ?? []) {
      const total = numeric(b.total);
      const hold = numeric(b.hold);
      if (total === 0 && hold === 0) continue;
      const priceUsdc = priceOf(b.token);
      const valueUsdc = priceUsdc === null ? null : total * priceUsdc;
      if (valueUsdc === null) unpriced.add(b.coin);
      else totals.spot += valueUsdc;
      spot.push({ token: b.token, coin: b.coin, total, hold, available: total - hold, priceUsdc, valueUsdc });
    }
    spot.sort((a, b) => Math.abs(b.valueUsdc ?? 0) - Math.abs(a.valueUsdc ?? 0));

    const perpetuals: WalletPerpAccount[] = [];
    const positions: WalletPosition[] = [];
    const orders: WalletOrder[] = [];
    const seenOrders = new Set<number>();

    for (const result of dexResults) {
      const config = dexs.find((d) => d.dex === result.dex)!;
      const collateralToken = config.collateralToken;
      const collateralPrice = priceOf(collateralToken);
      const convert = (n: number): number | null =>
        collateralPrice === null ? (n === 0 ? 0 : null) : n * collateralPrice;

      if (result.state) {
        const state = result.state;
        const accountValue = numeric(state.marginSummary.accountValue);
        const valueUsdc = convert(accountValue);
        const active = state.assetPositions.map((p) => p.position).filter((p) => numeric(p.szi) !== 0);
        if (accountValue !== 0 || active.length > 0) {
          perpetuals.push({
            dex: result.dex,
            collateralToken,
            collateral: collateralToken === null ? null : tokens.get(collateralToken)?.name ?? (collateralToken === 0 ? "USDC" : null),
            accountValue,
            marginUsed: numeric(state.marginSummary.totalMarginUsed),
            valueUsdc,
            includedInTotal: countPerps,
          });
          if (countPerps) {
            if (valueUsdc !== null) totals.perps += valueUsdc;
            else localWarnings.push(label + ": no collateral price for " + (result.dex || "default DEX") + " perpetuals.");
          }
          for (const p of active) {
            const size = numeric(p.szi);
            const positionValue = Math.abs(numeric(p.positionValue));
            const markPrice = positionValue / Math.abs(size);
            const liquidationPrice = nullableNumber(p.liquidationPx);
            const value = convert(positionValue);
            const pnl = convert(numeric(p.unrealizedPnl));
            if (value === null || pnl === null) {
              localWarnings.push(label + ": no collateral price for position " + p.coin + ".");
            }
            positions.push({
              dex: result.dex,
              coin: p.coin,
              size,
              entryPrice: nullableNumber(p.entryPx),
              markPrice,
              liquidationPrice,
              liquidationDistancePct:
                liquidationPrice !== null && markPrice > 0
                  ? (Math.abs(markPrice - liquidationPrice) / markPrice) * 100
                  : null,
              leverage: p.leverage.value,
              marginMode: p.leverage.type,
              valueUsdc: value,
              unrealizedPnlUsdc: pnl,
            });
          }
        }
      }
      for (const o of result.orders ?? []) {
        if (seenOrders.has(o.oid)) continue;
        seenOrders.add(o.oid);
        orders.push({
          dex: result.dex,
          coin: o.coin,
          oid: o.oid,
          side: o.side === "B" ? "buy" : "sell",
          size: numeric(o.sz),
          limitPrice: numeric(o.limitPx),
          orderType: o.orderType,
          reduceOnly: o.reduceOnly,
          isTrigger: o.isTrigger,
        });
      }
    }

    const vaults: WalletVault[] = (vaultResponse ?? [])
      .map((v) => ({
        vaultAddress: v.vaultAddress,
        equityUsdc: numeric(v.equity),
        lockedUntil: v.lockedUntilTimestamp > 0 ? new Date(v.lockedUntilTimestamp).toISOString() : null,
      }))
      .filter((v) => v.equityUsdc !== 0);
    for (const v of vaults) totals.vaults += v.equityUsdc;

    let staking: WalletStaking | null = null;
    if (stakeResponse) {
      const delegated = numeric(stakeResponse.delegated);
      const undelegated = numeric(stakeResponse.undelegated);
      const pendingWithdrawal = numeric(stakeResponse.totalPendingWithdrawal);
      const totalHype = delegated + undelegated + pendingWithdrawal;
      if (totalHype !== 0) {
        const hype = spotData?.[0].tokens.find((t) => t.name === "HYPE" && t.index === 150)
          ?? spotData?.[0].tokens.find((t) => t.name === "HYPE");
        const hypePrice = priceOf(hype?.index ?? null);
        const valueUsdc = hypePrice === null ? null : totalHype * hypePrice;
        staking = { delegated, undelegated, pendingWithdrawal, totalHype, valueUsdc };
        if (valueUsdc === null) unpriced.add("staked HYPE");
        else totals.staking += valueUsdc;
      }
    }
    if (unpriced.size) {
      localWarnings.push(label + ": no USDC price for " + [...unpriced].join(", ") + "; excluded from totals.");
    }

    totals.totalUsdc = totals.spot + totals.perps + totals.vaults + totals.staking;
    positions.sort((a, b) => Math.abs(b.valueUsdc ?? 0) - Math.abs(a.valueUsdc ?? 0));
    warnings.push(...localWarnings);
    return { ...seed, mode, spot, perpetuals, positions, vaults, staking, orders, totals };
  }

  const accounts: WalletAccount[] = [];
  // Load a limited number of accounts at a time; each leaf request also shares the limiter.
  for (let i = 0; i < seeds.length; i += 8) {
    accounts.push(...(await Promise.all(seeds.slice(i, i + 8).map(loadAccount))));
  }

  const exposureMap = new Map<string, WalletExposure>();
  const totals = emptyTotals();
  for (const account of accounts) {
    totals.spot += account.totals.spot;
    totals.perps += account.totals.perps;
    totals.vaults += account.totals.vaults;
    totals.staking += account.totals.staking;
    totals.totalUsdc += account.totals.totalUsdc;
    for (const p of account.positions) {
      const key = JSON.stringify([p.dex, p.coin]);
      let e = exposureMap.get(key);
      if (!e) {
        e = { dex: p.dex, coin: p.coin, netSize: 0, longValueUsdc: 0, shortValueUsdc: 0, netValueUsdc: 0, unrealizedPnlUsdc: 0, accounts: 0 };
        exposureMap.set(key, e);
      }
      e.netSize += p.size;
      if (p.size > 0) e.longValueUsdc += p.valueUsdc ?? 0;
      else e.shortValueUsdc += p.valueUsdc ?? 0;
      e.netValueUsdc = e.longValueUsdc - e.shortValueUsdc;
      e.unrealizedPnlUsdc += p.unrealizedPnlUsdc ?? 0;
      e.accounts++;
    }
  }
  const exposure = [...exposureMap.values()].sort(
    (a, b) => Math.abs(b.netValueUsdc) - Math.abs(a.netValueUsdc),
  );

  return {
    version: 1,
    address: user,
    fetchedAt: new Date().toISOString(),
    network: options.network ?? null,
    includeSubaccounts,
    includeOrders,
    selectedDexes,
    complete: warnings.length === 0,
    warnings,
    accounts,
    exposure,
    totals,
  };
}

function csvCell(value: string | number | boolean | null): string {
  if (value === null) return "";
  let s = String(value);
  // Prevent spreadsheet applications from interpreting user-controlled names as formulae.
  if (typeof value === "string" && /^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Flat CSV: one row per balance, position or open order. */
export function walletPortfolioToCsv(portfolio: WalletPortfolio): string {
  const rows: Array<Array<string | number | boolean | null>> = [[
    "account", "account_name", "type", "dex", "asset", "amount",
    "price_usdc", "value_usdc", "included_in_total", "unrealised_pnl_usdc",
  ]];
  for (const a of portfolio.accounts) {
    const add = (row: Array<string | number | boolean | null>) => rows.push([a.address, a.name, ...row]);
    for (const b of a.spot) {
      add(["spot", "", b.coin, b.total, b.priceUsdc, b.valueUsdc, b.valueUsdc !== null, null]);
    }
    for (const p of a.perpetuals) {
      const price = p.accountValue !== 0 && p.valueUsdc !== null ? p.valueUsdc / p.accountValue : null;
      add(["perps", p.dex, p.collateral, p.accountValue, price, p.valueUsdc, p.includedInTotal && p.valueUsdc !== null, null]);
    }
    for (const p of a.positions) {
      add(["position", p.dex, p.coin, p.size, p.markPrice, p.valueUsdc, false, p.unrealizedPnlUsdc]);
    }
    for (const v of a.vaults) {
      add(["vaults", "", v.vaultAddress, v.equityUsdc, 1, v.equityUsdc, true, null]);
    }
    if (a.staking) {
      const s = a.staking;
      add(["staking", "", "HYPE", s.totalHype, s.valueUsdc === null ? null : s.valueUsdc / s.totalHype, s.valueUsdc, s.valueUsdc !== null, null]);
    }
    for (const o of a.orders) {
      add(["order", o.dex, o.coin, o.size, o.limitPrice, null, false, null]);
    }
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
