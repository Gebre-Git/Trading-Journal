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
  if (!entry || !stopLoss || !exitOrTP || entry <= 0 || stopLoss <= 0 || exitOrTP <= 0) return 0;

  const riskDistance    = direction === 'Long' ? entry - stopLoss    : stopLoss - entry;
  const rewardDistance  = direction === 'Long' ? exitOrTP - entry    : entry - exitOrTP;

  if (riskDistance <= 0) return 0;
  // RR = abs(reward) / abs(risk) — always positive for correct direction levels
  return rewardDistance / riskDistance;
}

export function calculateRiskAndPositionSize(params: PositionCalculationParams): PositionCalculationResult {
  const {
    entry,
    stopLoss,
    takeProfit = 0,
    riskPercent,
    accountBalance,
    direction,
    pointValue = 1,
    contractSize = 1
  } = params;

  if (!entry || !stopLoss || entry <= 0 || stopLoss <= 0 || accountBalance <= 0 || riskPercent <= 0) {
    return {
      stopDistance: 0,
      targetDistance: 0,
      riskAmount: 0,
      plannedRR: 0,
      positionSize: 0,
      potentialLoss: 0,
      potentialProfit: 0,
      isValid: false,
      message: 'Invalid price levels or balance'
    };
  }

  // Risk distance: always positive when SL is on the correct side of entry
  const stopDistance   = direction === 'Long' ? (entry - stopLoss)   : (stopLoss - entry);
  // Reward distance: always positive when TP is on the correct side of entry
  const targetDistance = takeProfit > 0
    ? (direction === 'Long' ? (takeProfit - entry) : (entry - takeProfit))
    : 0;

  if (stopDistance <= 0) {
    return {
      stopDistance: 0,
      targetDistance: 0,
      riskAmount: 0,
      plannedRR: 0,
      positionSize: 0,
      potentialLoss: 0,
      potentialProfit: 0,
      isValid: false,
      message: direction === 'Long' ? 'Stop Loss must be below Entry for Long' : 'Stop Loss must be above Entry for Short'
    };
  }

  const riskAmount = (accountBalance * riskPercent) / 100;
  // Planned RR = reward distance / risk distance (pure price-based, no dollar values involved)
  const plannedRR = targetDistance > 0 ? targetDistance / stopDistance : 0;

  // Position Sizing: RiskAmount / (StopDistance × PointValue × ContractSize)
  const positionSize = riskAmount / (stopDistance * (pointValue || 1) * (contractSize || 1));
  const potentialLoss = riskAmount;
  const potentialProfit = riskAmount * plannedRR;

  return {
    stopDistance: Number(stopDistance.toFixed(5)),
    targetDistance: Number(targetDistance.toFixed(5)),
    riskAmount: Number(riskAmount.toFixed(2)),
    plannedRR: Number(plannedRR.toFixed(2)),
    positionSize: Number(positionSize.toFixed(2)),
    potentialLoss: Number(potentialLoss.toFixed(2)),
    potentialProfit: Number(potentialProfit.toFixed(2)),
    isValid: true
  };
}

export interface MultiExitCalculationResult {
  weightedExitPrice: number;
  totalRealizedPL: number;
  totalRealizedR: number;
  remainingSizePercent: number;
  exitsCount: number;
}

export function calculateMultiExitResults(
  exits: TradeExit[],
  plannedRiskAmount: number,
  entry?: number,
  stopLoss?: number,
  direction?: 'Long' | 'Short'
): MultiExitCalculationResult {
  if (!exits || exits.length === 0) {
    return {
      weightedExitPrice: 0,
      totalRealizedPL: 0,
      totalRealizedR: 0,
      remainingSizePercent: 100,
      exitsCount: 0
    };
  }

  let totalWeight = 0;
  let weightedPriceSum = 0;
  let totalPL = 0;
  // Weighted sum of per-exit R values (each exit's R × its size %)
  let weightedRSum = 0;

  const initialRisk = (entry && stopLoss && direction)
    ? (direction === 'Long' ? entry - stopLoss : stopLoss - entry)
    : 0;

  exits.forEach(exit => {
    const sizePct = exit.sizePercent || 0;
    totalWeight += sizePct;
    weightedPriceSum += (exit.exitPrice || 0) * sizePct;
    totalPL += (exit.realizedPL || 0);

    // Per-exit R = price distance / initial risk (pure price-based, no lot size)
    if (entry && initialRisk > 0 && exit.exitPrice) {
      const exitPriceDiff = direction === 'Long'
        ? exit.exitPrice - entry
        : entry - exit.exitPrice;
      const exitR = exitPriceDiff / initialRisk;
      weightedRSum += exitR * sizePct;
    }
  });

  const weightedExitPrice = totalWeight > 0 ? weightedPriceSum / totalWeight : 0;

  let totalRealizedR = 0;
  if (initialRisk > 0 && totalWeight > 0) {
    // Weighted average R across all partial exits
    // = sum(exitR × sizePercent) / totalSizePercent
    totalRealizedR = weightedRSum / totalWeight;
  } else if (plannedRiskAmount > 0) {
    // Fallback: dollar-based when price levels aren't available
    totalRealizedR = totalPL / plannedRiskAmount;
  }

  const remainingSizePercent = Math.max(0, 100 - totalWeight);

  return {
    weightedExitPrice: Number(weightedExitPrice.toFixed(5)),
    totalRealizedPL: Number(totalPL.toFixed(2)),
    totalRealizedR: Number(totalRealizedR.toFixed(2)),
    remainingSizePercent: Number(remainingSizePercent.toFixed(1)),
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
