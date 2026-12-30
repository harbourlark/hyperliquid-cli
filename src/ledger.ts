import { setTimeout as sleep } from "node:timers/promises";
import type { RestClient, UserNonFundingLedgerUpdate } from "@siebly/hyperliquid-api";
import { parseHistoryTime } from "./history.js";
import { normaliseWalletAddress } from "./portfolio.js";

const SCALE = 18;

export type LedgerDirection = "in" | "out" | "internal" | "other";

export interface LedgerRow {
  id: string;
  time: string;
  account: string;
  hash: string;
  type: string;
  direction: LedgerDirection;
  token: string | null;
  amount: string | null;
  from: string | null;
  to: string | null;
  source: string | null;
  destination: string | null;
}
function units(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) throw new Error("Invalid decimal amount: " + value);
  const fraction = match[3] ?? "";
  if (fraction.length > SCALE)
    throw new Error("Too many decimal places: " + value);
  const n =
    BigInt(match[2]) * 10n ** BigInt(SCALE) +
    BigInt(fraction.padEnd(SCALE, "0"));
  return match[1] ? -n : n;
}

function decimal(value: bigint): string {
  const negative = value < 0n;
  const raw = (negative ? -value : value).toString().padStart(SCALE + 1, "0");
  const whole = raw.slice(0, -SCALE);
  const fraction = raw.slice(-SCALE).replace(/0+$/, "");
  return (negative ? "-" : "") + whole + (fraction ? "." + fraction : "");
}
const lower = (value: string | undefined | null): string | null =>
  value ? value.toLowerCase() : null;
const dexName = (value: string): string => (value === "" ? "main" : value);

export function normalize(
  entry: UserNonFundingLedgerUpdate,
  account: string,
): LedgerRow {
  const d = entry.delta;
  const row: LedgerRow = {
    id: entry.hash + ":" + entry.time + ":" + JSON.stringify(d),
    time: new Date(entry.time).toISOString(),
    account,
    hash: entry.hash,
    type: d.type,
    direction: "other",
    token: null,
    amount: null,
    from: null,
    to: null,
    source: null,
    destination: null,
  };
  if ("token" in d && d.token) row.token = d.token;
  if ("amount" in d) row.amount = d.amount;
  else if ("usdc" in d) {
    row.token = "USDC";
    row.amount = d.usdc;
  }

  switch (d.type) {
    case "deposit":
    case "rewardsClaim":
    case "spotGenesis":
    case "vaultLeaderCommission":
      row.direction = "in";
      break;
    case "withdraw":
    case "vaultCreate":
    case "deployGasAuction":
    case "gossipPriorityGasAuction":
    case "accountActivationGas":
    case "reserveRequestWeight":
    case "activateDexAbstraction":
      row.direction = "out";
      break;
    case "internalTransfer":
    case "subAccountTransfer":
    case "spotTransfer":
    case "send":
      row.from = lower(d.user);
      row.to = lower(d.destination);
      row.direction =
        row.from === account && row.to === account
          ? "internal"
          : row.from === account
            ? "out"
            : row.to === account
              ? "in"
              : "other";
      if (d.type === "send") {
        row.source = dexName(d.sourceDex);
        row.destination = dexName(d.destinationDex);
      } else if (d.type === "spotTransfer") {
        row.source = "spot";
        row.destination = "spot";
      } else {
        row.source = "main";
        row.destination = "main";
      }
      break;
    case "accountClassTransfer":
      row.direction = "internal";
      row.source = d.toPerp ? "spot" : "main";
      row.destination = d.toPerp ? "main" : "spot";
      break;
    case "vaultDeposit":
      row.to = lower(d.vault);
      row.direction = row.to === account ? "in" : "out";
      break;
    case "vaultWithdraw":
      row.from = lower(d.vault);
      row.to = lower(d.user);
      row.token = "USDC";
      row.amount = d.netWithdrawnUsd;
      row.direction =
        row.from === account ? "out" : row.to === account ? "in" : "other";
      break;
    case "vaultDistribution":
      row.from = lower(d.vault);
      row.direction = row.from === account ? "out" : "in";
      break;
    case "cStakingTransfer":
      row.direction = "internal";
      row.source = d.isDeposit ? "spot" : "staking";
      row.destination = d.isDeposit ? "staking" : "spot";
      break;
    default:
      break;
  }
  return row;
}

