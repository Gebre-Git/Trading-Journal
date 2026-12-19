import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as calc from '../src/utils/calculations.ts';

const closed = (netPL, rMultiple, extra = {}) => ({
  id: 'trade', status: 'Closed', date: '2026-01-01',
  result: { netPL, rMultiple, status: 'Win' }, ...extra
});

test('flat results count toward expectancy but are neutral for win rate', () => {
  const rows = [closed(100, 2), closed(-50, -1), closed(0, 0),
    closed(900, 9, { isArchived: true }), closed(900, 9, { status: 'Open' })];
  const m = calc.calculatePortfolioMetrics(rows, 400);
  assert.deepEqual([m.totalPL, m.totalR, m.avgR, m.expectancyR, m.expectancy, m.winRate, m.profitFactor],
    [50, 1, 0.33, 0.33, 16.67, 50, 2]);
  assert.equal(m.maxDrawdownPercent, 10); // 50 off a peak of 500
  assert.equal(calc.calculatePortfolioMetrics([closed(1, 1)]).profitFactor, Infinity);
  assert.equal(calc.calculatePortfolioMetrics([closed(-1, -1)]).profitFactor, 0);
  assert.equal(calc.calculatePortfolioMetrics([]).hasEnoughData, false);
});

test('missing checklists and ratings are unscored, independent of P&L', () => {
  const rows = [closed(1, 1), closed(-1, -1, {
    qualityScores: { overall: 6.2 },
    checklistSnapshot: { items: [{ checked: true }, { checked: false }], adherencePercent: 100 }
  })];
  const m = calc.calculatePortfolioMetrics(rows);
  assert.equal(m.avgAdherencePercent, 50);
  assert.equal(m.overallQualityScore, 6.2);
  assert.deepEqual(calc.calculateAdherenceBuckets(rows).map(b => b.tradeCount), [0, 0, 0, 0, 1]);
  assert.equal(calc.adherence({ items: [] }), null);
  assert.equal(calc.adherence({ items: [{ checked: false }] }), 0);
});

test('hydration never invents a gain on a recorded net breakeven', () => {
  const trade = closed(0, 0, { planned: { entry: 10, stopLoss: 9, riskAmount: 100 }, actual: { exit: 11 } });
  assert.equal(calc.rehydrateTradeResult(trade).result.status, 'Breakeven');
  assert.equal(calc.rehydrateTradeResult(trade).result.netPL, 0);
});

import { journalClock, tradeSession } from '../src/utils/tradeTime.ts';

test('journal date and clock cross midnight together and resolve to UTC sessions', () => {
  const now = new Date('2026-06-01T22:15:00Z');
  assert.deepEqual(journalClock('Africa/Addis_Ababa', now), { date: '2026-06-02', time: '01:15' });
  assert.equal(tradeSession('2026-06-02', '01:15', 'Africa/Addis_Ababa'), 'Asian Range');
  assert.equal(tradeSession('2026-06-01', '06:30', 'America/New_York'), 'NY AM Session');
  assert.equal(tradeSession('2026-01-01', '06:30', 'America/New_York'), 'NY Lunch Time');
  assert.equal(tradeSession('2026-03-08', '02:30', 'America/New_York'), 'Off-Hours');
});

test('UTC windows have unambiguous boundaries, including PostgreSQL times', () => {
  const expected = ['Off-Hours','London Open','Off-Hours','NY AM Session','NY Lunch Time',
    'Off-Hours','NY PM Session','Off-Hours','Asian Range'];
  assert.deepEqual(['00:00','02:00','05:00','08:30:00','11:00','13:00','13:30','16:00','20:00']
    .map(time => tradeSession('2026-01-01', time, 'UTC')), expected);
});
