import type { HistoricalOrder, OrderState, RestClient } from "@siebly/hyperliquid-api";
import { parseHistoryTime, HistoryInputError } from "./history.js";
import { normaliseWalletAddress, PortfolioInputError } from "./portfolio.js";
import { resolveSymbol } from "./symbols.js";
import { marginToCsv } from "./margin-output.js";

export class OrderHistoryInputError extends Error {}

export interface OrderHistoryOptions {
  symbols?: string[];
  statuses?: string[];
  side?: "buy" | "sell";
  start?: string;
  end?: string;
  hours?: number;
  limit?: number;
  oldestFirst?: boolean;
}

export interface OrderHistoryRow {
  orderId: number;
  clientOrderId: string | null;
  parentOrderId: number | null;
  symbol: string;
  side: "buy" | "sell";
  status: OrderState;
  category: "open" | "filled" | "cancelled" | "rejected" | "other";
  orderType: string;
  timeInForce: string | null;
  limitPrice: number;
  originalSize: number;
  remainingSize: number;
  isPositionTpsl: boolean;
  reduceOnly: boolean;
  isTrigger: boolean;
  triggerPrice: number | null;
  triggerCondition: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderHistoryReport {
  address: string;
  returnedByExchange: number;
  matchedOrders: number;
  summary: {
    open: number;
    filled: number;
    cancelled: number;
    rejected: number;
    other: number;
  };
  bySymbol: {
    symbol: string;
    orders: number;
    buy: number;
    sell: number;
    filled: number;
    cancelled: number;
    rejected: number;
  }[];
  warnings: string[];
  orders: OrderHistoryRow[];
}

export type OrderHistoryClient = Pick<RestClient, "getOrderHistory" | "getOrderStatus" | "resolveAsset">;

function category(status: string): OrderHistoryRow["category"] {
  if (status === "open") return "open";
  if (status === "filled") return "filled";
  if (status.endsWith("Rejected")) return "rejected";
  if (/cancel/i.test(status)) return "cancelled";
  return "other";
}

function numeric(raw: string, field: string): number {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n)) {
    throw new Error("Hyperliquid returned an invalid order " + field + ".");
  }
  return n;
}

function flatten(entry: HistoricalOrder): OrderHistoryRow[] {
  const rows: OrderHistoryRow[] = [];
  function add(order: HistoricalOrder["order"], parentOrderId: number | null) {
    rows.push({
      orderId: order.oid,
      clientOrderId: order.cloid ?? null,
      parentOrderId,
      symbol: order.coin,
      side: order.side === "B" ? "buy" : "sell",
      status: entry.status,
      category: category(entry.status),
      orderType: order.orderType,
      timeInForce: order.tif ?? null,
      limitPrice: numeric(order.limitPx, "limit price"),
      originalSize: numeric(order.origSz, "original size"),
      remainingSize: numeric(order.sz, "remaining size"),
      isPositionTpsl: order.isPositionTpsl,
      reduceOnly: order.reduceOnly,
      isTrigger: order.isTrigger,
      triggerPrice: order.isTrigger ? numeric(order.triggerPx, "trigger price") : null,
      triggerCondition: order.isTrigger ? order.triggerCondition : null,
      createdAt: new Date(order.timestamp).toISOString(),
      updatedAt: new Date(entry.statusTimestamp).toISOString(),
    });
  }
  add(entry.order, null);
  return rows;
}

function address(raw: string): string {
  try {
    return normaliseWalletAddress(raw);
  } catch (error) {
    if (error instanceof PortfolioInputError) throw new OrderHistoryInputError(error.message);
    throw error;
  }
}

function time(raw: string, label: string): number {
  try {
    return parseHistoryTime(raw, label);
  } catch (error) {
    if (error instanceof HistoryInputError) throw new OrderHistoryInputError(error.message);
    throw error;
  }
}

const categories = new Set(["open", "filled", "cancelled", "canceled", "rejected", "other"]);

