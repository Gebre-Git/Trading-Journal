import type { Trade, TradeExit, TradeOutcome, TradeChecklistSnapshot } from '../types';

export interface PositionCalculationParams {
  entry: number;
  stopLoss: number;
  takeProfit?: number;
  riskPercent: number;
  accountBalance: number;
  direction: 'Long' | 'Short';
  pointValue?: number;
  contractSize?: number;
  lotSize?: number;
}

export interface PositionCalculationResult {
  stopDistance: number;
  targetDistance: number;
  riskAmount: number;
  plannedRR: number;
  positionSize: number;
  potentialLoss: number;
  potentialProfit: number;
  isValid: boolean;
  message?: string;
}

/**
 * Core RR formula — always price-distance based, direction-aware.
 *
 * LONG:  risk = entry − SL,  reward = TP − entry
 * SHORT: risk = SL − entry,  reward = entry − TP
 *
 * Both produce positive distances when price levels are correct for the direction.
 * Returns 0 if any required input is missing/invalid.
 */
export function computePriceBasedRR(
  entry: number,
  stopLoss: number,
  exitOrTP: number,
  direction: 'Long' | 'Short'
): number {
  if (![entry, stopLoss, exitOrTP].every(positive)) return 0;

  const riskDistance    = direction === 'Long' ? entry - stopLoss    : stopLoss - entry;
  const rewardDistance  = direction === 'Long' ? exitOrTP - entry    : entry - exitOrTP;

  if (riskDistance <= 0) return 0;
  // RR = abs(reward) / abs(risk) — always positive for correct direction levels
  return rewardDistance / riskDistance;
}

const positive = (n: number) => Number.isFinite(n) && n > 0;
const round = (n: number, digits: number) => Number(n.toFixed(digits));

// Lots × units per lot × cash per unit for a 1.0 price move.
export function cashPerPriceUnit(lots: number, contractSize = 1, pointValue = 1) {
  if (![lots, contractSize, pointValue].every(positive)) return 0;
  return lots * contractSize * pointValue;
}

export function calculateRiskAndPositionSize(params: PositionCalculationParams): PositionCalculationResult {
  const { entry, stopLoss, takeProfit = 0, riskPercent, accountBalance, direction,
    pointValue = 1, contractSize = 1, lotSize } = params;
  const invalid = (message: string) => ({
    stopDistance: 0, targetDistance: 0, riskAmount: 0, plannedRR: 0, positionSize: 0,
    potentialLoss: 0, potentialProfit: 0, isValid: false, message
  });
  if (![entry, stopLoss, accountBalance, pointValue, contractSize].every(positive) ||
      (lotSize === undefined ? !positive(riskPercent) || riskPercent > 100 : !positive(lotSize))) {
    return invalid('Check prices, balance, risk, lot size and contract values.');
  }
  const sign = direction === 'Long' ? 1 : -1;
  const stopDistance = (entry - stopLoss) * sign;
  const targetDistance = takeProfit === 0 ? 0 : (takeProfit - entry) * sign;
  if (stopDistance <= 0 || (takeProfit !== 0 && (!positive(takeProfit) || targetDistance <= 0))) {
    return invalid('Stop and target must be on the correct sides of entry.');
  }
  const lossPerLot = stopDistance * cashPerPriceUnit(1, contractSize, pointValue);
  const positionSize = lotSize ?? (accountBalance * riskPercent / 100) / lossPerLot;
  const exposure = cashPerPriceUnit(positionSize, contractSize, pointValue);
  const riskAmount = round(stopDistance * exposure, 2);
  const potentialProfit = round(targetDistance * exposure, 2);
  if (!positive(riskAmount) || !positive(positionSize) || !Number.isFinite(potentialProfit)) {
    return invalid('Position risk must be finite and at least one cent.');
  }
  return {
    stopDistance: Number(stopDistance.toPrecision(12)),
    targetDistance: Number(targetDistance.toPrecision(12)),
    riskAmount, plannedRR: round(targetDistance / stopDistance, 2), positionSize,
    potentialLoss: riskAmount, potentialProfit, isValid: true
  };
}

