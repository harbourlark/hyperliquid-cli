import { setTimeout as sleep } from "node:timers/promises";
import type { GetUserFundingHistoryRequest, PortfolioPeriod, RestClient, UserFunding } from "@siebly/hyperliquid-api";
import { parseLedgerRange, LedgerInputError } from "./ledger.js";
import { normaliseWalletAddress } from "./portfolio.js";

export class AccountHistoryInputError extends Error {}

function invalid(message: string): never {
  throw new AccountHistoryInputError(message);
}

export type AccountScope = "combined" | "perpetuals";
type AccountClient = Pick<RestClient, "getSubAccounts">;

function address(value: string): string {
  try {
    return normaliseWalletAddress(value);
  } catch {
    return invalid("Invalid Hyperliquid address: " + value);
  }
}

function selectedAccounts(addresses: readonly string[]): string[] {
  if (!addresses.length) invalid("Provide at least one account address.");
  return [...new Set(addresses.map(address))];
}

const message = (error: unknown): string => error instanceof Error ? error.message : String(error);
const iso = (time: number): string => new Date(time).toISOString();

async function expandAccounts(client: AccountClient, initial: string[], include: boolean): Promise<{ accounts: string[]; warnings: string[] }> {
  const accounts = new Set(initial);
  const warnings: string[] = [];
  if (include) {
    for (const user of initial) {
      try {
        const subs = await client.getSubAccounts({ user });
        for (const sub of subs ?? []) accounts.add(normaliseWalletAddress(sub.subAccountUser));
      } catch (error) {
        warnings.push(user + ": could not read subaccounts: " + message(error));
      }
    }
  }
  return { accounts: [...accounts], warnings };
}

function numeric(raw: string): number {
  const n = Number(raw);
  if (typeof raw !== "string" || raw.trim() === "" || !Number.isFinite(n)) {
    throw new Error("Hyperliquid returned an invalid numeric account history value.");
  }
  return n;
}

export type AccountPeriod = "day" | "week" | "month" | "all-time";
export const ACCOUNT_PERIODS: readonly AccountPeriod[] = ["day", "week", "month", "all-time"];

export function isAccountPeriod(value: string): value is AccountPeriod {
  return (ACCOUNT_PERIODS as readonly string[]).includes(value);
}

const periodMap: Record<AccountScope, Record<AccountPeriod, PortfolioPeriod>> = {
  combined: { day: "day", week: "week", month: "month", "all-time": "allTime" },
  perpetuals: { day: "perpDay", week: "perpWeek", month: "perpMonth", "all-time": "perpAllTime" },
};

export interface AccountHistoryPoint {
  account: string;
  period: AccountPeriod;
  scope: AccountScope;
  time: string;
  accountValue: number | null;
  pnl: number | null;
}

export interface AccountPerformanceSummary {
  account: string;
  period: AccountPeriod;
  scope: AccountScope;
  startTime: string | null;
  endTime: string | null;
  startValue: number | null;
  endValue: number | null;
  minValue: number | null;
  maxValue: number | null;
  valueChange: number | null;
  pnl: number | null;
  maxPnlDrawdown: number | null;
  drawdownPeakTime: string | null;
  drawdownTroughTime: string | null;
  volume: number;
}

export interface AccountPerformanceTotal {
  period: AccountPeriod;
  scope: AccountScope;
  accounts: number;
  startValue: number;
  endValue: number;
  valueChange: number;
  pnl: number;
  volume: number;
}

export interface AccountPerformanceOptions {
  addresses: string[];
  includeSubaccounts?: boolean;
  periods?: AccountPeriod[];
  scopes?: AccountScope[];
}

export interface AccountPerformanceReport {
  accounts: string[];
  complete: boolean;
  warnings: string[];
  summaries: AccountPerformanceSummary[];
  totals: AccountPerformanceTotal[];
  series: AccountHistoryPoint[];
}

