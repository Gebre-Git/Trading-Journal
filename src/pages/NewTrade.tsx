import React, { useState, useEffect } from 'react';
import { CloseTradeModal } from '../components/common/CloseTradeModal';
import { LazyImage } from '../components/common/LazyImage';
import { useJournal } from '../context/JournalContext';
import { Trade, TradeExit, TradeChecklistSnapshotItem, TradeScreenshot } from '../types';
import { filledExits, resetExecution, adherence, formatAdherence, calculateRiskAndPositionSize, calculateMultiExitResults } from '../utils/calculations';
import { validateTrade } from '../utils/validation';
import { PageId } from '../components/layout/Sidebar';

import { journalClock, tradeSession } from '../utils/tradeTime';

interface NewTradeProps {
  onNavigate: (page: PageId, tradeId?: string) => void;
  existingTrade?: Trade | null;
}

export const NewTrade: React.FC<NewTradeProps> = ({ onNavigate, existingTrade }) => {
  const { accounts, setups, saveTrade, saveScreenshotBlob, settings, showNotification } = useJournal();

  const [activeStep, setActiveStep] = useState<number>(1);

  // Form State
  const [tradeId, setTradeId] = useState<string>(existingTrade?.id || '');
  const [accountId, setAccountId] = useState<string>(existingTrade?.accountId || accounts.find(a => a.id === settings.defaultAccountId)?.id || accounts[0]?.id || '');
  const [setupId, setSetupId] = useState<string>(existingTrade?.setupId ?? setups[0]?.id ?? '');
  const [symbol, setSymbol] = useState<string>(existingTrade?.symbol || 'EURUSD');
  const [direction, setDirection] = useState<'Long' | 'Short'>(existingTrade?.direction || 'Long');
  const [status, setStatus] = useState<Trade['status']>(existingTrade?.status || 'Draft');
  const [closing, setClosing] = useState<Trade | null>(null);
  const wasClosed = existingTrade?.status === 'Closed';
  const hasPartial = existingTrade?.status === 'Open' && filledExits(existingTrade).length > 0;
  const keepFills = (wasClosed && status === 'Closed') || (hasPartial && (status === 'Open' || status === 'Closed'));
  const [now] = useState(() => journalClock(settings.timezone));
  const [date, setDate] = useState(existingTrade?.date || now.date);
  const [time, setTime] = useState(existingTrade?.time ?? now.time);
  const [session, setSession] = useState(existingTrade?.session || tradeSession(date, time, settings.timezone));
  const [timeframe, setTimeframe] = useState<string>(existingTrade?.timeframe || '15m');
  const [marketCondition, setMarketCondition] = useState<string>(existingTrade?.marketCondition || 'Trending');
  const [tags, setTags] = useState<string[]>(existingTrade?.tags || []);

  // Planned & Risk Sizing State
  const [entryPrice, setEntryPrice] = useState<number>(existingTrade?.planned?.entry || 1.0850);
  const [stopLossPrice, setStopLossPrice] = useState<number>(existingTrade?.planned?.stopLoss || 1.0830);
  const [takeProfitPrice, setTakeProfitPrice] = useState<number>(existingTrade?.planned?.takeProfit || 1.0910);
  const [lotSizeStr, setLotSizeStr] = useState<string>(existingTrade?.planned?.lotSize?.toString() || '');
  const [pointValue, setPointValue] = useState(existingTrade?.planned.pointValue ?? 1);
  const [contractSize, setContractSize] = useState(existingTrade?.planned.contractSize ?? 1);
  const lotSize = lotSizeStr === '' ? undefined : Number(lotSizeStr);

  // Partial Exits
  const [exits, setExits] = useState<TradeExit[]>([]);

  // Checklist Snapshot State
  const [checklistItems, setChecklistItems] = useState<TradeChecklistSnapshotItem[]>([]);

  // Thesis & Single Screenshot
  const [thesis, setThesis] = useState<string>(existingTrade?.journal?.thesis || '');
  const [screenshot, setScreenshot] = useState<TradeScreenshot | null>(existingTrade?.screenshots[0] ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const [violations] = useState<string[]>(existingTrade?.violations || []);

  // Sync state when existingTrade changes
  useEffect(() => {
    if (existingTrade) {
      setTradeId(existingTrade.id);
      setAccountId(existingTrade.accountId);
      setSetupId(existingTrade.setupId);
      setSymbol(existingTrade.symbol);
      setDirection(existingTrade.direction);
      setStatus(existingTrade.status);
      setDate(existingTrade.date);
      setTime(existingTrade.time);
      setSession(existingTrade.session || tradeSession(existingTrade.date, existingTrade.time, settings.timezone));
      setTimeframe(existingTrade.timeframe || '15m');
      setMarketCondition(existingTrade.marketCondition || 'Trending');
      setTags(existingTrade.tags || []);
      setEntryPrice(existingTrade.planned?.entry || 1.0850);
      setStopLossPrice(existingTrade.planned?.stopLoss || 1.0830);
      setTakeProfitPrice(existingTrade.planned?.takeProfit || 1.0910);
      setLotSizeStr(existingTrade.planned?.lotSize?.toString() || '');
      setExits(existingTrade.status === 'Closed' || filledExits(existingTrade).length ? [] : existingTrade.exits);
      setPointValue(existingTrade.planned.pointValue ?? 1);
      setContractSize(existingTrade.planned.contractSize ?? 1);
      if (existingTrade.checklistSnapshot?.items) {
        setChecklistItems(existingTrade.checklistSnapshot.items);
      }
      setThesis(existingTrade.journal?.thesis || '');
      setScreenshot(existingTrade.screenshots[0] ?? null);
      setFile(null);
    }
  }, [existingTrade]);

  // Sync checklist from setup when setupId changes and not editing an existing snapshot
  useEffect(() => {
    if (existingTrade && existingTrade.checklistSnapshot && existingTrade.setupId === setupId) {
      setChecklistItems(existingTrade.checklistSnapshot.items || []);
    } else {
      const selectedSetup = setups.find(s => s.id === setupId);
      if (selectedSetup?.checklist) {
        setChecklistItems(selectedSetup.checklist.filter(item => item.active !== false).map(item => ({
          id: item.id,
          name: item.name,
          description: item.description,
          required: item.required,
          checked: false,
          order: item.order
        })));
      } else setChecklistItems([]);
    }
  }, [setupId, setups, existingTrade]);

  // Account balance lookup
  const selectedAccount = accounts.find(a => a.id === accountId);
  // Editing notes or a target must not resize a historical trade at today's balance.
  const original = existingTrade?.accountId === accountId ? existingTrade.planned : undefined;
  const riskPercent = original?.riskPercent ?? settings.defaultRiskPercent;
  const accountBalance = original?.riskAmount && original.riskPercent > 0
    ? original.riskAmount * 100 / original.riskPercent : selectedAccount?.currentBalance ?? 0;

  // Compute Position & Risk metrics live
  const riskCalc = calculateRiskAndPositionSize({
    entry: entryPrice,
    stopLoss: stopLossPrice,
    takeProfit: takeProfitPrice,
    riskPercent,
    accountBalance, pointValue, contractSize, lotSize,
    direction
  });

  // Compute Multi-Exit weighted metrics live
  const exitCalc = calculateMultiExitResults(exits, riskCalc.riskAmount, entryPrice, stopLossPrice, direction);

  // Calculate checklist adherence %
  const completedChecklistCount = checklistItems.filter(i => i.checked).length;
  const totalChecklistCount = checklistItems.length;
  const adherencePercent = adherence({ items: checklistItems });
  const missingRequired = checklistItems.filter(i => i.required && !i.checked);

  const handleSaveTrade = async () => {
    if (saving) return;
    if (!selectedAccount || !date || !symbol.trim()) {
      showNotification('error', 'Select an account, date and symbol.');
      return;
    }
    if (!keepFills && (!riskCalc.isValid || !exitCalc.isValid)) {
      showNotification('error', riskCalc.message ?? 'Check exit prices and percentages. Total cannot exceed 100%.');
      return;
    }
    const newTradeRecord: Trade = {
      id: tradeId,
      accountId,
      setupId,
      symbol: symbol.toUpperCase().trim(),
      direction,
      status: status === 'Closed' && !wasClosed ? 'Open' : status,
      isArchived: existingTrade?.isArchived,
      date,
      time,
      session,
      timeframe,
      marketCondition,
      tags,

      planned: keepFills && existingTrade ? existingTrade.planned : {
        entry: entryPrice,
        stopLoss: stopLossPrice,
        takeProfit: takeProfitPrice,
        riskPercent: lotSize === undefined ? riskPercent : riskCalc.riskAmount * 100 / accountBalance,
        pointValue, contractSize, leverage: original?.leverage,
        riskAmount: riskCalc.riskAmount,
        plannedRR: riskCalc.plannedRR,
        positionSize: riskCalc.positionSize,
        lotSize
      },

      actual: existingTrade?.actual || {
        entry: entryPrice,
        exit: 0,
        positionSize: riskCalc.positionSize,
        lotSize,
        fees: 0,
        commission: 0,
        swap: 0,
        slippage: 0,
        exitReason: ''
      },

      exits: keepFills && existingTrade ? existingTrade.exits : exits,

      result: existingTrade?.result || {
        status: 'Custom',
        netPL: 0,
        grossPL: 0,
        rMultiple: 0
      },

      checklistSnapshot: {
        total: totalChecklistCount,
        completed: completedChecklistCount,
        adherencePercent,
        items: checklistItems
      },

      psychology: existingTrade?.psychology || {
        preTradeEmotion: 'Calm',
        confidenceRating: 8,
        focusRating: 8,
        stressRating: 3,
        patienceRating: 8,
        energyRating: 8
      },

      qualityScores: existingTrade?.qualityScores || {
        setup: 0, execution: 0, riskManagement: 0, psychology: 0, discipline: 0, overall: 0
      },

      violations,
      screenshots: [...(screenshot ? [screenshot] : []), ...(existingTrade?.screenshots.slice(1) ?? [])],
      journal: {
        thesis,
        whatWentWell: existingTrade?.journal?.whatWentWell || '',
        whatWentWrong: existingTrade?.journal?.whatWentWrong || '',
        followedPlan: (missingRequired.length === 0 ? 'Yes' : 'Partially') as any,
        interferedDuringTrade: existingTrade?.journal?.interferedDuringTrade ?? false,
        movedStopLoss: existingTrade?.journal?.movedStopLoss ?? false,
        closedEarly: existingTrade?.journal?.closedEarly ?? false,
        hesitatedOnEntry: existingTrade?.journal?.hesitatedOnEntry ?? false,
        revengeOrOvertraded: existingTrade?.journal?.revengeOrOvertraded ?? false,
        lessonsLearned: existingTrade?.journal?.lessonsLearned || '',
        whatToDoDifferently: existingTrade?.journal?.whatToDoDifferently || ''
      },

      timeline: existingTrade?.timeline || [
        { id: '', timestamp: new Date().toISOString(), type: 'Created', description: `Trade logged as ${status === 'Closed' ? 'Open' : status}` }
      ],

      createdAt: existingTrade?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    if (existingTrade && existingTrade.status !== newTradeRecord.status) {
      newTradeRecord.timeline = [...existingTrade.timeline, {
        id: '', timestamp: newTradeRecord.updatedAt, type: 'Modified',
        description: `${existingTrade.status} → ${newTradeRecord.status}`
      }];
    }

    const validation = validateTrade(newTradeRecord, true);
    if (!validation.isValid) {
      showNotification('error', `Validation error: ${validation.errors.join(' ')}`);
      return;
    }

    setSaving(true);
    try {
      if (file) {
        const storageKey = await saveScreenshotBlob(file);
        const uploaded: TradeScreenshot = {
          id: '', tradeId, category: 'Before Entry', caption: file.name,
          storageKey, order: 1, createdAt: new Date().toISOString()
        };
        newTradeRecord.screenshots.unshift(uploaded);
        setScreenshot(uploaded);
        setFile(null);
      }
    } catch {
      showNotification('error', 'Screenshot upload failed. Check the image and try again.');
      setSaving(false);
      return;
    }
    // A target is never a fill. Closing from the wizard uses the same confirmation
    // as the dashboard. Reopening clears both actual totals and old execution rows.
    const next = keepFills ? newTradeRecord : { ...resetExecution(newTradeRecord), exits };
    if (existingTrade?.status === 'Open' && !hasPartial && next.status === 'Open') {
      // Preserve actual execution overrides and already-paid costs on an open trade.
      const { actual, planned } = existingTrade;
      next.actual = {
        ...next.actual, fees: actual.fees, commission: actual.commission,
        swap: actual.swap, slippage: actual.slippage,
        entry: actual.entry && actual.entry !== planned.entry ? actual.entry : next.actual.entry,
        lotSize: actual.lotSize !== planned.lotSize ? actual.lotSize : next.actual.lotSize,
        positionSize: actual.positionSize && actual.positionSize !== planned.positionSize
          ? actual.positionSize : next.actual.positionSize
      };
    }
    if (status === 'Closed' && !wasClosed) {
      setClosing(next);
      setSaving(false);
      return;
    }
    try {
      await saveTrade(next);
    } catch {
      return; // The journal reports the save error. Keep the uploaded path for retry.
    } finally {
      setSaving(false);
    }
    if (existingTrade) {
      onNavigate('trade-detail', tradeId);
    } else {
      onNavigate('trades');
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {closing && <CloseTradeModal trade={closing} isOpen onClose={() => setClosing(null)}
        onClosed={() => onNavigate('trades')} />}
      {(wasClosed || hasPartial) && !keepFills && (
        <p role="alert" className="text-xs text-amber-800">Saving this status clears all recorded exits, costs and results.</p>
      )}
      {/* Wizard Steps Header */}
      <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-xs flex items-center justify-between overflow-x-auto">
        {[
          { step: 1, name: '1. Trade Info' },
          { step: 2, name: '2. Setup Checklist' },
          { step: 3, name: '3. Risk & Sizing' },
          { step: 4, name: '4. Partial Exits' },
          { step: 5, name: '5. Review & Save' }
        ].map(s => (
          <button
            key={s.step}
            onClick={() => setActiveStep(s.step)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap transition-colors ${
              activeStep === s.step ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >
            <span>{s.name}</span>
          </button>
        ))}
      </div>

      {/* STEP 1: TRADE INFO */}
      {activeStep === 1 && (
        <div className="bg-white p-6 rounded-lg border border-slate-200 shadow-xs space-y-6">
          <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Trade Identification & Details</h3>
          
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Trading Account *</label>
              <select
                value={accountId}
                disabled={keepFills} onChange={e => setAccountId(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
              >
                {accounts.map(a => (
                  <option key={a.id} value={a.id}>{a.name} ({a.currency}{a.currentBalance.toLocaleString()})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Trading Setup *</label>
              <select
                value={setupId}
                onChange={e => setSetupId(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
              >
                {setups.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Symbol / Pair *</label>
              <input
                type="text"
                required
                value={symbol}
                disabled={keepFills} onChange={e => setSymbol(e.target.value)}
                placeholder="e.g. EURUSD, NQ1!, BTCUSD"
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono uppercase focus:ring-1 focus:ring-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Direction</label>
              <select
                value={direction}
                disabled={keepFills} onChange={e => setDirection(e.target.value as any)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
              >
                <option value="Long">Long (Buy)</option>
                <option value="Short">Short (Sell)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Trade Status</label>
              <select
                value={status}
                onChange={e => setStatus(e.target.value as Trade['status'])}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
              >
                <option value="Draft">Draft</option>
                <option value="Open">Open</option>
                <option value="Closed">Closed</option>
                <option value="Planned">Planned</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={date}
                onChange={e => {
                  setDate(e.target.value);
                  setSession(tradeSession(e.target.value, time, settings.timezone));
                }}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Time ({settings.timezone})</label>
              <input
                type="time"
                value={time}
                onChange={e => {
                  const newTime = e.target.value;
                  if (!newTime) return; // guard: ignore empty value from 12-hr AM/PM pickers
                  setTime(newTime);
                  setSession(tradeSession(date, newTime, settings.timezone));
                }}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Session</label>
              <select
                value={session}
                onChange={e => setSession(e.target.value as any)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
              >
                <option value="Asian Range">Asian Range</option>
                <option value="London Open">London Open</option>
                <option value="NY AM Session">NY AM Session</option>
                <option value="NY Lunch Time">NY Lunch Time</option>
                <option value="NY PM Session">NY PM Session</option>
                <option value="Off-Hours">Off-Hours</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Timeframe</label>
              <select
                value={timeframe}
                onChange={e => setTimeframe(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
              >
                <option value="1m">1m</option>
                <option value="5m">5m</option>
                <option value="15m">15m</option>
                <option value="1h">1h</option>
                <option value="4h">4h</option>
                <option value="1D">1D</option>
              </select>
            </div>
          </div>



          {/* Trade Thesis */}
          <div className="border-t border-slate-100 pt-4">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Trade Thesis ("Why did I take this trade?")</label>
            <textarea
              rows={3}
              value={thesis}
              onChange={e => setThesis(e.target.value)}
              placeholder="Detail market structure, confluence factors, key levels..."
              className="w-full px-3 py-2 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
            />
          </div>

          {/* Single Screenshot Upload */}
          <div className="border-t border-slate-100 pt-4">
            <label className="block text-xs font-semibold text-slate-700 mb-2">Trade Chart Screenshot</label>
            
            {file || screenshot ? (
              <div className="relative max-w-sm bg-slate-50 p-2 rounded border border-slate-200 text-xs space-y-1">
                {file ? (
                  <img src={preview || undefined} alt="Chart Screenshot" className="w-full h-40 object-cover rounded" />
                ) : screenshot && (
                  <LazyImage storageKey={screenshot.storageKey} alt="Chart Screenshot" className="w-full h-40 object-cover rounded" />
                )}
                <div className="text-[10px] font-bold text-slate-700 truncate">{file?.name ?? screenshot?.caption}</div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => { setFile(null); setScreenshot(null); }}
                  className="absolute top-3 right-3 bg-slate-900/80 hover:bg-rose-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs transition-colors"
                >
                  ×
                </button>
              </div>
            ) : (
              <label className="inline-flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded cursor-pointer transition-colors border border-slate-200">
                <svg className="w-4 h-4 text-slate-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                <span>Upload Chart Screenshot</span>
                <input type="file" accept="image/*" className="hidden" disabled={saving} onChange={e => setFile(e.target.files?.[0] ?? null)} />
              </label>
            )}
          </div>
        </div>
      )}

      {/* STEP 2: SETUP CHECKLIST SNAPSHOT */}
      {activeStep === 2 && (
        <div className="bg-white p-6 rounded-lg border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Setup Validation Checklist</h3>
              <p className="text-xs text-slate-500">Record rule adherence at trade time. Stored as an immutable historical snapshot.</p>
            </div>
            <div className="text-right">
              <div className="text-sm font-bold font-mono text-slate-900">{completedChecklistCount}/{totalChecklistCount} Checked</div>
              <div className={`text-xs font-mono font-semibold ${(adherencePercent ?? 0) >= 80 ? 'text-emerald-600' : (adherencePercent ?? 0) >= 60 ? 'text-amber-600' : 'text-rose-600'}`}>
                {formatAdherence(adherencePercent)} Adherence
              </div>
            </div>
          </div>

          {missingRequired.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded text-amber-800 text-xs flex items-center gap-2">
              <svg className="w-4 h-4 shrink-0 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <span>Caution: {missingRequired.length} mandatory required checklist rules are unchecked.</span>
            </div>
          )}

          <div className="space-y-2">
            {checklistItems.map((item, idx) => (
              <label
                key={item.id || idx}
                className={`flex items-start gap-3 p-3 rounded border cursor-pointer transition-all ${
                  item.checked ? 'bg-emerald-50/40 border-emerald-200' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={e => {
                    const updated = [...checklistItems];
                    updated[idx] = { ...item, checked: e.target.checked };
                    setChecklistItems(updated);
                  }}
                  className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <span>{item.name}</span>
                    {item.required && (
                      <span className="px-1.5 py-0.2 rounded text-[10px] uppercase tracking-wider bg-rose-100 text-rose-700 font-bold">
                        Required
                      </span>
                    )}
                  </div>
                  {item.description && <p className="text-[11px] text-slate-500 mt-0.5">{item.description}</p>}
                </div>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* STEP 3: RISK & POSITION SIZING CALCULATOR */}
      {activeStep === 3 && (
        <div className="bg-white p-6 rounded-lg border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Trade Plan & Position Sizing</h3>
          
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Planned Entry *</label>
              <input
                type="number"
                step="any"
                inputMode="decimal"
                required
                value={entryPrice}
                disabled={keepFills} onChange={e => setEntryPrice(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono focus:ring-1 focus:ring-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Planned Stop Loss *</label>
              <input
                type="number"
                step="any"
                inputMode="decimal"
                required
                value={stopLossPrice}
                disabled={keepFills} onChange={e => setStopLossPrice(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono focus:ring-1 focus:ring-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Take Profit *</label>
              <input
                type="number"
                step="any"
                inputMode="decimal"
                required
                value={takeProfitPrice}
                disabled={keepFills} onChange={e => setTakeProfitPrice(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono focus:ring-1 focus:ring-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Lot Size</label>
              <input
                type="number"
                step="any"
                inputMode="decimal"
                value={lotSizeStr}
                disabled={keepFills} onChange={e => setLotSizeStr(e.target.value)}
                placeholder={`Auto: ${Number(riskCalc.positionSize.toPrecision(7))}`}
                className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono focus:ring-1 focus:ring-slate-900 focus:outline-none"
              />
            </div>
            <label className="text-xs font-semibold text-slate-700">Units per lot
              <input type="number" step="any" value={contractSize} disabled={keepFills} onChange={e => setContractSize(Number(e.target.value))}
                className="mt-1 w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono" />
            </label>
            <label className="text-xs font-semibold text-slate-700">Point value (per unit, 1.0 move)
              <input type="number" step="any" value={pointValue} disabled={keepFills} onChange={e => setPointValue(Number(e.target.value))}
                className="mt-1 w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono" />
            </label>
          </div>

          {!riskCalc.isValid && !keepFills && <p role="alert" className="text-xs text-rose-700">{riskCalc.message}</p>}
          {keepFills && <p className="text-xs text-slate-500">Sizing is locked after execution. Returning to Draft clears all fills and costs.</p>}
          {/* Computed Risk Output Box */}
          <div className="bg-slate-900 text-white p-4 rounded-lg space-y-3 font-mono">
            <div className="text-xs text-slate-400 font-sans uppercase font-bold tracking-wider">Calculated Position Sizing & Risk Parameters</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
              <div>
                <div className="text-slate-400 text-[10px]">Stop Distance</div>
                <div className="text-sm font-bold">{riskCalc.stopDistance}</div>
              </div>
              <div>
                <div className="text-slate-400 text-[10px]">Planned R:R</div>
                <div className="text-sm font-bold text-emerald-400">1 : {riskCalc.plannedRR}</div>
              </div>
              <div>
                <div className="text-slate-400 text-[10px]">Risk Amount ($)</div>
                <div className="text-sm font-bold text-rose-400">${riskCalc.riskAmount}</div>
              </div>
              <div>
                <div className="text-slate-400 text-[10px]">Planned Profit ($)</div>
                <div className="text-sm font-bold text-emerald-400">${riskCalc.potentialProfit}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 4: MULTI-EXIT TARGETS */}
      {activeStep === 4 && keepFills && existingTrade && (
        <div className="bg-white p-6 rounded-lg border border-slate-200 text-xs">
          Recorded exit: {existingTrade.actual.exit} · Net P&amp;L: {existingTrade.result.netPL}
        </div>
      )}
      {activeStep === 4 && !keepFills && (
        <div className="bg-white p-6 rounded-lg border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Multiple Take-Profits & Partial Exits</h3>
              <p className="text-xs text-slate-500">Plan targets as percentages of the original position. Record actual fills when closing.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                const newExit: TradeExit = {
                  id: '',
                  levelName: `TP${exits.length + 1}`,
                  exitPrice: takeProfitPrice,
                  sizePercent: 50,
                  realizedPL: 0,
                  realizedR: 0,
                  exitReason: 'Partial Profit',
                  timestamp: new Date().toISOString()
                };
                const last = exits[exits.length - 1];
                if (last && !exitCalc.remainingSizePercent) {
                  const half = last.sizePercent / 2;
                  setExits([...exits.slice(0, -1), { ...last, sizePercent: half }, { ...newExit, sizePercent: half }]);
                } else setExits([...exits, { ...newExit, sizePercent: exitCalc.remainingSizePercent }]);
              }}
              className="px-3 py-1 bg-slate-900 text-white rounded text-xs font-medium hover:bg-slate-800"
            >
              + Add Exit Level
            </button>
          </div>

          <div className="space-y-3">
            {exits.map((ex, idx) => (
              <div key={ex.id || idx} className="grid grid-cols-6 gap-2 items-center p-3 bg-slate-50 rounded border border-slate-200 text-xs">
                <div className="col-span-2">
                  <label className="text-[10px] text-slate-500 block font-medium">Level Name</label>
                  <input
                    type="text"
                    value={ex.levelName}
                    onChange={e => {
                      const updated = [...exits];
                      updated[idx] = { ...ex, levelName: e.target.value };
                      setExits(updated);
                    }}
                    className="w-full px-2 py-1 border rounded text-xs font-mono"
                  />
                </div>
                <div className="col-span-2">
                  <label className="text-[10px] text-slate-500 block font-medium">Exit Price</label>
                  <input
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={ex.exitPrice}
                    onChange={e => {
                      const updated = [...exits];
                      updated[idx] = { ...ex, exitPrice: Number(e.target.value) };
                      setExits(updated);
                    }}
                    className="w-full px-2 py-1 border rounded text-xs font-mono"
                  />
                </div>
                <label className="text-[10px] text-slate-500 font-medium">Size %
                  <input type="number" step="any" min="0" max="100" value={ex.sizePercent}
                    onChange={e => setExits(exits.map((item, i) => i === idx ? { ...item, sizePercent: Number(e.target.value) } : item))}
                    className="w-full px-2 py-1 border rounded text-xs font-mono" />
                </label>
                <div className="col-span-1 text-right">
                  <button
                    type="button"
                    onClick={() => setExits(exits.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-rose-600 p-1"
                  >
                    ×
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="p-3 bg-slate-100 rounded border border-slate-200 flex items-center justify-between text-xs font-mono">
            {!exitCalc.isValid && <span role="alert">Check prices and sizes. Total cannot exceed 100%.</span>}
            <div>Weighted Exit Price: <strong className="text-slate-900">{exitCalc.weightedExitPrice}</strong></div>
            <div>Total R: <strong className="text-slate-900">{exitCalc.totalRealizedR}R</strong></div>
          </div>
        </div>
      )}

      {/* STEP 5: REVIEW & SAVE */}
      {activeStep === 5 && (
        <div className="bg-white p-6 rounded-lg border border-slate-200 shadow-xs space-y-6">
          <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
            {existingTrade ? 'Review & Update Trade Details' : 'Final Review & Confirmation'}
          </h3>
          
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-xs bg-slate-50 p-4 rounded border border-slate-200">
            <div>
              <div className="text-slate-400">Symbol / Direction</div>
              <div className="font-bold text-slate-900 font-mono">{symbol} ({direction})</div>
            </div>
            <div>
              <div className="text-slate-400">Adherence</div>
              <div className="font-bold text-slate-900 font-mono">{formatAdherence(adherencePercent)} ({completedChecklistCount}/{totalChecklistCount})</div>
            </div>
            <div>
              <div className="text-slate-400">Planned R:R</div>
              <div className="font-bold text-emerald-600 font-mono">1 : {riskCalc.plannedRR}</div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => existingTrade ? onNavigate('trade-detail', existingTrade.id) : onNavigate('trades')}
              className="px-4 py-2 border border-slate-300 text-slate-700 rounded text-xs font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveTrade}
              className="px-5 py-2 bg-slate-900 text-white rounded text-xs font-medium hover:bg-slate-800 shadow-xs"
            >
              {status === 'Closed' && !wasClosed ? 'Review exit →' : existingTrade ? 'Update Trade →' : `Save as ${status} →`}
            </button>
          </div>
        </div>
      )}

      {/* Navigation Footer */}
      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          disabled={activeStep === 1}
          onClick={() => setActiveStep(prev => Math.max(1, prev - 1))}
          className="px-4 py-2 border border-slate-300 text-slate-700 rounded text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
        >
          Previous Step
        </button>
        <button
          type="button"
          disabled={activeStep === 5}
          onClick={() => setActiveStep(prev => Math.min(5, prev + 1))}
          className="px-4 py-2 bg-slate-900 text-white rounded text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
        >
          Next Step
        </button>
      </div>
    </div>
  );
};

export default NewTrade;
