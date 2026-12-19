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
