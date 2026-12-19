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

const plan = { entry: 100, stopLoss: 98, takeProfit: 105, direction: 'Long',
  accountBalance: 5000, riskPercent: 1, contractSize: 10, pointValue: 2 };

test('sizing uses each multiplier once, with an explicit lot override', () => {
  const auto = calc.calculateRiskAndPositionSize(plan);
  // Each lot risks 2 × 10 × 2 = 40. 50 / 40 = 1.25.
  assert.deepEqual([auto.positionSize, auto.riskAmount, auto.potentialProfit], [1.25, 50, 125]);
  const manual = calc.calculateRiskAndPositionSize({ ...plan, lotSize: 0.25 });
  assert.deepEqual([manual.positionSize, manual.riskAmount, manual.potentialProfit], [0.25, 10, 25]);
  const small = calc.calculateRiskAndPositionSize({ ...plan, contractSize: 100000 });
  assert.equal(small.positionSize, 0.000125);
  for (const bad of [{ pointValue: 0 }, { contractSize: -1 }, { accountBalance: 0 },
    { lotSize: NaN }, { entry: Infinity }, { stopLoss: 100 }, { takeProfit: 99 }]) {
    assert.equal(calc.calculateRiskAndPositionSize({ ...plan, ...bad }).isValid, false);
  }
});

test('partial R is relative to the whole position, weighted price to the filled fraction', () => {
  const first = { exitPrice: 120, sizePercent: 50 };
  const preview = exits => calc.calculateMultiExitResults(exits, 100, 100, 90, 'Long');
  const half = preview([first]);
  assert.deepEqual([half.weightedExitPrice, half.totalRealizedR, half.totalRealizedPL], [120, 1, 100]);
  const mixed = preview([first, { exitPrice: 90, sizePercent: 25 }]);
  assert.deepEqual([mixed.weightedExitPrice, mixed.totalRealizedR, mixed.remainingSizePercent], [110, 0.75, 25]);
  assert.equal(preview([]).remainingSizePercent, 100);
  for (const sizePercent of [-1, 0, 51, NaN]) assert.equal(preview([first, { ...first, sizePercent }]).isValid, false);
});