function readSeries(points: ReadonlyArray<[number, string]>): Map<number, number> {
  const result = new Map<number, number>();
  for (const [time, value] of points) {
    if (!Number.isSafeInteger(time) || time < 0 || !Number.isFinite(new Date(time).getTime())) {
      throw new Error("Hyperliquid returned an invalid account history timestamp.");
    }
    result.set(time, numeric(value));
  }
  return new Map([...result.entries()].sort((a, b) => a[0] - b[0]));
}

export async function fetchAccountPerformance(
  client: Pick<RestClient, "getPortfolio" | "getSubAccounts">,
  options: AccountPerformanceOptions,
): Promise<AccountPerformanceReport> {
  const initial = selectedAccounts(options.addresses);
  const periods = [...new Set(options.periods ?? ACCOUNT_PERIODS)];
  const scopes = [...new Set(options.scopes ?? (["combined"] as AccountScope[]))];
  if (!periods.length || periods.some((p) => !isAccountPeriod(p))) {
    invalid("Periods must be day, week, month or all-time.");
  }
  if (!scopes.length || scopes.some((s) => s !== "combined" && s !== "perpetuals")) {
    invalid("Scopes must be combined or perpetuals.");
  }
  const { accounts, warnings } = await expandAccounts(client, initial, options.includeSubaccounts ?? false);
  const summaries: AccountPerformanceSummary[] = [];
  const series: AccountHistoryPoint[] = [];

  for (const account of accounts) {
    try {
      const data = await client.getPortfolio({ user: account });
      const accountSummaries: AccountPerformanceSummary[] = [];
      const accountSeries: AccountHistoryPoint[] = [];
      const accountWarnings: string[] = [];
      for (const scope of scopes) {
        for (const period of periods) {
          const sdkPeriod: PortfolioPeriod = periodMap[scope][period];
          const snapshot = data.find(([name]) => name === sdkPeriod)?.[1];
          if (!snapshot) {
            accountWarnings.push(account + ": Hyperliquid did not return the " + sdkPeriod + " period.");
            continue;
          }
          const values = readSeries(snapshot.accountValueHistory);
          const pnls = readSeries(snapshot.pnlHistory);
          const valueEntries = [...values.entries()];
          const pnlEntries = [...pnls.entries()];
          const firstValue = valueEntries[0];
          const lastValue = valueEntries[valueEntries.length - 1];
          const firstPnl = pnlEntries[0];
          const lastPnl = pnlEntries[pnlEntries.length - 1];

          let peak: [number, number] | undefined;
          let drawdown = 0;
          let drawdownPeakTime: string | null = null;
          let drawdownTroughTime: string | null = null;
          for (const point of pnlEntries) {
            if (!peak || point[1] > peak[1]) peak = point;
            const drop = peak[1] - point[1];
            if (drop > drawdown) {
              drawdown = drop;
              drawdownPeakTime = iso(peak[0]);
              drawdownTroughTime = iso(point[0]);
            }
          }
          const times = [...new Set([...values.keys(), ...pnls.keys()])].sort((a, b) => a - b);
          for (const time of times) {
            accountSeries.push({
              account, period, scope, time: iso(time),
              accountValue: values.get(time) ?? null,
              pnl: pnls.get(time) ?? null,
            });
          }
          const valueList = valueEntries.map(([, value]) => value);
          accountSummaries.push({
            account, period, scope,
            startTime: times.length ? iso(times[0]!) : null,
            endTime: times.length ? iso(times[times.length - 1]!) : null,
            startValue: firstValue?.[1] ?? null,
            endValue: lastValue?.[1] ?? null,
            minValue: valueList.length ? valueList.reduce((a, b) => Math.min(a, b)) : null,
            maxValue: valueList.length ? valueList.reduce((a, b) => Math.max(a, b)) : null,
            valueChange: firstValue && lastValue ? lastValue[1] - firstValue[1] : null,
            pnl: firstPnl && lastPnl ? lastPnl[1] - firstPnl[1] : null,
            maxPnlDrawdown: pnlEntries.length ? drawdown : null,
            drawdownPeakTime,
            drawdownTroughTime,
            volume: numeric(snapshot.vlm),
          });
        }
      }
      summaries.push(...accountSummaries);
      series.push(...accountSeries);
      warnings.push(...accountWarnings);
    } catch (error) {
      warnings.push(account + ": could not read account performance: " + message(error));
    }
  }

  const totals: AccountPerformanceTotal[] = [];
  for (const scope of scopes) {
    for (const period of periods) {
      const rows = summaries.filter((r) => r.scope === scope && r.period === period &&
        r.startValue !== null && r.endValue !== null && r.pnl !== null);
      if (!rows.length) continue;
      const sum = (key: "startValue" | "endValue" | "valueChange" | "pnl" | "volume"): number =>
        rows.reduce((total, row) => total + (row[key] ?? 0), 0);
      totals.push({
        period, scope, accounts: rows.length,
        startValue: sum("startValue"), endValue: sum("endValue"),
        valueChange: sum("valueChange"), pnl: sum("pnl"), volume: sum("volume"),
      });
    }
  }
  return { accounts, complete: warnings.length === 0, warnings, summaries, totals, series };
}