export async function fetchOrderHistory(
  client: OrderHistoryClient,
  user: string,
  options: OrderHistoryOptions = {},
  now = Date.now(),
): Promise<OrderHistoryReport> {
  const wallet = address(user);
  const limit = options.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10000) {
    throw new OrderHistoryInputError("--limit must be an integer between 1 and 10000.");
  }
  if (options.side !== undefined && options.side !== "buy" && options.side !== "sell") {
    throw new OrderHistoryInputError("--side must be buy or sell.");
  }
  if (options.hours !== undefined && options.start !== undefined) {
    throw new OrderHistoryInputError("Use either --hours or --start, not both.");
  }
  if (options.hours !== undefined && (!Number.isFinite(options.hours) || options.hours <= 0)) {
    throw new OrderHistoryInputError("--hours must be greater than 0.");
  }
  const end = options.end === undefined ? undefined : time(options.end, "--end");
  let start = options.start === undefined ? undefined : time(options.start, "--start");
  if (options.hours !== undefined) start = (end ?? now) - options.hours * 3_600_000;
  if (start !== undefined && end !== undefined && start > end) {
    throw new OrderHistoryInputError("--start must be before --end.");
  }
  const statuses = (options.statuses ?? []).map((s) => s.trim()).filter(Boolean);
  for (const name of ["symbols", "statuses"] as const) {
    const values = options[name];
    if (values && (!values.length || values.some((v) => !v.trim()))) {
      throw new OrderHistoryInputError("--" + (name === "statuses" ? "status" : "symbols") + " must contain non-empty values.");
    }
  }

  const symbols = new Set<string>();
  for (const symbol of options.symbols ?? []) {
    symbols.add((await resolveSymbol(client, symbol)).canonicalName);
  }
  const history = await client.getOrderHistory({ user: wallet });

  // Hyperliquid can return several status entries for the same order.
  // Keep the latest reported state and then use the original order ID to break ties.
  const unique = new Map<number, OrderHistoryRow>();
  const parents = new Map<number, number>();
  function collectParents(entry: HistoricalOrder) {
    const pending = [entry.order];
    while (pending.length) {
      const parent = pending.pop();
      if (!parent) break;
      for (const child of parent.children ?? []) {
        if (child.oid !== parent.oid) parents.set(child.oid, parent.oid);
        pending.push(child);
      }
    }
  }
  for (const entry of history) {
    collectParents(entry);
    for (const row of flatten(entry)) {
      const previous = unique.get(row.orderId);
      if (!previous || row.updatedAt > previous.updatedAt ||
          (row.updatedAt === previous.updatedAt && previous.status === "open" && row.status !== "open")) {
        unique.set(row.orderId, row);
      }
    }
  }
  for (const [id, parent] of parents) {
    const row = unique.get(id);
    if (row) row.parentOrderId = parent;
  }

  const all = [...unique.values()];
  const known = new Set<string>(all.map((r) => r.status));
  for (const status of statuses) {
    if (!categories.has(status) && !known.has(status) &&
        !/^[a-z][a-zA-Z0-9]*(Rejected|Canceled|Cancel)$/.test(status)) {
      throw new OrderHistoryInputError(
        "Unknown order status " + status + ". Use open, filled, cancelled, rejected, other, or an exact Hyperliquid status.",
      );
    }
  }

  const matched = all.filter((r) => {
    if (symbols.size && !symbols.has(r.symbol)) return false;
    if (options.side && r.side !== options.side) return false;
    if (statuses.length && !statuses.some((s) =>
      s === r.status || s === r.category || (s === "canceled" && r.category === "cancelled"))) return false;
    const updated = Date.parse(r.updatedAt);
    if (start !== undefined && updated < start) return false;
    if (end !== undefined && updated > end) return false;
    return true;
  });
  matched.sort((a, b) => {
    const order = Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.orderId - a.orderId;
    return options.oldestFirst ? -order : order;
  });

  const summary: OrderHistoryReport["summary"] = {
    open: 0, filled: 0, cancelled: 0, rejected: 0, other: 0,
  };
  const groups = new Map<string, OrderHistoryReport["bySymbol"][number]>();
  for (const row of matched) {
    summary[row.category]++;
    let group = groups.get(row.symbol);
    if (!group) {
      group = { symbol: row.symbol, orders: 0, buy: 0, sell: 0, filled: 0, cancelled: 0, rejected: 0 };
      groups.set(row.symbol, group);
    }
    group.orders++;
    group[row.side]++;
    if (row.category === "filled" || row.category === "cancelled" || row.category === "rejected") {
      group[row.category]++;
    }
  }
  const warnings: string[] = [];
  if (history.length >= 2000) {
    warnings.push("Hyperliquid returned " + history.length + " order history entries. Older orders may not be included.");
  }
  return {
    address: wallet,
    returnedByExchange: history.length,
    matchedOrders: matched.length,
    summary,
    bySymbol: [...groups.values()].sort((a, b) => b.orders - a.orders || a.symbol.localeCompare(b.symbol)),
    warnings,
    orders: matched.slice(0, limit),
  };
}

export async function fetchOrderStatus(
  client: Pick<RestClient, "getOrderStatus">,
  user: string,
  id: string,
): Promise<{ address: string; order: OrderHistoryRow; children: OrderStatusChild[] }> {
  const wallet = address(user);
  const value = id.trim();
  const clientId = /^0x[a-fA-F0-9]{32}$/.test(value);
  if (!clientId && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) {
    throw new OrderHistoryInputError(
      "Provide a numeric order ID or a client order ID consisting of 0x followed by 32 hexadecimal characters.",
    );
  }
  const result = await client.getOrderStatus({
    user: wallet,
    oid: clientId ? value.toLowerCase() : Number(value),
  });
  if (result.status === "unknownOid") {
    throw new Error("Hyperliquid found no order " + value + " for " + wallet + ".");
  }
  const row = flatten(result.order)[0];
  if (!row) throw new Error("Hyperliquid returned an empty order.");
  const children: OrderStatusChild[] = [];
  const pending = (result.order.order.children ?? []).map((child) => ({
    child, parentOrderId: row.orderId,
  }));
  while (pending.length) {
    const next = pending.shift();
    if (!next) break;
    children.push({
      orderId: next.child.oid,
      parentOrderId: next.parentOrderId,
      symbol: next.child.coin,
      side: next.child.side === "B" ? "buy" : "sell",
      orderType: next.child.orderType,
      size: numeric(next.child.sz, "size"),
      limitPrice: numeric(next.child.limitPx, "limit price"),
      triggerPrice: next.child.isTrigger ? numeric(next.child.triggerPx, "trigger price") : null,
    });
    for (const child of next.child.children ?? []) {
      pending.push({ child, parentOrderId: next.child.oid });
    }
  }
  return { address: wallet, order: row, children };
}

export interface OrderStatusChild {
  orderId: number;
  parentOrderId: number;
  symbol: string;
  side: "buy" | "sell";
  orderType: string;
  size: number;
  limitPrice: number;
  triggerPrice: number | null;
}

export function orderHistoryToCsv(rows: readonly OrderHistoryRow[]): string {
  return marginToCsv(rows.map((row) => ({ ...row })));
}
