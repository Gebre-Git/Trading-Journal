import React, { useState } from 'react';
import { Trade, TradeOutcome } from '../../types';
import { useJournal } from '../../context/JournalContext';
import { Modal } from './Modal';
import { positionLots, recordFill, remainingPercent } from '../../utils/calculations';

interface CloseTradeModalProps {
  trade: Trade;
  isOpen: boolean;
  onClose: () => void;
  onClosed?: () => void;
}

export const CloseTradeModal: React.FC<CloseTradeModalProps> = ({ trade, isOpen, onClose, onClosed }) => {
  const { saveTrade, showNotification } = useJournal();

  const [outcome, setOutcome] = useState<TradeOutcome>('Win');
  const [actualExit, setActualExit] = useState<number>(trade.planned?.takeProfit || trade.planned?.entry || 0);
  const remaining = remainingPercent(trade);
  const [percent, setPercent] = useState(remaining);
  const [costs, setCosts] = useState({ commission: 0, fees: 0, swap: 0, slippage: 0 });
  const entry = trade.actual.entry || trade.planned.entry;
  const lotSize = positionLots(trade);
  const riskAmount = trade.planned.riskAmount;
  const [whatWentWell, setWhatWentWell] = useState<string>(trade.journal?.whatWentWell || '');
  const [whatWentWrong, setWhatWentWrong] = useState<string>(trade.journal?.whatWentWrong || '');
  const [lessonsLearned] = useState<string>(trade.journal?.lessonsLearned || '');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleOutcomeChange = (o: TradeOutcome) => {
    setOutcome(o);
    setPercent(o === 'Partial Win' || o === 'Partial Loss' ? remaining / 2 : remaining);
    if ((o === 'Win' || o === 'Partial Win') && trade.planned?.takeProfit) {
      setActualExit(trade.planned.takeProfit);
    } else if ((o === 'Loss' || o === 'Partial Loss') && trade.planned?.stopLoss) {
      setActualExit(trade.planned.stopLoss);
    } else if (o === 'Breakeven' && trade.planned?.entry) {
      setActualExit(entry);
    }
  };

  const settle = () => recordFill(trade, {
    ...costs, price: actualExit, percent, reason: outcome
  }, new Date().toISOString());
  let preview: Trade | undefined;
  let problem = '';
  try {
    preview = settle();
  } catch (error) {
    problem = error instanceof Error ? error.message : 'Invalid exit';
  }
  const netPLPreview = preview?.result.netPL ?? 0;
  const rrPreview = preview?.result.rMultiple ?? 0;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const settled = settle();
      await saveTrade({
        ...settled, journal: { ...trade.journal, whatWentWell, whatWentWrong, lessonsLearned }
      });
      showNotification('success', settled.status === 'Open'
        ? `Partial exit saved. ${remainingPercent(settled)}% remains open.`
        : `Trade closed as ${settled.result.status}`);
      onClose();
      onClosed?.();
    } catch (err: any) {
      showNotification('error', `Close trade failed: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const outcomeConfig: Record<TradeOutcome, { label: string; color: string; ring: string }> = {
    'Win':          { label: '🟢 Win',          color: 'bg-emerald-50 border-emerald-500 text-emerald-800',  ring: 'ring-emerald-500' },
    'Partial Win':  { label: '🟡 Partial Win',  color: 'bg-amber-50 border-amber-500 text-amber-800',       ring: 'ring-amber-500' },
    'Breakeven':    { label: '⚪ Breakeven',     color: 'bg-slate-100 border-slate-400 text-slate-700',      ring: 'ring-slate-400' },
    'Partial Loss': { label: '🟠 Partial Loss', color: 'bg-orange-50 border-orange-500 text-orange-800',    ring: 'ring-orange-500' },
    'Loss':         { label: '🔴 Loss',          color: 'bg-rose-50 border-rose-500 text-rose-800',         ring: 'ring-rose-500' },
    'Custom':       { label: 'Custom',           color: 'bg-slate-50 border-slate-300 text-slate-600',      ring: 'ring-slate-400' }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Close Trade — ${trade.symbol} (${trade.direction})`}>
      <form onSubmit={handleSave} className="space-y-5">

        {/* Trade Summary */}
        <div className="grid grid-cols-4 gap-3 bg-slate-50 p-3 rounded border border-slate-200 text-xs font-mono">
          <div>
            <div className="text-slate-400 text-[10px] uppercase">Entry</div>
            <div className="font-bold text-slate-900">{entry}</div>
          </div>
          <div>
            <div className="text-slate-400 text-[10px] uppercase">SL</div>
            <div className="font-bold text-rose-700">{trade.planned?.stopLoss || '—'}</div>
          </div>
          <div>
            <div className="text-slate-400 text-[10px] uppercase">Lot Size</div>
            <div className="font-bold text-slate-900">{Number(lotSize.toPrecision(7))}</div>
          </div>
          <div>
            <div className="text-slate-400 text-[10px] uppercase">Risk $</div>
            <div className="font-bold text-slate-900">{riskAmount ? `$${riskAmount}` : '—'}</div>
          </div>
        </div>

        {/* Outcome Selector */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-2">Exit preset</label>
          <div className="grid grid-cols-3 gap-2">
            {(['Win', 'Partial Win', 'Breakeven', 'Partial Loss', 'Loss'] as TradeOutcome[]).map(o => {
              const cfg = outcomeConfig[o];
              const isSelected = outcome === o;
              return (
                <button
                  key={o}
                  type="button"
                  onClick={() => handleOutcomeChange(o)}
                  className={`px-2 py-2 rounded border text-[11px] font-bold transition-all ${
                    isSelected
                      ? `${cfg.color} ring-2 ${cfg.ring} shadow-sm`
                      : 'bg-white border-slate-200 text-slate-600 hover:border-slate-400'
                  }`}
                >
                  {cfg.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Actual Numbers */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Actual Exit Price</label>
            <input
              type="number"
              step="any"
              required
              value={actualExit}
              onChange={e => setActualExit(parseFloat(e.target.value) || 0)}
              className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono focus:ring-1 focus:ring-slate-900 focus:outline-none"
            />
          </div>
          <label className="text-xs font-semibold text-slate-700">Close % ({remaining}% left)
            <input type="number" step="any" min="0" max={remaining} required value={percent}
              onChange={e => setPercent(Number(e.target.value))}
              className="mt-1 w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono" />
          </label>
          {(['commission', 'fees', 'swap', 'slippage'] as const).map(key => (
            <label key={key} className="text-xs font-semibold capitalize text-slate-700">
              {key}{key === 'swap' && ' (+ credit / − debit)'}
              <input type="number" step="any" min={key === 'swap' ? undefined : 0}
                defaultValue={costs[key]} onChange={e => setCosts({ ...costs, [key]: Number(e.target.value) })}
                className="mt-1 w-full px-3 py-1.5 border border-slate-300 rounded text-xs font-mono" />
            </label>
          ))}
        </div>
        <p className="text-xs text-slate-500">Enter cash costs for this fill only. Leave slippage at zero if included in the fill price.</p>
        {problem && <p role="alert" className="text-xs text-rose-700">{problem}</p>}

        {/* Live P&L + RR Preview */}
        <div className={`flex items-center justify-between p-3 rounded border text-xs font-mono ${
          netPLPreview > 0 ? 'bg-emerald-50 border-emerald-200' :
          netPLPreview < 0 ? 'bg-rose-50 border-rose-200' : 'bg-slate-50 border-slate-200'
        }`}>
          <div>
            <div className="text-slate-500 text-[10px] uppercase tracking-wider mb-0.5">Total realized net P&L</div>
            <div className={`text-base font-bold ${netPLPreview > 0 ? 'text-emerald-700' : netPLPreview < 0 ? 'text-rose-700' : 'text-slate-600'}`}>
              {netPLPreview >= 0 ? '+' : ''}${Number(netPLPreview.toFixed(2))}
            </div>
          </div>
          <div className="text-right">
            <div className="text-slate-500 text-[10px] uppercase tracking-wider mb-0.5">R-Multiple</div>
            <div className={`text-base font-bold ${rrPreview > 0 ? 'text-emerald-700' : rrPreview < 0 ? 'text-rose-700' : 'text-slate-600'}`}>
              {rrPreview >= 0 ? '+' : ''}{Number(rrPreview.toFixed(2))}R
            </div>
          </div>
        </div>

        {/* Quick Journal */}
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">What went well?</label>
            <textarea
              rows={2}
              value={whatWentWell}
              onChange={e => setWhatWentWell(e.target.value)}
              placeholder="Execution notes, process observation..."
              className="w-full px-3 py-2 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">What went wrong / Lessons</label>
            <textarea
              rows={2}
              value={whatWentWrong}
              onChange={e => setWhatWentWrong(e.target.value)}
              placeholder="Mistakes, improvements..."
              className="w-full px-3 py-2 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-slate-900 focus:outline-none"
            />
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 border border-slate-300 rounded text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting || !preview}
            className={`px-5 py-1.5 rounded text-xs font-bold text-white transition-colors disabled:opacity-50 ${
              outcome === 'Win' || outcome === 'Partial Win' ? 'bg-emerald-700 hover:bg-emerald-800' :
              outcome === 'Loss' || outcome === 'Partial Loss' ? 'bg-rose-700 hover:bg-rose-800' :
              'bg-slate-700 hover:bg-slate-800'
            }`}
          >
            {isSubmitting ? 'Saving...' : preview?.status === 'Open' ? 'Save partial exit' : `Close as ${preview?.result.status ?? '—'}`}
          </button>
        </div>
      </form>
    </Modal>
  );
};