export type FundingPaymentGroup = "market" | "day" | "month" | "account";
export type FundingPaymentDirection = "received" | "paid";

export interface FundingPayment {
  account: string;
  time: string;
  symbol: string;
  positionSize: string;
  fundingRate: string;
  amount: string;
  samples: number | null;
}

export interface FundingPaymentSummary {
  group: string;
  count: number;
  received: string;
  paid: string;
  net: string;
}

export interface FundingPaymentsOptions {
  addresses: string[];
  startTime?: number;
  endTime?: number;
  includeSubaccounts?: boolean;
  symbols?: string[];
  direction?: FundingPaymentDirection;
  group?: FundingPaymentGroup;
  maxPages?: number;
}

export interface FundingPaymentsReport {
  startTime: number;
  endTime: number;
  accounts: string[];
  complete: boolean;
  warnings: string[];
  count: number;
  total: FundingPaymentSummary;
  groupBy: FundingPaymentGroup;
  summary: FundingPaymentSummary[];
  entries: FundingPayment[];
}

function decimal(raw: string): bigint {
  const match = typeof raw === "string" ? /^([+-]?)(\d+)(?:\.(\d{1,18}))?$/.exec(raw) : null;
  if (!match) throw new Error("Hyperliquid returned an invalid funding payment amount.");
  const magnitude = BigInt(match[2]! + (match[3] ?? "").padEnd(18, "0"));
  return match[1] === "-" ? -magnitude : magnitude;
}

function formatDecimal(value: bigint): string {
  const digits = (value < 0n ? -value : value).toString().padStart(19, "0");
  const fraction = digits.slice(-18).replace(/0+$/, "");
  return (value < 0n ? "-" : "") + digits.slice(0, -18) + (fraction ? "." + fraction : "");
}

function summariseFunding(entries: readonly FundingPayment[], group: string): FundingPaymentSummary {
  let received = 0n;
  let paid = 0n;
  for (const entry of entries) {
    const amount = decimal(entry.amount);
    if (amount >= 0n) received += amount;
    else paid -= amount;
  }
  return { group, count: entries.length, received: formatDecimal(received), paid: formatDecimal(paid), net: formatDecimal(received - paid) };
}

export function parseFundingPaymentsRange(
  hours?: number, start?: string, end?: string, now: number = Date.now(),
): { startTime: number; endTime: number } {
  try {
    return parseLedgerRange(hours ?? (start === undefined ? 168 : undefined), start, end, now);
  } catch (error) {
    if (error instanceof LedgerInputError) return invalid(error.message.replace("The ledger", "The funding payment"));
    throw error;
  }
}

