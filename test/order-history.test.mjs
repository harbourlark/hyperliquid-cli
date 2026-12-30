import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fetchOrderHistory, fetchOrderStatus, orderHistoryToCsv } from "../dist/index.js";

const user = "0x1111111111111111111111111111111111111111";
const clientId = "0x22222222222222222222222222222222";
function order(oid, overrides = {}) {
  return {
    oid, coin: "BTC", side: "B", limitPx: "50000", sz: "1", origSz: "2",
    timestamp: 1000, triggerCondition: "N/A", isTrigger: false, triggerPx: "0",
    children: [], isPositionTpsl: false, reduceOnly: false, orderType: "Limit",
    tif: "Gtc", cloid: null, ...overrides,
  };
}
const child = order(3, { coin: "@107", side: "A", isTrigger: true, triggerPx: "60", triggerCondition: "Price > 60" });
const entries = [
  { order: order(1, { children: [child] }), status: "open", statusTimestamp: 1000 },
  { order: order(1, { sz: "0", children: [child] }), status: "filled", statusTimestamp: 4000 },
  { order: order(2, { side: "A" }), status: "marginCanceled", statusTimestamp: 3000 },
  { order: child, status: "badAloPxRejected", statusTimestamp: 2000 },
];
const client = {
  async resolveAsset(symbol) { return { canonicalName: symbol === "HYPE/USDC" ? "@107" : symbol }; },
  async getOrderHistory({ user: requested }) {
    assert.equal(requested, user);
    return entries;
  },
  async getOrderStatus({ oid }) {
    if (oid === clientId || oid === 3) return { status: "order", order: entries[3] };
    if (oid === 1) return { status: "order", order: entries[1] };
    return { status: "unknownOid" };
  },
};

test("order history keeps the latest state and summarises matched orders", async () => {
  const report = await fetchOrderHistory(client, user, { limit: 2 });
  assert.equal(report.returnedByExchange, 4);
  assert.equal(report.matchedOrders, 3);
  assert.deepEqual(report.orders.map((o) => o.orderId), [1, 2]);
  assert.deepEqual(report.summary, { open: 0, filled: 1, cancelled: 1, rejected: 1, other: 0 });

  const spot = await fetchOrderHistory(client, user, { symbols: ["HYPE/USDC"], statuses: ["rejected"] });
  assert.equal(spot.orders.length, 1);
  assert.equal(spot.orders[0].parentOrderId, 1);
  assert.equal(spot.orders[0].triggerPrice, 60);

  const cancelled = await fetchOrderHistory(client, user, {
    statuses: ["canceled"], side: "sell",
    start: "1970-01-01T00:00:02Z", end: "1970-01-01T00:00:03Z",
  });
  assert.deepEqual(cancelled.orders.map((o) => o.orderId), [2]);

  const chronological = await fetchOrderHistory(client, user, { oldestFirst: true });
  assert.deepEqual(chronological.orders.map((o) => o.orderId), [3, 2, 1]);
  const csv = orderHistoryToCsv(spot.orders);
  assert.match(csv, /isPositionTpsl/);
  assert.equal(csv.split("\n").length, 2);
});

test("order history resolves equal timestamps and ignores placeholder child IDs", async () => {
  const parent = order(10, { children: [order(10)] });
  const history = [
    { order: parent, status: "filled", statusTimestamp: 1000 },
    { order: parent, status: "open", statusTimestamp: 1000 },
  ];
  for (const items of [history, [...history].reverse()]) {
    const report = await fetchOrderHistory({ ...client, async getOrderHistory() { return items; } }, user);
    assert.equal(report.orders[0].status, "filled");
    assert.equal(report.orders[0].parentOrderId, null);
  }
});

test("order status accepts exchange and client order IDs", async () => {
  assert.equal((await fetchOrderStatus(client, user, "1")).children[0].orderId, 3);
  assert.equal((await fetchOrderStatus(client, user, clientId)).order.orderId, 3);
  await assert.rejects(fetchOrderStatus(client, user, "99"), /found no order/);
  await assert.rejects(fetchOrderStatus(client, user, "9007199254740993"), /numeric order ID/);
  await assert.rejects(fetchOrderHistory(client, "invalid"), /Hyperliquid address/);
});

test("order history CLI rejects invalid and live requests", () => {
  for (const args of [
    ["order-history"],
    ["order-history", "--address", user, "--live"],
    ["order-history", "--address", user, "--json", "--csv"],
    ["order-history", "--address", user, "--side", "both"],
    ["order-status", "--address", user],
    ["order-status", "1", "--address", user, "--unknown"],
  ]) {
    const env = { ...process.env };
    delete env.HYPERLIQUID_ACCOUNT_ADDRESS;
    const result = spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8", env });
    assert.equal(result.status, 2, result.stderr);
  }
});