function rowKey(row: LedgerRow): string {
  return row.account + ":" + row.id;
}

// Preserve identical entries within a page, but do not duplicate entries
// repeated by overlapping pages.
function mergeEntries(
  target: Map<string, LedgerRow>,
  entries: UserNonFundingLedgerUpdate[],
  account: string,
): LedgerRow[] {
  const counts = new Map<string, number>();
  const added: LedgerRow[] = [];
  for (const entry of entries) {
    const row = normalize(entry, account);
    const base = rowKey(row);
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    const key = base + "#" + n;
    if (!target.has(key)) {
      row.id =
        String(entry.time) +
        ":" +
        entry.hash +
        ":" +
        simpleHash(JSON.stringify(entry.delta)) +
        ":" +
        n;
      target.set(key, row);
      added.push(row);
    }
  }
  return added;
}

function simpleHash(value: string): string {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ value.charCodeAt(i);
  }
  return (a >>> 0).toString(16) + (b >>> 0).toString(16);
}


const sortRows = (rows: Iterable<LedgerRow>): LedgerRow[] =>
  [...rows].sort(
    (a, b) =>
      a.time.localeCompare(b.time) || a.account.localeCompare(b.account),
  );

async function readLedger(
  client: Pick<RestClient, "getUserNonFundingLedgerUpdates">,
  account: string,
  startTime: number,
  endTime: number,
  maxPages = 30,
): Promise<{ rows: LedgerRow[]; warnings: string[] }> {
  const rows = new Map<string, LedgerRow>();
  const warnings: string[] = [];
  let cursor = startTime;
  try {
    for (let page = 0; ; page++) {
      if (page >= maxPages) {
        warnings.push(
          account +
            ": reached the page limit; narrow the date range or raise --max-pages.",
        );
        break;
      }
      const batch = await client.getUserNonFundingLedgerUpdates({
        user: account,
        startTime: cursor,
        endTime,
      });
      mergeEntries(
        rows,
        batch.filter(
          (entry) => entry.time >= startTime && entry.time <= endTime,
        ),
        account,
      );
      if (batch.length < 500) break;
      const latest = Math.max(...batch.map((entry) => entry.time));
      if (latest <= cursor) {
        // Finish this timestamp and continue. The report is marked incomplete
        // only if a full page still consists of a single timestamp.
        warnings.push(
          account +
            ": a full page shares one timestamp; some entries may be missing.",
        );
        if (cursor >= endTime) break;
        cursor += 1;
      } else {
        cursor = latest;
      }
      await sleep(200);
    }
  } catch (error) {
    warnings.push(
      account + ": " + (error instanceof Error ? error.message : String(error)),
    );
  }
  return { rows: sortRows(rows.values()), warnings };
}

export interface SummaryRow {
  group: string;
  token: string;
  count: number;
  incoming: string;
  outgoing: string;
  net: string;
  internal: string;
  other: string;
}

