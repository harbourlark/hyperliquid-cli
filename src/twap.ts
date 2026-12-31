
import type { RestClient } from "@siebly/hyperliquid-api";
import { parseHistoryTime, HistoryInputError } from "./history.js";
import { normaliseWalletAddress, PortfolioInputError } from "./portfolio.js";
import { resolveSymbol } from "./symbols.js";
import { marginToCsv } from "./margin-output.js";

export class TwapInputError extends Error {}

export type TwapClient = Pick<
  RestClient,
  "getTwapHistory" | "getUserTwapSliceFillsByTime" | "resolveAsset"
>;
type HistoryEntry = Awaited<ReturnType<RestClient["getTwapHistory"]>>[number];
type SliceFill = Awaited<ReturnType<RestClient["getUserTwapSliceFillsByTime"]>>[number];

export interface TwapOptions {
  symbols?: string[];
  statuses?: string[];
  side?: "buy" | "sell";
  twapId?: number;
  start?: string;
  end?: string;
  hours?: number;
  limit?: number;
  oldestFirst?: boolean;
}

export interface TwapOrderRow {
  twapId: number | null;
  symbol: string;
  side: "buy" | "sell";
  status: string;
  detail: string | null;
  size: number;
  executedSize: number;
  remainingSize: number;
  completedPercent: number | null;
  executedValue: number;
  averagePrice: number | null;
  minutes: number;
  reduceOnly: boolean;
  randomise: boolean;
  triggerPrice: number | null;
  stopPrice: number | null;
  startedAt: string;
  updatedAt: string;
}

export interface TwapFillRow {
  twapId: number;
  time: string;
  symbol: string;
  side: "buy" | "sell";
  price: number;
  size: number;
  value: number;
  orderId: number;
  tradeId: number;
  hash: string;
}

export interface TwapSummary {
  symbol: string;
  side: "buy" | "sell";
  count: number;
  size: number;
  value: number;
  averagePrice: number | null;
}

export interface TwapHistoryReport {
  address: string;
  matchedOrders: number;
  bySymbol: TwapSummary[];
  warnings: string[];
  orders: TwapOrderRow[];
}

export interface TwapFillsReport {
  address: string;
  start: string;
  end: string;
  matchedFills: number;
  bySymbol: TwapSummary[];
  fills: TwapFillRow[];
}

function fail(message: string): never {
  throw new TwapInputError(message);
}

function num(raw: string | number, field: string): number {
  const n = typeof raw === "string" && raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(n)) throw new Error("Hyperliquid returned an invalid TWAP " + field + ".");
  return n;
}

function iso(raw: number): string {
  const d = new Date(num(raw, "time"));
  if (!Number.isFinite(d.getTime())) throw new Error("Hyperliquid returned an invalid TWAP time.");
  return d.toISOString();
}

const statusesAllowed = new Set([
  "active", "activated", "waitingForTrigger", "finished", "stopped", "terminated", "error",
]);

const isActive = (status: string): boolean =>
  status === "activated" || status === "waitingForTrigger";

function side(raw: string): "buy" | "sell" {
  if (raw === "B") return "buy";
  if (raw === "A") return "sell";
  throw new Error("Hyperliquid returned an invalid TWAP side.");
}

function parseTime(raw: string, label: string): number {
  try {
    return parseHistoryTime(raw, label);
  } catch (error) {
    if (error instanceof HistoryInputError) throw new TwapInputError(error.message);
    throw error;
  }
}

async function prepare(client: TwapClient, user: string, options: TwapOptions) {
  let wallet: string;
  try {
    wallet = normaliseWalletAddress(user);
  } catch (error) {
    if (error instanceof PortfolioInputError) return fail(error.message);
    throw error;
  }
  const limit = options.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10000) {
    fail("--limit must be an integer between 1 and 10000.");
  }
  if (options.side !== undefined && options.side !== "buy" && options.side !== "sell") {
    fail("--side must be buy or sell.");
  }
  if (options.twapId !== undefined && (!Number.isSafeInteger(options.twapId) || options.twapId < 0)) {
    fail("--twap-id must be a non-negative integer.");
  }
  if (options.hours !== undefined && options.start !== undefined) {
    fail("Use either --hours or --start, not both.");
  }
  if (options.hours !== undefined && (!Number.isFinite(options.hours) || options.hours <= 0)) {
    fail("--hours must be greater than 0.");
  }
  const end = options.end === undefined ? undefined : parseTime(options.end, "--end");
  let start = options.start === undefined ? undefined : parseTime(options.start, "--start");
  if (start !== undefined && end !== undefined && start > end) {
    fail("--start must be before --end.");
  }
  const statuses = new Set(options.statuses ?? []);
  if (options.statuses && (!statuses.size || [...statuses].some((s) => !statusesAllowed.has(s)))) {
    fail("--status must contain active, activated, waitingForTrigger, finished, stopped, terminated or error.");
  }
  if (options.symbols && (!options.symbols.length || options.symbols.some((s) => !s.trim()))) {
    fail("--symbols must contain non-empty values.");
  }
  const symbols = new Set<string>();
  for (const symbol of options.symbols ?? []) {
    symbols.add((await resolveSymbol(client, symbol)).canonicalName);
  }
  return { wallet, limit, start, end, statuses, symbols };
}

