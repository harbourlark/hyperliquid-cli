import { formatNum, formatPrice, formatUsd, renderTable } from "./format.js";
import {
  PortfolioInputError,
  type WalletCategory,
  type WalletPortfolio,
} from "./portfolio.js";

interface ComparisonItem {
  account: string;
  accountName: string;
  type: WalletCategory | "position";
  dex: string;
  asset: string;
  amount: number;
  valueUsdc: number | null;
}

export interface WalletPortfolioChange extends Omit<ComparisonItem, "amount" | "valueUsdc"> {
  previousAmount: number | null;
  currentAmount: number | null;
  previousValueUsdc: number | null;
  currentValueUsdc: number | null;
  valueChangeUsdc: number | null;
}

export interface WalletPortfolioComparison {
  previousFetchedAt: string;
  currentFetchedAt: string;
  complete: boolean;
  /** Changes in observed value, not trading profit: transfers and deposits also affect these values. */
  totalChangeUsdc: number;
  categories: Array<{ category: WalletCategory; previousUsdc: number; currentUsdc: number; changeUsdc: number }>;
  changes: WalletPortfolioChange[];
  warnings: string[];
}

const categories: WalletCategory[] = ["spot", "perps", "vaults", "staking"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function finite(v: unknown): boolean {
  return typeof v === "number" && Number.isFinite(v);
}
function nullableFinite(v: unknown): boolean {
  return v === null || finite(v);
}
function records(v: unknown): v is Record<string, unknown>[] {
  return Array.isArray(v) && v.every(isRecord);
}
function validTotals(v: unknown): boolean {
  return isRecord(v) && [...categories, "totalUsdc"].every((k) => finite(v[k]));
}

function isWalletPortfolio(v: unknown): v is WalletPortfolio {
  return (
    isRecord(v) &&
    v.version === 1 &&
    typeof v.address === "string" &&
    typeof v.fetchedAt === "string" &&
    !Number.isNaN(Date.parse(v.fetchedAt)) &&
    (v.network === null || v.network === "mainnet" || v.network === "testnet") &&
    typeof v.includeSubaccounts === "boolean" &&
    typeof v.complete === "boolean" &&
    (v.selectedDexes === null || (Array.isArray(v.selectedDexes) && v.selectedDexes.every((d) => typeof d === "string"))) &&
    validTotals(v.totals) &&
    records(v.accounts) &&
    v.accounts.every((a) =>
      typeof a.address === "string" &&
      typeof a.name === "string" &&
      validTotals(a.totals) &&
      records(a.spot) && a.spot.every((b) => finite(b.token) && typeof b.coin === "string" && finite(b.total) && nullableFinite(b.valueUsdc)) &&
      records(a.perpetuals) && a.perpetuals.every((p) => typeof p.dex === "string" && (p.collateral === null || typeof p.collateral === "string") && finite(p.accountValue) && nullableFinite(p.valueUsdc) && typeof p.includedInTotal === "boolean") &&
      records(a.positions) && a.positions.every((p) => typeof p.dex === "string" && typeof p.coin === "string" && finite(p.size) && nullableFinite(p.valueUsdc)) &&
      records(a.vaults) && a.vaults.every((b) => typeof b.vaultAddress === "string" && finite(b.equityUsdc)) &&
      (a.staking === null || (isRecord(a.staking) && finite(a.staking.totalHype) && nullableFinite(a.staking.valueUsdc))) &&
      records(a.orders)
    ) &&
    records(v.exposure) &&
    Array.isArray(v.warnings)
  );
}

/** Parse and validate a JSON snapshot saved by portfolio --json. */
export function parseWalletPortfolio(content: string): WalletPortfolio {
  let v: unknown;
  try {
    v = JSON.parse(content);
  } catch {
    throw new PortfolioInputError("The comparison file is not valid JSON.");
  }
  if (!isWalletPortfolio(v)) throw new PortfolioInputError("The comparison file is not a portfolio JSON snapshot (version 1).");
  return v;
}

function items(p: WalletPortfolio): Map<string, ComparisonItem> {
  const map = new Map<string, ComparisonItem>();
  for (const a of p.accounts) {
    const add = (id: string | number, type: ComparisonItem["type"], dex: string, asset: string, amount: number, valueUsdc: number | null) => {
      map.set(JSON.stringify([a.address.toLowerCase(), type, dex, id]), {
        account: a.address, accountName: a.name, type, dex, asset, amount, valueUsdc,
      });
    };
    for (const b of a.spot) add(b.token, "spot", "", b.coin, b.total, b.valueUsdc);
    for (const b of a.perpetuals) {
      // Unified perpetual accounts overlap with spot balances; compare the spot balance instead.
      if (b.includedInTotal) add(b.dex, "perps", b.dex, b.collateral ?? "", b.accountValue, b.valueUsdc);
    }
    for (const b of a.positions) add(b.coin, "position", b.dex, b.coin, b.size, b.valueUsdc);
    for (const b of a.vaults) add(b.vaultAddress.toLowerCase(), "vaults", "", b.vaultAddress, b.equityUsdc, b.equityUsdc);
    if (a.staking) add("HYPE", "staking", "", "HYPE", a.staking.totalHype, a.staking.valueUsdc);
  }
  return map;
}

/** Compare the current portfolio with a previously saved snapshot of the same scope. */
export function compareWalletPortfolios(previous: WalletPortfolio, current: WalletPortfolio): WalletPortfolioComparison {
  if (previous.address.toLowerCase() !== current.address.toLowerCase()) {
    throw new PortfolioInputError("The comparison snapshot belongs to a different wallet address.");
  }
  if (previous.network !== current.network) {
    throw new PortfolioInputError("The comparison snapshot was recorded on a different or unspecified network.");
  }
  if (
    previous.includeSubaccounts !== current.includeSubaccounts ||
    JSON.stringify(previous.selectedDexes) !== JSON.stringify(current.selectedDexes)
  ) {
    throw new PortfolioInputError("The comparison snapshot uses a different subaccount or DEX selection. Use the same --subaccounts and --dexes settings.");
  }

  const before = items(previous);
  const after = items(current);
  const changes: WalletPortfolioChange[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key);
    const b = after.get(key);
    const item = b ?? a;
    if (!item) continue;
    const previousValueUsdc = a ? a.valueUsdc : 0;
    const currentValueUsdc = b ? b.valueUsdc : 0;
    // Position notional is signed by direction when comparing positions.
    const signedA = previousValueUsdc === null ? null : previousValueUsdc * (item.type === "position" && (a?.amount ?? 0) < 0 ? -1 : 1);
    const signedB = currentValueUsdc === null ? null : currentValueUsdc * (item.type === "position" && (b?.amount ?? 0) < 0 ? -1 : 1);
    if (a && b && a.amount === b.amount && signedA === signedB) continue;
    changes.push({
      account: item.account,
      accountName: item.accountName,
      type: item.type,
      dex: item.dex,
      asset: item.asset,
      previousAmount: a ? a.amount : 0,
      currentAmount: b ? b.amount : 0,
      previousValueUsdc: signedA,
      currentValueUsdc: signedB,
      valueChangeUsdc: signedA === null || signedB === null ? null : signedB - signedA,
    });
  }
  changes.sort((a, b) => Math.abs(b.valueChangeUsdc ?? 0) - Math.abs(a.valueChangeUsdc ?? 0));
  const complete = previous.complete && current.complete;
  return {
    previousFetchedAt: previous.fetchedAt,
    currentFetchedAt: current.fetchedAt,
    complete,
    totalChangeUsdc: current.totals.totalUsdc - previous.totals.totalUsdc,
    categories: categories.map((category) => ({
      category,
      previousUsdc: previous.totals[category],
      currentUsdc: current.totals[category],
      changeUsdc: current.totals[category] - previous.totals[category],
    })),
    changes,
    warnings: complete ? [] : ["At least one snapshot is incomplete; differences may reflect missing data."],
  };
}