export function summarise(rows: LedgerRow[], groupBy = "type"): SummaryRow[] {
  if (!["type", "day", "month", "account", "token"].includes(groupBy)) {
    throw new Error("--group must be type, day, month, account or token.");
  }
  const groups = new Map<
    string,
    {
      group: string;
      token: string;
      count: number;
      values: Record<LedgerDirection, bigint>;
    }
  >();
  for (const r of rows) {
    if (r.amount === null || r.token === null) continue;
    const group =
      groupBy === "day"
        ? r.time.slice(0, 10)
        : groupBy === "month"
          ? r.time.slice(0, 7)
          : groupBy === "account"
            ? r.account
            : groupBy === "token"
              ? r.token
              : r.type;
    const key = JSON.stringify([group, r.token]);
    let g = groups.get(key);
    if (!g) {
      g = {
        group,
        token: r.token,
        count: 0,
        values: { in: 0n, out: 0n, internal: 0n, other: 0n },
      };
      groups.set(key, g);
    }
    g.count++;
    g.values[r.direction] += units(r.amount);
  }
  return [...groups.values()]
    .map((g) => ({
      group: g.group,
      token: g.token,
      count: g.count,
      incoming: decimal(g.values.in),
      outgoing: decimal(g.values.out),
      net: decimal(g.values.in - g.values.out),
      internal: decimal(g.values.internal),
      other: decimal(g.values.other),
    }))
    .sort(
      (a, b) =>
        a.group.localeCompare(b.group) || a.token.localeCompare(b.token),
    );
}
function csvCell(value: unknown): string {
  let s =
    value === null || value === undefined
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  if (/^[=+@\t\r]/.test(s) || (s.startsWith("-") && !/^-\d+(\.\d+)?$/.test(s)))
    s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(rows: RecordValue[]): string {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return (
    [
      columns.join(","),
      ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(",")),
    ].join("\n") + "\n"
  );
}
type RecordValue = Record<string, unknown>;

export class LedgerInputError extends Error {}

export interface LedgerOptions {
  /** Comma-separated public addresses are handled by the CLI; pass an array here. */
  addresses: string[];
  startTime?: number;
  endTime?: number;
  includeSubaccounts?: boolean;
  /** Show a transfer between included accounts once, as an internal movement. */
  consolidate?: boolean;
  types?: string[];
  tokens?: string[];
  directions?: string[];
  counterparty?: string;
  minAmount?: string;
  maxPages?: number;
}

export interface LedgerReport {
  startTime: number;
  endTime: number;
  accounts: string[];
  complete: boolean;
  warnings: string[];
  count: number;
  entries: LedgerRow[];
  summary: SummaryRow[];
}

export type LedgerClient = Pick<RestClient, "getUserNonFundingLedgerUpdates" | "getSubAccounts">;

export async function fetchLedger(
  client: LedgerClient,
  options: LedgerOptions,
  now: number = Date.now(),
): Promise<LedgerReport> {
  const invalid = (message: string): never => {
    throw new LedgerInputError(message);
  };
  const addr = (value: string): string => {
    try {
      return normaliseWalletAddress(value);
    } catch {
      return invalid("Invalid Hyperliquid address: " + value);
    }
  };
  if (!Array.isArray(options.addresses) || options.addresses.length === 0) {
    invalid("Provide at least one account address.");
  }
  const endTime = options.endTime ?? now;
  const startTime = options.startTime ?? endTime - 30 * 86_400_000;
  if (!Number.isSafeInteger(startTime) || !Number.isSafeInteger(endTime) || startTime < 0 || startTime >= endTime) {
    invalid("The ledger start must be before its end.");
  }
  const maxPages = options.maxPages ?? 30;
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 1000) {
    invalid("--max-pages must be an integer between 1 and 1000.");
  }
  const selected = new Set(options.addresses.map(addr));
  const directions = options.directions ?? [];
  for (const d of directions) {
    if (!["in", "out", "internal", "other"].includes(d)) {
      invalid("--direction must be in, out, internal or other.");
    }
  }
  const counterparty = options.counterparty === undefined ? undefined : addr(options.counterparty);
  let minimum: bigint | undefined;
  if (options.minAmount !== undefined) {
    if (!/^\d+(\.\d{1,18})?$/.test(options.minAmount)) {
      invalid("--min-amount must be a non-negative decimal number.");
    }
    minimum = units(options.minAmount);
  }

  if (options.includeSubaccounts) {
    for (const account of [...selected]) {
      const subs = await client.getSubAccounts({ user: account });
      for (const sub of subs ?? []) selected.add(addr(sub.subAccountUser));
    }
  }

  const warnings: string[] = [];
  let rows: LedgerRow[] = [];
  for (const account of selected) {
    const data = await readLedger(client, account, startTime, endTime, maxPages);
    rows.push(...data.rows);
    warnings.push(...data.warnings);
  }
  rows = sortRows(rows);
  if (options.consolidate) rows = consolidateLedger(rows, selected);

  const types = new Set(options.types ?? []);
  const tokens = new Set((options.tokens ?? []).map((t) => t.toUpperCase()));
  const entries = rows.filter((r) =>
    (!types.size || types.has(r.type)) &&
    (!tokens.size || (r.token !== null && tokens.has(r.token.toUpperCase()))) &&
    (!directions.length || directions.includes(r.direction)) &&
    (!counterparty || r.from === counterparty || r.to === counterparty) &&
    (minimum === undefined || (r.amount !== null && units(r.amount) >= minimum)),
  );
  return {
    startTime,
    endTime,
    accounts: [...selected],
    complete: warnings.length === 0,
    warnings,
    count: entries.length,
    entries,
    summary: summarise(entries, "token"),
  };
}