export async function fetchFundingPayments(
  client: Pick<RestClient, "getUserFundingHistory" | "getSubAccounts">,
  options: FundingPaymentsOptions,
  now: number = Date.now(),
): Promise<FundingPaymentsReport> {
  const initial = selectedAccounts(options.addresses);
  const endTime = options.endTime ?? now;
  const startTime = options.startTime ?? endTime - 168 * 3_600_000;
  if (!Number.isSafeInteger(startTime) || !Number.isSafeInteger(endTime) ||
      startTime < 0 || startTime >= endTime || !Number.isFinite(new Date(endTime).getTime())) {
    invalid("The funding payment start must be before its end.");
  }
  const maxPages = options.maxPages ?? 30;
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 1000) {
    invalid("--max-pages must be an integer between 1 and 1000.");
  }
  const groupBy = options.group ?? "market";
  if (!["market", "day", "month", "account"].includes(groupBy)) {
    invalid("--group must be market, day, month or account.");
  }
  if (options.direction !== undefined && options.direction !== "received" && options.direction !== "paid") {
    invalid("--direction must be received or paid.");
  }
  const symbols = new Set((options.symbols ?? []).map((s) => s.trim().toLowerCase()));
  if (symbols.has("")) invalid("Symbols must not be empty.");

  const { accounts, warnings } = await expandAccounts(client, initial, options.includeSubaccounts ?? false);
  const entries: FundingPayment[] = [];
  for (const account of accounts) {
    const rows = new Map<string, FundingPayment>();
    let cursor = startTime;
    try {
      for (let page = 0; page < maxPages; page++) {
        if (page > 0) await sleep(200);
        const request: GetUserFundingHistoryRequest = { user: account, startTime: cursor, endTime };
        const batch: UserFunding[] = await client.getUserFundingHistory(request);
        let latest = cursor;
        for (const item of batch) {
          if (!Number.isSafeInteger(item.time) || item.time < 0 || !Number.isFinite(new Date(item.time).getTime())) {
            throw new Error("Hyperliquid returned an invalid funding payment timestamp.");
          }
          latest = Math.max(latest, item.time);
          if (item.time < startTime || item.time > endTime) continue;
          const d = item.delta;
          decimal(d.usdc);
          numeric(d.szi);
          numeric(d.fundingRate);
          const key = item.time + ":" + d.coin;
          rows.set(key, {
            account,
            time: iso(item.time),
            symbol: d.coin,
            positionSize: d.szi,
            fundingRate: d.fundingRate,
            amount: d.usdc,
            samples: d.nSamples,
          });
        }
        if (batch.length < 500 || latest >= endTime) break;
        if (latest <= cursor) {
          warnings.push(account + ": a full funding page did not advance beyond " + iso(cursor) + "; some payments may be missing.");
          break;
        }
        cursor = latest;
        if (page === maxPages - 1) {
          warnings.push(account + ": reached the funding page limit; narrow the date range or raise --max-pages.");
        }
      }
    } catch (error) {
      warnings.push(account + ": could not finish reading funding payments: " + message(error));
    }
    for (const row of rows.values()) {
      if (symbols.size && !symbols.has(row.symbol.toLowerCase())) continue;
      const amount = decimal(row.amount);
      if (options.direction === "received" && amount <= 0n) continue;
      if (options.direction === "paid" && amount >= 0n) continue;
      entries.push(row);
    }
  }
  entries.sort((a, b) => a.time.localeCompare(b.time) || a.account.localeCompare(b.account) || a.symbol.localeCompare(b.symbol));
  const groups = new Map<string, FundingPayment[]>();
  for (const entry of entries) {
    const key = groupBy === "market" ? entry.symbol :
      groupBy === "day" ? entry.time.slice(0, 10) :
      groupBy === "month" ? entry.time.slice(0, 7) : entry.account;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  const summary = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, rows]) => summariseFunding(rows, key));
  return {
    startTime, endTime, accounts,
    complete: warnings.length === 0,
    warnings,
    count: entries.length,
    total: summariseFunding(entries, "total"),
    groupBy, summary, entries,
  };
}

export function accountHistoryToCsv<T extends object>(rows: readonly T[], emptyColumns: readonly (keyof T & string)[]): string {
  const columns = rows.length ? Object.keys(rows[0]!) : [...emptyColumns];
  const cell = (value: unknown): string => {
    if (value === null || value === undefined) return "";
    let text = String(value);
    if (typeof value === "string" && /^[=+@\t\r\n]|^-(?!\d)/.test(text)) text = "'" + text;
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  return [columns.join(","), ...rows.map((row) => columns.map((column) => cell((row as Record<string, unknown>)[column])).join(","))].join("\n") + "\n";
}
