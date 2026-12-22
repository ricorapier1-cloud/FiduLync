'use client';

import { useEffect, useState } from 'react';

type ScoreRow = {
  id: string;
  score_date: string;
  symbol: string;
  directional_bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'INSUFFICIENT_EVIDENCE';
  bias_score: number | null;
  macro_bias_score: number | null;
  conviction_score: number | null;
  macro_regime: string;
  confidence: 'HIGH' | 'MODERATE' | 'LOW' | 'INSUFFICIENT_EVIDENCE';
  evidence_status: 'VERIFIED' | 'PARTIAL' | 'INSUFFICIENT_EVIDENCE';
  outcome_status: 'PENDING_OUTCOME' | 'VALIDATED' | 'INVALIDATED' | 'INCONCLUSIVE' | 'INELIGIBLE';
  source_as_of_utc: string;
  coverage_pct?: number | null;
  snapshot_at_utc?: string;
};

type Payload = { rows?: ScoreRow[]; error?: string };

function score(value: number | null) {
  return value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
}

export default function DailyScoreLedgerPanel({ symbol }: { symbol: string }) {
  const [rows, setRows] = useState<ScoreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/macro/score-ledger?symbol=${encodeURIComponent(symbol)}&days=90&limit=90&kind=DAILY&record_type=REAL`, {
      cache: 'no-store',
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json() as Payload;
      if (!response.ok) throw new Error(payload.error ?? 'Daily score history is unavailable.');
      setRows(Array.isArray(payload.rows) ? payload.rows : []);
    }).catch((reason: unknown) => {
      if (reason instanceof Error && reason.name === 'AbortError') return;
      setError(reason instanceof Error ? reason.message : 'Daily score history is unavailable.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [symbol]);

  return (
    <section id="daily-score-history" className="macro-section" aria-labelledby="daily-score-history-title">
      <div className="macro-section-heading">
        <div>
          <span className="eyebrow">10 / RESEARCH VALIDATION</span>
          <h2 id="daily-score-history-title">Daily Score &amp; Evidence Ledger</h2>
        </div>
        <span className="macro-section-note mono">{symbol} / UTC DAILY SNAPSHOTS</span>
      </div>
      <div className="macro-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4">
          <div>
            <p className="text-sm font-semibold text-white">Immutable daily macro predictions</p>
            <p className="mt-1 text-xs text-slate-400">Versioned scores, evidence provenance and independent outcome status.</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a className="text-xs text-cyan-300 underline underline-offset-4" href={`/api/macro/score-ledger?symbol=${encodeURIComponent(symbol)}&format=csv&limit=5000`}>Export CSV</a>
            <a className="text-xs text-cyan-300 underline underline-offset-4" href={`/api/macro/score-ledger?symbol=${encodeURIComponent(symbol)}&format=json&limit=5000`}>Export JSON</a>
            <span className="rounded-full border border-white/10 px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-300">MODEL V1</span>
          </div>
        </div>
        {loading ? <p className="p-4 text-sm text-slate-400">Loading recorded daily scores…</p>
          : error ? <p role="status" className="p-4 text-sm text-amber-300">{error}</p>
            : rows.length === 0 ? <p className="p-4 text-sm text-slate-400">No daily score snapshots have been recorded yet. The ledger begins after the scheduled UTC macro synchronization and database migration are active.</p>
              : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-xs">
                    <thead className="bg-white/[0.03] text-[10px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-3">UTC date</th>
                        <th className="px-3 py-3">Bias</th>
                        <th className="px-3 py-3">Dossier</th>
                        <th className="px-3 py-3">Macro</th>
                        <th className="px-3 py-3">Conviction</th>
                        <th className="px-3 py-3">Coverage</th>
                        <th className="px-3 py-3">Evidence</th>
                        <th className="px-3 py-3">Outcome</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id} className="border-t border-white/[0.06] text-slate-300">
                          <td className="whitespace-nowrap px-4 py-3 font-mono">{row.score_date}</td>
                          <td className="px-3 py-3 font-semibold">{row.directional_bias.replaceAll('_', ' ')}</td>
                          <td className="px-3 py-3 font-mono">{score(row.bias_score)}</td>
                          <td className="px-3 py-3 font-mono">{score(row.macro_bias_score)}</td>
                          <td className="px-3 py-3 font-mono">{row.conviction_score === null ? '—' : row.conviction_score.toFixed(1)}</td>
                          <td className="px-3 py-3 font-mono">{row.coverage_pct === null || row.coverage_pct === undefined ? '—' : `${row.coverage_pct.toFixed(0)}%`}</td>
                          <td className="px-3 py-3">{row.evidence_status.replaceAll('_', ' ')}</td>
                          <td className="whitespace-nowrap px-3 py-3">{row.outcome_status.replaceAll('_', ' ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        <p className="border-t border-white/10 px-4 py-3 text-[11px] leading-relaxed text-slate-500">
          A macro score is not a win probability. Outcomes remain pending until synchronized, timestamped market prices are available; no prediction is marked correct from broker trades or inferred prices.
        </p>
      </div>
    </section>
  );
}