/** Combine matching records when both sides of a transfer belong to the selected accounts. */
export function consolidateLedger(rows: LedgerRow[], accounts: ReadonlySet<string>): LedgerRow[] {
  const result: LedgerRow[] = [];
  const seen = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (
      row.from && row.to && row.from !== row.to &&
      accounts.has(row.from) && accounts.has(row.to) &&
      (row.direction === "in" || row.direction === "out")
    ) {
      const key = row.id;
      let byAccount = seen.get(key);
      if (!byAccount) {
        byAccount = new Map();
        seen.set(key, byAccount);
      }
      if (byAccount.size && !byAccount.has(row.account)) continue;
      byAccount.set(row.account, (byAccount.get(row.account) ?? 0) + 1);
      result.push({ ...row, direction: "internal" });
    } else {
      result.push(row);
    }
  }
  return result;
}

export function summariseLedger(
  rows: LedgerRow[],
  group: "type" | "day" | "month" | "account" | "token" = "type",
): SummaryRow[] {
  return summarise(rows, group);
}

export function ledgerToCsv(report: LedgerReport, summary = false): string {
  const rows: RecordValue[] = summary
    ? report.summary.map((r) => ({ ...r }))
    : report.entries.map((r) => ({ ...r }));
  if (!rows.length) {
    const columns = summary
      ? ["group", "token", "count", "incoming", "outgoing", "net", "internal", "other"]
      : ["id", "time", "account", "hash", "type", "direction", "token", "amount", "from", "to", "source", "destination"];
    return columns.join(",") + "\n";
  }
  return toCsv(rows);
}

export function parseLedgerRange(
  hours: number | undefined,
  start: string | undefined,
  end: string | undefined,
  now: number = Date.now(),
): { startTime: number; endTime: number } {
  try {
    if (hours !== undefined && start !== undefined) throw new Error("Use either --hours or --start, not both.");
    const endTime = end !== undefined ? Math.min(parseHistoryTime(end, "--end"), now) : now;
    const period = hours ?? 720;
    if (!Number.isSafeInteger(period) || period < 1 || period > 3650 * 24) {
      throw new Error("--hours must be an integer between 1 and 87600.");
    }
    const startTime = start !== undefined ? parseHistoryTime(start, "--start") : endTime - period * 3_600_000;
    if (startTime < 0 || startTime >= endTime) {
      throw new Error("The ledger start must be before its end and before the current time.");
    }
    return { startTime, endTime };
  } catch (error) {
    throw new LedgerInputError(error instanceof Error ? error.message : String(error));
  }
}