async function downloadFills(
  client: TwapClient,
  user: string,
  start: number,
  end: number,
): Promise<SliceFill[]> {
  if (start > end) fail("--start must be before --end.");
  const fills = new Map<string, SliceFill>();
  let cursor = start;
  for (let page = 0; page < 100; page++) {
    const batch = await client.getUserTwapSliceFillsByTime({
      user,
      startTime: cursor,
      endTime: end,
    });
    if (!Array.isArray(batch)) throw new Error("Hyperliquid returned an invalid TWAP fills response.");
    let latest = -Infinity;
    for (const item of batch) {
      const f = item.fill;
      latest = Math.max(latest, num(f.time, "fill time"));
      if (f.time < start || f.time > end) continue;
      fills.set([item.twapId, f.coin, f.tid, f.oid, f.time].join(":"), item);
    }
    if (batch.length < 2000) return [...fills.values()];
    if (latest <= cursor) {
      throw new Error("Cannot read more TWAP fills at the same timestamp. Narrow the time range.");
    }
    // Include the last timestamp again because more fills may share it.
    cursor = latest;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Too many TWAP fill pages. Narrow the time range.");
}

function summarise(
  rows: { symbol: string; side: "buy" | "sell"; size: number; value: number }[],
): TwapSummary[] {
  const groups = new Map<string, TwapSummary>();
  for (const row of rows) {
    const key = JSON.stringify([row.symbol, row.side]);
    const group = groups.get(key) ?? {
      symbol: row.symbol,
      side: row.side,
      count: 0,
      size: 0,
      value: 0,
      averagePrice: null,
    };
    group.count++;
    group.size += row.size;
    group.value += row.value;
    group.averagePrice = group.size > 0 ? group.value / group.size : null;
    groups.set(key, group);
  }
  return [...groups.values()].sort(
    (a, b) => a.symbol.localeCompare(b.symbol) || a.side.localeCompare(b.side),
  );
}

function entryKey(entry: HistoryEntry): string {
  if (entry.twapId !== undefined) return "id:" + entry.twapId;
  const s = entry.state;
  return JSON.stringify([s.user, s.coin, s.timestamp, s.side, s.sz]);
}

/** Read the latest state of each TWAP order for a public wallet address. */
export async function fetchTwapHistory(
  client: TwapClient,
  user: string,
  options: TwapOptions = {},
  now = Date.now(),
): Promise<TwapHistoryReport> {
  const p = await prepare(client, user, options);
  const start = options.hours !== undefined ? (p.end ?? now) - options.hours * 3_600_000 : p.start;
  const response = await client.getTwapHistory({ user: p.wallet });
  if (!Array.isArray(response)) throw new Error("Hyperliquid returned an invalid TWAP history response.");
  // Hyperliquid reports TWAP status times in seconds; order and fill times are in milliseconds.
  const history = response.map((entry) => {
    const time = num(entry.time, "status time");
    return { ...entry, time: time < 100_000_000_000 ? time * 1000 : time };
  });
  const latest = new Map<string, HistoryEntry>();
  for (const entry of history) {
    const key = entryKey(entry);
    const previous = latest.get(key);
    if (!previous || entry.time > previous.time ||
        (entry.time === previous.time && isActive(previous.status.status) && !isActive(entry.status.status))) {
      latest.set(key, entry);
    }
  }
  const selected = [...latest.values()].filter((entry) => {
    const s = entry.state;
    const status = entry.status.status;
    if (p.symbols.size && !p.symbols.has(s.coin)) return false;
    if (options.side && side(s.side) !== options.side) return false;
    if (options.twapId !== undefined && entry.twapId !== options.twapId) return false;
    if (p.statuses.size && !p.statuses.has(status) && !(p.statuses.has("active") && isActive(status))) return false;
    if (start !== undefined && s.timestamp < start) return false;
    if (p.end !== undefined && s.timestamp > p.end) return false;
    return true;
  });

  const warnings: string[] = [];
  const progress = new Map<number, { size: number; value: number }>();
  const running = selected.filter((e) => isActive(e.status.status) && e.twapId !== undefined);
  if (running.length) {
    const since = Math.min(...running.map((e) => num(e.state.timestamp, "start time")));
    try {
      for (const { twapId, fill } of await downloadFills(client, p.wallet, since, Math.max(now, since))) {
        const size = num(fill.sz, "fill size");
        const total = progress.get(twapId) ?? { size: 0, value: 0 };
        total.size += size;
        total.value += size * num(fill.px, "fill price");
        progress.set(twapId, total);
      }
    } catch (error) {
      warnings.push(
        "Could not refresh active TWAP progress from fills: " +
        (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  const rows: TwapOrderRow[] = selected.map((entry) => {
    const s = entry.state;
    const size = num(s.sz, "size");
    let executed = num(s.executedSz, "executed size");
    let value = num(s.executedNtl, "executed value");
    const live = entry.twapId === undefined ? undefined : progress.get(entry.twapId);
    if (live && live.size > executed) {
      executed = live.size;
      value = live.value;
    }
    const trigger = s.trigger?.px;
    return {
      twapId: entry.twapId ?? null,
      symbol: s.coin,
      side: side(s.side),
      status: entry.status.status,
      detail: entry.status.status === "error" ? entry.status.description : null,
      size,
      executedSize: executed,
      remainingSize: Math.max(0, Number((size - executed).toFixed(12))),
      completedPercent: size > 0 ? Math.min(100, (executed / size) * 100) : null,
      executedValue: value,
      averagePrice: executed > 0 ? value / executed : null,
      minutes: num(s.minutes, "duration"),
      reduceOnly: s.reduceOnly,
      randomise: s.randomize,
      triggerPrice: trigger == null ? null : num(trigger, "trigger price"),
      stopPrice: s.stopPx == null ? null : num(s.stopPx, "stop price"),
      startedAt: iso(s.timestamp),
      updatedAt: iso(entry.time),
    };
  });
  rows.sort((a, b) => {
    const order = Date.parse(b.startedAt) - Date.parse(a.startedAt) || (b.twapId ?? 0) - (a.twapId ?? 0);
    return options.oldestFirst ? -order : order;
  });
  return {
    address: p.wallet,
    matchedOrders: rows.length,
    bySymbol: summarise(rows.map((r) => ({
      symbol: r.symbol, side: r.side, size: r.executedSize, value: r.executedValue,
    }))),
    warnings,
    orders: rows.slice(0, p.limit),
  };
}

/** Read paginated TWAP slice fills. Defaults to the seven days before the end of the range. */
export async function fetchTwapFills(
  client: TwapClient,
  user: string,
  options: TwapOptions = {},
  now = Date.now(),
): Promise<TwapFillsReport> {
  const p = await prepare(client, user, options);
  const end = p.end ?? now;
  const start = p.start ?? end - (options.hours ?? 168) * 3_600_000;
  if (!Number.isFinite(new Date(start).getTime())) fail("--hours is too large.");
  const data = await downloadFills(client, p.wallet, start, end);
  const rows: TwapFillRow[] = [];
  for (const { twapId, fill } of data) {
    const direction = side(fill.side);
    if (p.symbols.size && !p.symbols.has(fill.coin)) continue;
    if (options.side && direction !== options.side) continue;
    if (options.twapId !== undefined && twapId !== options.twapId) continue;
    const price = num(fill.px, "fill price");
    const size = num(fill.sz, "fill size");
    rows.push({
      twapId,
      time: iso(fill.time),
      symbol: fill.coin,
      side: direction,
      price,
      size,
      value: price * size,
      orderId: fill.oid,
      tradeId: fill.tid,
      hash: fill.hash,
    });
  }
  rows.sort((a, b) => {
    const order = Date.parse(b.time) - Date.parse(a.time) || b.tradeId - a.tradeId;
    return options.oldestFirst ? -order : order;
  });
  return {
    address: p.wallet,
    start: iso(start),
    end: iso(end),
    matchedFills: rows.length,
    bySymbol: summarise(rows),
    fills: rows.slice(0, p.limit),
  };
}

export function twapToCsv(rows: readonly (TwapOrderRow | TwapFillRow)[]): string {
  return marginToCsv(rows.map((row) => ({ ...row })));
}