export function calculateMultiExitResults(
  exits: TradeExit[], plannedRiskAmount: number, entry?: number, stopLoss?: number,
  direction?: Trade['direction']
) {
  let percent = 0;
  let weighted = 0;
  let realized = 0;
  let r = 0;
  const preview = entry !== undefined && stopLoss !== undefined && direction !== undefined;
  const valid = exits.every(exit => {
    if (!positive(exit.sizePercent) || !positive(exit.exitPrice)) return false;
    percent += exit.sizePercent;
    weighted += exit.exitPrice * exit.sizePercent;
    if (preview) {
      r += computePriceBasedRR(entry, stopLoss, exit.exitPrice, direction) * exit.sizePercent / 100;
    } else {
      realized += exit.realizedPL;
    }
    return percent <= 100 + 1e-8;
  });
  if (!preview && plannedRiskAmount > 0) r = realized / plannedRiskAmount;
  return {
    isValid: valid,
    weightedExitPrice: valid && percent ? Number((weighted / percent).toPrecision(12)) : 0,
    totalRealizedPL: valid ? round(preview ? r * plannedRiskAmount : realized, 2) : 0,
    totalRealizedR: valid ? round(r, 6) : 0,
    remainingSizePercent: valid ? Math.max(0, round(100 - percent, 8)) : 0,
    exitsCount: exits.length
  };
}

export interface PortfolioMetrics {
  totalTrades: number;
  closedTradesCount: number;
  winningTradesCount: number;
  losingTradesCount: number;
  breakevenTradesCount: number;
  winRate: number; // 0 - 100
  totalPL: number;
  totalR: number;
  avgR: number;
  avgWinPL: number;
  avgLossPL: number;
  largestWinPL: number;
  largestLossPL: number;
  profitFactor: number;
  expectancy: number; // Expectancy per trade ($)
  expectancyR: number; // Expectancy per trade in R
  maxDrawdownAmount: number;
  maxDrawdownPercent: number;
  currentDrawdownAmount: number;
  currentDrawdownPercent: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  currentStreak: number; // + for wins, - for losses
  avgAdherencePercent: number | null;
  overallQualityScore: number | null; // 1-10
  violationCount: number;
  hasEnoughData: boolean;
}

export function compareTrades(a: Trade, b: Trade) {
  const key = (t: Trade) => t.date + 'T' + (t.time || '00:00').padEnd(8, ':00');
  return key(a).localeCompare(key(b)) || a.id.localeCompare(b.id);
}

export function outcomeFor(net: number, hint?: TradeOutcome): TradeOutcome {
  if (net > 0) return hint === 'Partial Win' ? hint : 'Win';
  if (net < 0) return hint === 'Partial Loss' ? hint : 'Loss';
  return 'Breakeven';
}

export function adherence(snapshot?: Pick<TradeChecklistSnapshot, 'items'> & Partial<TradeChecklistSnapshot>): number | null {
  const items = snapshot?.items;
  if (items?.length) return Number((100 * items.filter(i => i.checked).length / items.length).toFixed(2));
  if (snapshot?.total && snapshot.completed !== undefined && snapshot.total > 0 && snapshot.completed >= 0 && snapshot.completed <= snapshot.total)
    return Number((100 * snapshot.completed / snapshot.total).toFixed(2));
  return null;
}

export function formatAdherence(value: number | null) {
  return value === null ? 'N/A' : value + '%';
}

