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

const open = {
  ...closed(0, 0), status: 'Open', direction: 'Long',
  planned: { ...plan, positionSize: 1.25, riskAmount: 50 },
  actual: { entry: 100, positionSize: 1.25, exit: 0, fees: 0, commission: 0, swap: 0, slippage: 0 },
  exits: [{ exitPrice: 500, sizePercent: 100 }], timeline: []
};
const fill = { price: 104, percent: 40, fees: 1, commission: 2, swap: -1, slippage: 0.5, reason: 'Win' };

test('actual partial executions replace targets, then add costs exactly once', () => {
  const part = calc.recordFill(open, fill, 'first');
  // 0.5 lots × 10 × 2 × 4 = 40. Costs 4.50. 35.50 / 50 = 0.71.
  assert.deepEqual([part.status, part.exits.length, part.actual.exit, part.result.netPL,
    part.result.rMultiple, calc.openRisk(part)], ['Open', 1, 104, 35.5, 0.71, 30]);
  assert.equal(calc.calculatePortfolioMetrics([part]).totalPL, 0);
  const end = calc.recordFill(part, { ...fill, percent: 60, price: 98, fees: 0, swap: 1, slippage: 0 }, 'last');
  // Remaining 0.75 lots lose 30 and pay 2 commission with a 1 credit.
  assert.deepEqual([end.status, end.actual.exit, end.result.grossPL, end.result.netPL,
    end.result.rMultiple, calc.openRisk(end)], ['Closed', 100.4, 10, 4.5, 0.09, 0]);
  assert.deepEqual(end.exits.map(e => e.realizedPL), [35.5, -31]);
  assert.equal(open.exits[0].exitPrice, 500);
  assert.throws(() => calc.recordFill(part, { ...fill, percent: 61 }, 'over'));
  assert.throws(() => calc.recordFill(end, fill, 'again'));
});

test('short uses actual entry and manual lots, and costs can reverse a gain', () => {
  const short = { ...open, direction: 'Short', planned: { ...open.planned, stopLoss: 102 },
    actual: { ...open.actual, entry: 99, lotSize: 0.1 } };
  const end = calc.recordFill(short, { ...fill, price: 98, percent: 100 }, 'exit');
  assert.deepEqual(end.result, { grossPL: 2, netPL: -2.5, rMultiple: -0.05, status: 'Loss' });
  const reopened = calc.resetExecution({ ...end, status: 'Open' });
  assert.deepEqual([reopened.actual.exit, reopened.actual.swap, reopened.exits.length, reopened.result.netPL], [0, 0, 0, 0]);
});

test('zero risk, nonfinite costs, negative fees and zero exit sizes fail closed', () => {
  for (const bad of [{ price: 0 }, { percent: 0 }, { commission: -1 }, { slippage: Infinity }, { swap: NaN }])
    assert.throws(() => calc.recordFill(open, { ...fill, ...bad }, 'invalid'));
  assert.throws(() => calc.recordFill({ ...open, planned: { ...open.planned, riskAmount: 0 } }, fill, 'invalid'));
});

test('partial labels use net sign and a cent counts as a decisive result', () => {
  const rows = [closed(0.01, 0.01), closed(-0.02, -0.02), closed(-0.03, -0.03), closed(0, 0)];
  rows[0].result.status = 'Partial Win';
  rows[1].result.status = 'Partial Loss';
  const m = calc.calculatePortfolioMetrics(rows);
  assert.deepEqual([m.winningTradesCount, m.losingTradesCount, m.breakevenTradesCount], [1, 2, 1]);
  assert.deepEqual([m.winRate, m.profitFactor, m.avgR, m.expectancy], [33.3, 0.2, -0.01, -0.01]);
});

test('fractional fills finish at 100% without dropping a cent or double counting', () => {
  const execute = (trade, percent) => calc.recordFill(trade, {
    ...fill, percent, price: 101, commission: 0, fees: 0, swap: 0, slippage: 0
  }, 'fill');
  const first = execute(open, 33.33);
  const second = execute(first, 33.33);
  assert.equal(calc.remainingPercent(second), 33.34);
  const end = execute(second, 33.34);
  assert.equal(end.status, 'Closed');
  assert.equal(end.result.netPL, 25);
  assert.equal(end.exits.reduce((cents, e) => cents + Math.round(e.realizedPL * 100), 0), 2500);
  assert.equal(calc.openRisk({ ...first, isArchived: true }), 0);
});

test('sub-cent price changes use full units and short-side signs', () => {
  const forex = calc.calculateRiskAndPositionSize({
    entry: 1.1, stopLoss: 1.102, takeProfit: 1.094, direction: 'Short',
    accountBalance: 10000, riskPercent: 1, contractSize: 100000, pointValue: 1
  });
  assert(Math.abs(forex.positionSize - 0.5) < 1e-10);
  assert.deepEqual([forex.potentialLoss, forex.potentialProfit, forex.plannedRR], [100, 300, 3]);
});
