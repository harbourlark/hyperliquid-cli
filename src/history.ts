import type {
  Candle,
  FundingHistory,
  GetCandlesRequest,
  ResolvedAsset,
  RestClient,
} from "@siebly/hyperliquid-api";
import { resolveSymbol } from "./symbols.js";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const CANDLE_PAGE_SIZE = 5000;
const FUNDING_PAGE_SIZE = 500;

const INTERVAL_MS = {
  "1m": 60_000,
  "3m": 180_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": HOUR_MS,
  "2h": 2 * HOUR_MS,
  "4h": 4 * HOUR_MS,
  "8h": 8 * HOUR_MS,
  "12h": 12 * HOUR_MS,
  "1d": DAY_MS,
  "3d": 3 * DAY_MS,
  "1w": 7 * DAY_MS,
  "1M": 31 * DAY_MS,
} as const satisfies Record<GetCandlesRequest["interval"], number>;

export type CandleInterval = GetCandlesRequest["interval"];
export type HistoryKind = "candles" | "funding-history";

export class HistoryInputError extends Error {}

export interface HistoryRange {
  /** Inclusive start, Unix milliseconds. */
  startTime: number;
  /** Inclusive end, Unix milliseconds. */
  endTime: number;
}

export interface HistoryRangeInput {
  hours?: number;
  /** YYYY-MM-DD (UTC midnight) or an ISO 8601 timestamp with Z or a UTC offset. */
  start?: string;
  /** Same formats as start; defaults to the current time. */
  end?: string;
}

interface HistoryBase extends HistoryRange {
  /** Canonical coin name returned by the SDK, for example @107 for HYPE/USDC. */
  symbol: string;
  market: ResolvedAsset["kind"];
  count: number;
  warnings: string[];
}

export interface CandleHistory extends HistoryBase {
  interval: CandleInterval;
  candles: Candle[];
}

export interface FundingHistoryResult extends HistoryBase {
  history: FundingHistory[];
  summary: {
    /** Sum of the returned funding rates, as a decimal fraction. */
    cumulativeFundingRate: number;
    averageFundingRate: number;
  } | null;
}

function isCandleInterval(raw: string): raw is CandleInterval {
  const intervals: readonly string[] = Object.keys(INTERVAL_MS);
  return intervals.includes(raw);
}

export function parseCandleInterval(raw: string): CandleInterval {
  if (isCandleInterval(raw)) return raw;
  throw new HistoryInputError(
    `--interval must be one of ${Object.keys(INTERVAL_MS).join(", ")} (received: ${raw}). Intervals are case-sensitive: 1m is one minute and 1M is one month.`,
  );
}