export function calculatePortfolioMetrics(trades: Trade[], accountInitialBalance = 0): PortfolioMetrics {
  const closedTrades = trades.filter(t => t.status === 'Closed' && !t.isArchived).sort(compareTrades);

  if (closedTrades.length === 0) {
    return {
      totalTrades: trades.length,
      closedTradesCount: 0,
      winningTradesCount: 0,
      losingTradesCount: 0,
      breakevenTradesCount: 0,
      winRate: 0,
      totalPL: 0,
      totalR: 0,
      avgR: 0,
      avgWinPL: 0,
      avgLossPL: 0,
      largestWinPL: 0,
      largestLossPL: 0,
      profitFactor: 0,
      expectancy: 0,
      expectancyR: 0,
      maxDrawdownAmount: 0,
      maxDrawdownPercent: 0,
      currentDrawdownAmount: 0,
      currentDrawdownPercent: 0,
      maxConsecutiveWins: 0,
      maxConsecutiveLosses: 0,
      currentStreak: 0,
      avgAdherencePercent: null,
      overallQualityScore: null,
      violationCount: 0,
      hasEnoughData: false
    };
  }

  let winningCount = 0;
  let losingCount = 0;
  let breakevenCount = 0;

  let grossWins = 0;
  let grossLosses = 0;
  let totalPL = 0;
  let totalR = 0;
  let largestWinPL = 0;
  let largestLossPL = 0;

  let maxWinsStreak = 0;
  let maxLossesStreak = 0;
  let currentWins = 0;
  let currentLosses = 0;
  let lastOutcome: 'win' | 'loss' | 'breakeven' | null = null;

  let totalAdherence = 0;
  let totalQuality = 0;
  let qualityCount = 0;
  let totalViolations = 0;

  // Equity curve tracking
  let peakBalance = accountInitialBalance;
  let currentBalance = accountInitialBalance;
  let maxDDAmount = 0;
  let maxDDPercent = 0;

  let adherenceCount = 0;
  closedTrades.forEach(t => {
    const pl = t.result?.netPL || 0;
    const r = t.result?.rMultiple || 0;
    totalPL += pl;
    totalR += r;

    currentBalance += pl;
    if (currentBalance > peakBalance) {
      peakBalance = currentBalance;
    }
    const ddAmount = peakBalance - currentBalance;
    const ddPercent = peakBalance > 0 ? (ddAmount / peakBalance) * 100 : 0;
    if (ddAmount > maxDDAmount) maxDDAmount = ddAmount;
    if (ddPercent > maxDDPercent) maxDDPercent = ddPercent;

    if (pl > 0) {
      winningCount++;
      grossWins += pl;
      if (pl > largestWinPL) largestWinPL = pl;

      currentWins++;
      currentLosses = 0;
      if (currentWins > maxWinsStreak) maxWinsStreak = currentWins;
      lastOutcome = 'win';
    } else if (pl < 0) {
      losingCount++;
      grossLosses += Math.abs(pl);
      if (pl < largestLossPL) largestLossPL = pl;

      currentLosses++;
      currentWins = 0;
      if (currentLosses > maxLossesStreak) maxLossesStreak = currentLosses;
      lastOutcome = 'loss';
    } else {
      breakevenCount++;
      currentWins = 0;
      currentLosses = 0;
      lastOutcome = 'breakeven';
    }

    const percent = adherence(t.checklistSnapshot);
    if (percent !== null) {
      totalAdherence += percent;
      adherenceCount++;
    }

    if (t.qualityScores?.overall) {
      totalQuality += t.qualityScores.overall;
      qualityCount++;
    }

    if (t.violations && t.violations.length > 0) {
      totalViolations += t.violations.length;
    }
  });

  const decisive = winningCount + losingCount;
  const winRate = decisive ? winningCount * 100 / decisive : 0;
  const avgWinPL = winningCount ? grossWins / winningCount : 0;
  const avgLossPL = losingCount ? grossLosses / losingCount : 0;
  const avgR = totalR / closedTrades.length;
  const profitFactor = grossLosses ? grossWins / grossLosses : grossWins ? Infinity : 0;
  const expectancy = totalPL / closedTrades.length;
  const expectancyR = avgR;

  const currentDDAmount = peakBalance - currentBalance;
  const currentDDPercent = peakBalance > 0 ? (currentDDAmount / peakBalance) * 100 : 0;

  const currentStreak = lastOutcome === 'win' ? currentWins : lastOutcome === 'loss' ? -currentLosses : 0;
  return {
    totalTrades: trades.length,
    closedTradesCount: closedTrades.length,
    winningTradesCount: winningCount,
    losingTradesCount: losingCount,
    breakevenTradesCount: breakevenCount,
    winRate: Number(winRate.toFixed(1)),
    totalPL: Number(totalPL.toFixed(2)),
    totalR: Number(totalR.toFixed(2)),
    avgR: Number(avgR.toFixed(2)),
    avgWinPL: Number(avgWinPL.toFixed(2)),
    avgLossPL: Number(avgLossPL.toFixed(2)),
    largestWinPL: Number(largestWinPL.toFixed(2)),
    largestLossPL: Number(largestLossPL.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    expectancy: Number(expectancy.toFixed(2)),
    expectancyR: Number(expectancyR.toFixed(2)),
    maxDrawdownAmount: Number(maxDDAmount.toFixed(2)),
    maxDrawdownPercent: Number(maxDDPercent.toFixed(1)),
    currentDrawdownAmount: Number(currentDDAmount.toFixed(2)),
    currentDrawdownPercent: Number(currentDDPercent.toFixed(1)),
    maxConsecutiveWins: maxWinsStreak,
    maxConsecutiveLosses: maxLossesStreak,
    currentStreak,
    avgAdherencePercent: adherenceCount ? Number((totalAdherence / adherenceCount).toFixed(1)) : null,
    overallQualityScore: qualityCount ? Number((totalQuality / qualityCount).toFixed(1)) : null,
    violationCount: totalViolations,
    hasEnoughData: closedTrades.length >= 1
  };
}

export interface AdherenceBucketMetric {
  bucketLabel: string;
  minPercent: number;
  maxPercent: number;
  tradeCount: number;
  winRate: number;
  avgR: number;
  totalR: number;
  totalPL: number;
  profitFactor: number;
}

export function calculateAdherenceBuckets(trades: Trade[]): AdherenceBucketMetric[] {
  const closed = trades.filter(t => t.status === 'Closed' && !t.isArchived);

  const buckets = [
    { label: '90 – 100%', min: 90, max: 100 },
    { label: '80 – 89%', min: 80, max: 89.9 },
    { label: '70 – 79%', min: 70, max: 79.9 },
    { label: '60 – 69%', min: 60, max: 69.9 },
    { label: '< 60%', min: 0, max: 59.9 }
  ];

  return buckets.map(b => {
    const bucketTrades = closed.filter(t => {
      const p = adherence(t.checklistSnapshot);
      return p !== null && p >= b.min && Math.floor(p) <= b.max;
    });

    const metrics = calculatePortfolioMetrics(bucketTrades);

    return {
      bucketLabel: b.label,
      minPercent: b.min,
      maxPercent: b.max,
      tradeCount: bucketTrades.length,
      winRate: metrics.winRate,
      avgR: metrics.avgR,
      totalR: metrics.totalR,
      totalPL: metrics.totalPL,
      profitFactor: metrics.profitFactor
    };
  });
}

// =====================================================================
// PROFIT CONSISTENCY CALCULATION
// Prop firm rule: No single trade's profit can exceed X% of total net profit.
// =====================================================================
export interface ProfitConsistencyResult {
  totalNetPL: number;           // Sum of ALL closed trades PL (wins + losses)
  consistencyLimit: number;     // target% of totalNetPL — max any single trade can earn
  bestTradePL: number;          // Highest individual winning trade PL
  bestTradeDate: string;        // Date of that best trade
  consistencyTarget: number;    // Account's rule (e.g. 50%)
  isConsistent: boolean;        // true = passes rule
  status: 'Pass' | 'Fail' | 'N/A';
  winningTradesCount: number;
  totalClosedTrades: number;
}

export function calculateProfitConsistency(
  trades: Trade[],
  consistencyTarget: number = 0
): ProfitConsistencyResult {
  const closedTrades = trades.filter(t => t.status === 'Closed' && !t.isArchived);

  const empty: ProfitConsistencyResult = {
    totalNetPL: 0,
    consistencyLimit: 0,
    bestTradePL: 0,
    bestTradeDate: '',
    consistencyTarget,
    isConsistent: true,
    status: 'N/A',
    winningTradesCount: 0,
    totalClosedTrades: 0,
  };

  if (closedTrades.length === 0 || consistencyTarget <= 0) return empty;

  // Total net PL across ALL closed trades (wins + losses combined)
  const totalNetPL = closedTrades.reduce((sum, t) => sum + (t.result?.netPL || 0), 0);

  // Need positive net PL to be meaningful
  if (totalNetPL <= 0) return { ...empty, totalNetPL: Number(totalNetPL.toFixed(2)), totalClosedTrades: closedTrades.length };

  // The maximum any single trade is allowed to earn
  const consistencyLimit = (consistencyTarget / 100) * totalNetPL;

  // Best single winning trade
  const winningTrades = closedTrades.filter(t => (t.result?.netPL || 0) > 0);
  if (winningTrades.length === 0) return { ...empty, totalNetPL: Number(totalNetPL.toFixed(2)), totalClosedTrades: closedTrades.length };

  const bestTrade = winningTrades.reduce((best, t) =>
    (t.result?.netPL || 0) > (best.result?.netPL || 0) ? t : best
  , winningTrades[0]);

  const bestTradePL = bestTrade.result?.netPL || 0;
  const isConsistent = bestTradePL <= consistencyLimit;

  return {
    totalNetPL: Number(totalNetPL.toFixed(2)),
    consistencyLimit: Number(consistencyLimit.toFixed(2)),
    bestTradePL: Number(bestTradePL.toFixed(2)),
    bestTradeDate: bestTrade.date,
    consistencyTarget,
    isConsistent,
    status: isConsistent ? 'Pass' : 'Fail',
    winningTradesCount: winningTrades.length,
    totalClosedTrades: closedTrades.length,
  };
}

// Never infer missing fills from a zero net result. It may be a genuine breakeven.
export function rehydrateTradeResult(trade: Trade): Trade {
  if (trade.status !== 'Closed') return trade;
  const status = outcomeFor(trade.result.netPL, trade.result.status);
  return { ...trade, result: { ...trade.result, status } };
}

export interface Fill {
  price: number;
  percent: number; // share of original position, never of the remaining lots
  fees: number;
  commission: number;
  swap: number; // signed credit or debit
  slippage: number; // extra cash cost not already reflected in price
  reason: TradeOutcome;
}

export function filledExits(trade: Trade): TradeExit[] {
  // The old wizard stored planned targets in trade_exits without a filled quantity.
  return trade.exits.filter(exit => positive(exit.sizeQuantity ?? 0));
}

export function remainingPercent(trade: Trade) {
  const filled = filledExits(trade).reduce((total, exit) => total + exit.sizePercent, 0);
  return round(100 - filled, 8);
}

export function openRisk(trade: Trade) {
  return trade.status === 'Open' && !trade.isArchived
    ? trade.planned.riskAmount * Math.max(0, remainingPercent(trade)) / 100 : 0;
}

export function positionLots(trade: Trade) {
  return trade.actual.lotSize ?? trade.planned.lotSize ??
    (trade.actual.positionSize || trade.planned.positionSize);
}

// Shared by the close preview and save. Costs in the form belong to this fill.
export function recordFill(trade: Trade, fill: Fill, timestamp: string): Trade {
  const { planned, actual } = trade;
  const previous = filledExits(trade);
  const remaining = remainingPercent(trade);
  const lots = positionLots(trade);
  const entry = actual.entry || planned.entry;
  const exposure = cashPerPriceUnit(lots, planned.contractSize, planned.pointValue);
  if (!['Draft', 'Planned', 'Open'].includes(trade.status) || trade.isArchived)
    throw new Error('This trade cannot be closed.');
  if (![entry, exposure, planned.riskAmount, fill.price, fill.percent].every(positive) ||
      fill.percent > remaining + 1e-8 || fill.percent < 1e-8)
    throw new Error('Check the entry, risk, size and remaining percentage.');
  if (![fill.fees, fill.commission, fill.slippage].every(n => Number.isFinite(n) && n >= 0) ||
      !Number.isFinite(fill.swap)) throw new Error('Check costs and signed swap.');
  if (trade.status === 'Open' && actual.exit > 0 && !previous.length)
    throw new Error('Missing fill history. Review this trade before closing it.');

  const complete = Math.abs(fill.percent - remaining) < 1e-8;
  const percent = complete ? remaining : fill.percent;
  const direction = trade.direction === 'Long' ? 1 : -1;
  const exit: TradeExit = {
    id: '', levelName: complete ? 'Final exit' : 'Partial exit', exitPrice: fill.price,
    sizePercent: percent, sizeQuantity: lots * percent / 100,
    realizedPL: 0, realizedR: 0, exitReason: fill.reason, timestamp
  };
  const exits = [...previous, exit];
  const summary = calculateMultiExitResults(exits, planned.riskAmount);
  if (!summary.isValid) throw new Error('Invalid exit breakdown.');
  const gross = exits.reduce((sum, e) =>
    sum + direction * (e.exitPrice - entry) * exposure * e.sizePercent / 100, 0);
  const fees = actual.fees + fill.fees;
  const commission = actual.commission + fill.commission;
  const swap = actual.swap + fill.swap;
  const slippage = actual.slippage + fill.slippage;
  const netPL = round(gross - fees - commission + swap - slippage, 2);
  const rMultiple = round(netPL / planned.riskAmount, 6);
  if (![gross, netPL, rMultiple].every(Number.isFinite)) throw new Error('Invalid fill totals.');
  // Assign the rounding residual to the latest fill, keeping child totals additive.
  exit.realizedPL = round(netPL - summary.totalRealizedPL, 2);
  exit.realizedR = round(rMultiple - summary.totalRealizedR, 6);
  const status = outcomeFor(netPL, complete ? fill.reason : netPL > 0 ? 'Partial Win' : 'Partial Loss');
  return {
    ...trade, exits, status: complete ? 'Closed' : 'Open', updatedAt: timestamp,
    actual: { ...actual, entry, exit: summary.weightedExitPrice, positionSize: lots,
      fees, commission, swap, slippage, exitReason: fill.reason },
    result: { status, grossPL: round(gross, 2), netPL, rMultiple },
    timeline: [...trade.timeline, {
      id: '', timestamp, type: complete ? 'Closed' : 'Partial Exit',
      description: `${percent}% at ${fill.price} · ${status}`
    }]
  };
}

// A reopen explicitly reverses settlement. Preserve historical timeline events.
export function resetExecution(trade: Trade): Trade {
  return {
    ...trade, exits: [],
    actual: { entry: trade.planned.entry, exit: 0, positionSize: trade.planned.positionSize,
      lotSize: trade.planned.lotSize, fees: 0, commission: 0, swap: 0, slippage: 0, exitReason: '' },
    result: { status: 'Custom', grossPL: 0, netPL: 0, rMultiple: 0 }
  };
}
