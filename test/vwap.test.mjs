import { it } from 'node:test';
import assert from 'node:assert/strict';
import { planVwap, buildVwap, fetchVwap, parseVwapOptions, vwapToCsv, VwapInputError } from '../dist/vwap.js';

const HOUR = 3_600_000;
const NOW = Date.parse('2027-01-02T03:00:00Z');

function candle(time, high, low, close, volume, step = HOUR) {
  return { t: time, T: time + step - 1, s: 'BTC', i: '1h', o: String(close), h: String(high), l: String(low), c: String(close), v: String(volume), n: 1 };
}
function fixture() {
  const plan = planVwap({ symbols: ['BTC'], modes: ['daily', 'anchored'], interval: '1h', periods: 2, anchor: '2027-01-01' }, NOW);
  const candles = [];
  for (let t = plan.start, i = 0; t < plan.end; t += HOUR, i++) {
    const p = i % 3 === 0 ? 100 : i % 3 === 1 ? 110 : 90;
    candles.push(candle(t, p + 2, p - 2, p, i % 2 === 0 ? 2 : 8));
  }
  return { plan, candles };
}

it('calculates weighted VWAP and bands and resets at UTC day boundaries', () => {
  const t = Date.parse('2027-01-01T22:00:00Z');
  const plan = planVwap({ symbols: ['BTC'], modes: ['daily'], interval: '1h', periods: 2, source: 'close' }, Date.parse('2027-01-02T01:00:00Z'));
  const candles = [];
  for (let time = plan.start; time < t; time += HOUR) candles.push(candle(time, 100, 100, 100, 0));
  candles.push(candle(t, 100, 100, 100, 2));
  candles.push(candle(t + HOUR, 110, 110, 110, 8));
  candles.push(candle(t + 2 * HOUR, 120, 120, 120, 3));
  const s = buildVwap(candles, plan, 'daily');
  assert.equal(s.points[0].vwap, null);
  const last = s.periods[0];
  assert.ok(Math.abs(last.vwap - 108) < 1e-8);
  assert.ok(Math.abs(last.standardDeviation - 4) < 1e-8);
  assert.deepEqual(last.bands.map(b => [Math.round(b.lower), Math.round(b.upper)]), [[104, 112], [100, 116]]);
  const next = s.latest;
  assert.equal(next.periodStart, '2027-01-02T00:00:00.000Z');
  assert.equal(next.vwap, 120);
  assert.equal(next.standardDeviation, 0);
  assert.equal(next.cross, null);
});

it('plans Monday weekly and calendar monthly periods', () => {
  const plan = planVwap({ symbols: ['BTC'], modes: ['weekly', 'monthly', 'rolling'], interval: '1d', periods: 2, window: 3, count: 5 }, NOW);
  assert.equal(new Date(plan.ranges.weekly.start).toISOString(), '2026-12-21T00:00:00.000Z');
  assert.equal(new Date(plan.ranges.monthly.start).toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(plan.ranges.rolling.start, plan.ranges.rolling.outputStart - 2 * 24 * HOUR);
});

it('marks missing candles, ignores unfinished candles and calculates rolling windows', () => {
  const { plan, candles } = fixture();
  const removed = candles[5];
  const data = candles.filter(c => c !== removed);
  data.push(candle(NOW, 200, 200, 200, 100));
  const s = buildVwap(data, plan, 'daily');
  assert.equal(s.missingCandles, 1);
  assert.equal(s.periods[0].partial, true);
  assert.equal(s.periods[1].partial, false);
  assert.ok(s.points.every(p => Date.parse(p.time) < NOW));

  const rolling = planVwap({ symbols: ['BTC'], modes: ['rolling'], interval: '1h', window: 3, count: 3, source: 'close' }, NOW);
  const r = buildVwap(candles, rolling, 'rolling');
  assert.equal(r.points.length, 3);
  const last = candles.slice(-3);
  const expected = last.reduce((sum, c) => sum + Number(c.c) * Number(c.v), 0) / last.reduce((sum, c) => sum + Number(c.v), 0);
  assert.ok(Math.abs(r.latest.vwap - expected) < 1e-8);
});

it('fetches once per market, preserves other markets after errors and removes alias duplicates', async () => {
  const { candles } = fixture();
  const calls = [];
  const client = { async getCandles(p) { calls.push(p); if (p.coin === 'BAD') throw new Error('unavailable'); return candles; } };
  const report = await fetchVwap(client, async s => {
    if (s === 'HYPE/USDC' || s === '@107') return '@107';
    return s;
  }, { symbols: ['BTC', 'BAD', 'HYPE/USDC', '@107'], modes: ['daily'], interval: '1h', periods: 2 }, NOW);
  assert.deepEqual(report.markets.map(m => [m.symbol, m.status]), [['BTC', 'ok'], ['BAD', 'error'], ['@107', 'ok']]);
  assert.equal(calls.filter(c => c.coin === 'BTC').length, 1);
  assert.equal(report.warnings.length, 1);
  assert.equal(vwapToCsv(report).trim().split('\n').length, 1 + 54);
  assert.equal(vwapToCsv(report, true).trim().split('\n').length, 5);
});

it('rejects invalid options before requesting candles', async () => {
  let calls = 0;
  const client = { async getCandles() { calls++; return []; } };
  for (const options of [
    { symbols: [] },
    { symbols: ['BTC'], modes: ['anchored'] },
    { symbols: ['BTC'], modes: ['anchored'], anchor: '2026-02-30' },
    { symbols: ['BTC'], modes: ['anchored'], anchor: '2027-01-01T00:15:00Z', interval: '1h' },
    { symbols: ['BTC'], end: '2028-01-01' },
    { symbols: ['BTC'], modes: ['monthly'], interval: '1m', periods: 2 },
    { symbols: ['BTC'], bands: [0] },
  ]) {
    await assert.rejects(fetchVwap(client, async s => s, options, NOW), VwapInputError);
  }
  assert.equal(calls, 0);
  assert.throws(() => parseVwapOptions(n => n === 'modes' ? 'bad' : undefined), VwapInputError);
});