export function parseHistoryTime(raw: string, label: string): number {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const dateTime =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(raw);
  const match = dateOnly ?? dateTime;
  const invalid = () =>
    new HistoryInputError(
      `${label} must be a UTC date (YYYY-MM-DD) or an ISO 8601 timestamp with a time zone, such as 2026-12-01T00:00:00Z (received: ${raw}).`,
    );
  if (!match) throw invalid();
  const [, y, m, d] = match;
  const calendar = new Date(`${y}-${m}-${d}T00:00:00Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== `${y}-${m}-${d}`) {
    throw invalid();
  }
  if (dateTime && (Number(dateTime[4]) > 23 || Number(dateTime[5]) > 59 || Number(dateTime[6] ?? 0) > 59)) {
    throw invalid();
  }
  const value = dateOnly ? calendar.getTime() : Date.parse(raw);
  if (!Number.isFinite(value) || value < 0) throw invalid();
  return value;
}

export function resolveHistoryRange(
  kind: HistoryKind,
  input: HistoryRangeInput = {},
  now: number = Date.now(),
): HistoryRange {
  if (input.hours !== undefined && input.start !== undefined) {
    throw new HistoryInputError("Use either --hours or --start, not both.");
  }
  const maxDays = kind === "candles" ? 3650 : 365;
  const maxHours = maxDays * 24;
  if (
    input.hours !== undefined &&
    (!Number.isInteger(input.hours) || input.hours < 1 || input.hours > maxHours)
  ) {
    throw new HistoryInputError(
      `--hours must be an integer between 1 and ${maxHours} for ${kind} (received: ${input.hours}).`,
    );
  }

  const requestedEnd = input.end !== undefined ? parseHistoryTime(input.end, "--end") : now;
  const endTime = Math.min(requestedEnd, now);
  const hours = input.hours ?? (kind === "candles" ? 24 : 168);
  const startTime =
    input.start !== undefined ? parseHistoryTime(input.start, "--start") : endTime - hours * HOUR_MS;

  if (startTime < 0 || startTime >= endTime) {
    throw new HistoryInputError("The start of the historical range must be before its end and before the current time.");
  }
  if (endTime - startTime > maxDays * DAY_MS) {
    throw new HistoryInputError(`The historical range for ${kind} cannot exceed ${maxDays} days.`);
  }
  return { startTime, endTime };
}

/** Fetch OHLCV candles, paging backwards when the SDK returns a full page. */
export async function fetchCandles(
  client: Pick<RestClient, "resolveAsset" | "getCandles">,
  input: string,
  options: HistoryRange & { interval?: CandleInterval },
): Promise<CandleHistory> {
  const interval = parseCandleInterval(options.interval ?? "1h");
  const asset = await resolveSymbol(client, input);
  const byTime = new Map<number, Candle>();
  let cursor = options.endTime;

  while (cursor >= options.startTime) {
    const page = await client.getCandles({
      coin: asset.canonicalName,
      interval,
      startTime: options.startTime,
      endTime: cursor,
    });
    for (const candle of page) byTime.set(candle.t, candle);
    if (page.length < CANDLE_PAGE_SIZE) break;
    const earliest = Math.min(...page.map((candle) => candle.t));
    if (earliest > cursor) {
      throw new Error(`Hyperliquid returned a candle page that did not move backwards for ${asset.canonicalName}.`);
    }
    cursor = earliest - 1;
  }

  const candles = [...byTime.values()].sort((a, b) => a.t - b.t);
  const warnings: string[] = [];
  if (candles.length === 0) {
    warnings.push("No candles were returned for this range.");
  } else if (candles[0].t - options.startTime > 2 * INTERVAL_MS[interval]) {
    warnings.push(
      `The first available candle opens at ${new Date(candles[0].t).toISOString()}, after the requested start. Hyperliquid retains only about the latest 5000 candles per interval, and newer markets have a shorter history. Try a longer interval for older data.`,
    );
  }
  return {
    symbol: asset.canonicalName,
    market: asset.kind,
    interval,
    startTime: options.startTime,
    endTime: options.endTime,
    count: candles.length,
    candles,
    warnings,
  };
}

/** Fetch every funding record in the range, paging forwards through pages of 500. */
export async function fetchFundingHistory(
  client: Pick<RestClient, "resolveAsset" | "getFundingHistory">,
  input: string,
  range: HistoryRange,
): Promise<FundingHistoryResult> {
  const asset = await resolveSymbol(client, input);
  if (asset.kind === "spot" || asset.kind === "outcome") {
    throw new HistoryInputError(
      `"${input}" is ${asset.kind === "spot" ? "a spot pair" : "an outcome market"} (${asset.canonicalName}). Funding history is only available for perpetual markets.`,
    );
  }
  const byTime = new Map<number, FundingHistory>();
  let cursor = range.startTime;

  while (cursor <= range.endTime) {
    const page = await client.getFundingHistory({
      coin: asset.canonicalName,
      startTime: cursor,
      endTime: range.endTime,
    });
    for (const entry of page) {
      if (entry.time >= range.startTime && entry.time <= range.endTime) byTime.set(entry.time, entry);
    }
    if (page.length < FUNDING_PAGE_SIZE) break;
    const latest = Math.max(...page.map((entry) => entry.time));
    if (latest < cursor) {
      throw new Error(`Hyperliquid returned a funding page that did not move forwards for ${asset.canonicalName}.`);
    }
    cursor = latest + 1;
  }

  const history = [...byTime.values()].sort((a, b) => a.time - b.time);
  const total = history.reduce((sum, entry) => sum + Number(entry.fundingRate), 0);
  return {
    symbol: asset.canonicalName,
    market: asset.kind,
    startTime: range.startTime,
    endTime: range.endTime,
    count: history.length,
    history,
    summary:
      history.length > 0
        ? { cumulativeFundingRate: total, averageFundingRate: total / history.length }
        : null,
    warnings: history.length === 0 ? ["No funding records were returned for this range."] : [],
  };
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Serialise the complete history as CSV, preserving the SDK's decimal strings. */
export function historyToCsv(data: CandleHistory | FundingHistoryResult): string {
  const rows: (string | number)[][] =
    "candles" in data
      ? [
          ["open_time", "close_time", "open_time_ms", "symbol", "interval", "open", "high", "low", "close", "volume", "trades"],
          ...data.candles.map((c) => [
            new Date(c.t).toISOString(),
            new Date(c.T).toISOString(),
            c.t,
            c.s,
            c.i,
            c.o,
            c.h,
            c.l,
            c.c,
            c.v,
            c.n,
          ]),
        ]
      : [
          ["time", "time_ms", "symbol", "funding_rate", "premium"],
          ...data.history.map((f) => [
            new Date(f.time).toISOString(),
            f.time,
            f.coin,
            f.fundingRate,
            f.premium,
          ]),
        ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}