const usd = (v: number | null): string => v === null ? "-" : formatUsd(v);
const dexName = (d: string): string => d || "default";
const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");

function limited<T>(rows: T[], full: boolean, lines: string[], name: string): T[] {
  if (full || rows.length <= 20) return rows;
  lines.push("Showing 20 of " + rows.length + " " + name + "; use --json or --csv for all.");
  return rows.slice(0, 20);
}

export function formatWalletPortfolio(
  p: WalletPortfolio,
  comparison?: WalletPortfolioComparison,
  full = false,
): string {
  const lines: string[] = [];
  lines.push("Hyperliquid wallet " + p.address + " (" + (p.network ?? "unspecified network") + ")");
  lines.push(
    "Estimated total (USDC): " + formatUsd(p.totals.totalUsdc) + (p.complete ? "" : " (incomplete)") +
    " | Spot: " + formatUsd(p.totals.spot) +
    " | Perpetuals: " + formatUsd(p.totals.perps) +
    " | Vaults: " + formatUsd(p.totals.vaults) +
    " | Staking: " + formatUsd(p.totals.staking),
  );
  lines.push("", renderTable(
    ["ACCOUNT", "MODE", "SPOT", "PERPETUALS", "VAULTS", "STAKING", "TOTAL"],
    limited(p.accounts, full, lines, "accounts").map((a) => [
      clean(a.name), a.mode ?? "unknown", formatUsd(a.totals.spot), formatUsd(a.totals.perps),
      formatUsd(a.totals.vaults), formatUsd(a.totals.staking), formatUsd(a.totals.totalUsdc),
    ]),
  ));

  const spot = p.accounts.flatMap((a) => a.spot.map((b) => ({ a, b })))
    .sort((x, y) => Math.abs(y.b.valueUsdc ?? 0) - Math.abs(x.b.valueUsdc ?? 0));
  if (spot.length) {
    lines.push("", "Spot balances");
    lines.push(renderTable(
      ["ACCOUNT", "TOKEN", "TOTAL", "HELD", "PRICE (USDC)", "VALUE"],
      limited(spot, full, lines, "spot balances").map(({ a, b }) => [
        clean(a.name), clean(b.coin), formatNum(b.total, 6), formatNum(b.hold, 6),
        b.priceUsdc === null ? "-" : formatPrice(b.priceUsdc), usd(b.valueUsdc),
      ]),
    ));
  }

  const positions = p.accounts.flatMap((a) => a.positions.map((pos) => ({ a, pos })))
    .sort((x, y) => Math.abs(y.pos.valueUsdc ?? 0) - Math.abs(x.pos.valueUsdc ?? 0));
  if (positions.length) {
    lines.push("", "Perpetual positions");
    lines.push(renderTable(
      ["ACCOUNT", "DEX", "COIN", "SIZE", "VALUE", "UNREALISED PNL", "LEVERAGE", "LIQ PX", "LIQ DISTANCE"],
      limited(positions, full, lines, "positions").map(({ a, pos }) => [
        clean(a.name), clean(dexName(pos.dex)), clean(pos.coin), String(pos.size), usd(pos.valueUsdc),
        usd(pos.unrealizedPnlUsdc), pos.leverage + "x " + pos.marginMode,
        pos.liquidationPrice === null ? "-" : formatPrice(pos.liquidationPrice),
        pos.liquidationDistancePct === null ? "-" : pos.liquidationDistancePct.toFixed(2) + "%",
      ]),
    ));
  }

  if (p.includeSubaccounts && p.exposure.length) {
    lines.push("", "Combined perpetual exposure");
    lines.push(renderTable(
      ["COIN", "NET SIZE", "LONG VALUE", "SHORT VALUE", "NET VALUE", "ACCOUNTS"],
      limited(p.exposure, full, lines, "exposures").map((e) => [
        clean(e.coin), String(Number(e.netSize.toFixed(8))), formatUsd(e.longValueUsdc),
        formatUsd(e.shortValueUsdc), formatUsd(e.netValueUsdc), String(e.accounts),
      ]),
    ));
  }

  const vaults = p.accounts.flatMap((a) => a.vaults.map((v) => ({ a, v })));
  if (vaults.length) {
    lines.push("", "Vault deposits");
    lines.push(renderTable(
      ["ACCOUNT", "VAULT", "EQUITY", "LOCKED UNTIL (UTC)"],
      limited(vaults, full, lines, "vault deposits").map(({ a, v }) => [
        clean(a.name), v.vaultAddress, formatUsd(v.equityUsdc), v.lockedUntil ?? "-",
      ]),
    ));
  }

  const stakes = p.accounts.flatMap((a) => a.staking ? [{ a, s: a.staking }] : []);
  if (stakes.length) {
    lines.push("", "HYPE staking");
    lines.push(renderTable(
      ["ACCOUNT", "DELEGATED", "UNDELEGATED", "PENDING WITHDRAWAL", "VALUE"],
      stakes.map(({ a, s }) => [
        clean(a.name), formatNum(s.delegated, 4), formatNum(s.undelegated, 4),
        formatNum(s.pendingWithdrawal, 4), usd(s.valueUsdc),
      ]),
    ));
  }

  if (p.includeOrders) {
    const orders = p.accounts.flatMap((a) => a.orders.map((o) => ({ a, o })));
    lines.push("", "Open orders: " + orders.length);
    if (orders.length) {
      lines.push(renderTable(
        ["ACCOUNT", "DEX", "COIN", "OID", "SIDE", "SIZE", "LIMIT PX", "TYPE"],
        limited(orders, full, lines, "open orders").map(({ a, o }) => [
          clean(a.name), clean(dexName(o.dex)), clean(o.coin), String(o.oid), o.side,
          String(o.size), formatPrice(o.limitPrice), clean(o.orderType),
        ]),
      ));
    }
  }

  if (p.accounts.some((a) => a.mode === "unifiedAccount" || a.mode === "portfolioMargin")) {
    lines.push("", "Unified account and portfolio margin: spot balances hold the combined equity; perpetual equity is not added again.");
  }

  if (comparison) {
    lines.push("", "Changes since " + comparison.previousFetchedAt + ": " + formatUsd(comparison.totalChangeUsdc));
    lines.push(renderTable(
      ["CATEGORY", "PREVIOUS", "CURRENT", "CHANGE"],
      comparison.categories.map((c) => [c.category, formatUsd(c.previousUsdc), formatUsd(c.currentUsdc), formatUsd(c.changeUsdc)]),
    ));
    if (comparison.changes.length) {
      lines.push("", renderTable(
        ["ACCOUNT", "TYPE", "DEX", "ASSET", "PREVIOUS AMOUNT", "CURRENT AMOUNT", "VALUE CHANGE"],
        limited(comparison.changes, full, lines, "changes").map((c) => [
          clean(c.accountName), c.type, clean(c.dex ? c.dex : "-"), clean(c.asset),
          String(c.previousAmount), String(c.currentAmount), usd(c.valueChangeUsdc),
        ]),
      ));
    }
    lines.push("Value changes include transfers, deposits and withdrawals; they are not a measure of trading profit.");
  }
  return lines.join("\n") + "\n";
}

function csvCell(v: string | number | boolean | null): string {
  if (v === null) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function walletComparisonToCsv(c: WalletPortfolioComparison): string {
  const rows: Array<Array<string | number | boolean | null>> = [[
    "account", "account_name", "type", "dex", "asset", "previous_amount", "current_amount",
    "previous_value_usdc", "current_value_usdc", "value_change_usdc",
  ]];
  for (const r of c.changes) {
    rows.push([
      r.account, r.accountName, r.type, r.dex, r.asset, r.previousAmount, r.currentAmount,
      r.previousValueUsdc, r.currentValueUsdc, r.valueChangeUsdc,
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
