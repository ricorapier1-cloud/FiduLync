'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  calculateTradeMetrics,
  monteCarloBlockBootstrap,
  evaluateWalkForward,
  type NetTrade,
  type WalkForwardFold,
} from '@/lib/validationEngine';

type Report = {
  metrics: NonNullable<ReturnType<typeof calculateTradeMetrics>>;
  simulation: NonNullable<ReturnType<typeof monteCarloBlockBootstrap>>;
  sample: number;
};

function number(value: number | null | undefined, digits = 2) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';
}
function validTrades(value: unknown): value is NetTrade[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 100000
    && value.every((item) => typeof item === 'object' && item !== null
      && typeof item.netR === 'number' && Number.isFinite(item.netR)
      && (item.closedAt === undefined || (typeof item.closedAt === 'string'
        && /(?:Z|[+-]\\d{2}:?\\d{2})$/i.test(item.closedAt)
        && Number.isFinite(Date.parse(item.closedAt)))));
}

export default function ValidationWorkbench() {
  const [raw, setRaw] = useState('');
  const [foldsRaw, setFoldsRaw] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [foldReport, setFoldReport] = useState<ReturnType<typeof evaluateWalkForward> | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('No trade dataset loaded. Import actual, closed-trade net-R outcomes.');

  async function loadFile(file?: File) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setError('File exceeds the 5 MB limit.'); return; }
    setError('');
    try { setRaw(await file.text()); setReport(null); setStatus('File loaded locally. Run the checks to inspect the sample.'); }
    catch { setError('The selected file could not be read.'); }
  }

  function run() {
    setError('');
    setReport(null);
    setFoldReport(null);
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!validTrades(parsed)) throw new Error('Provide a JSON array of actual closed trades. Each row needs a finite netR value and should include a timezone-aware closedAt timestamp.');
      const ordered = parsed.every((trade, index) => index === 0
        || (Boolean(parsed[index - 1].closedAt) && Boolean(trade.closedAt)
          && Date.parse(trade.closedAt!) >= Date.parse(parsed[index - 1].closedAt!)));
      if (!ordered) throw new Error('Trade rows must be in chronological order and have closedAt timestamps before running time-series diagnostics.');
      const metrics = calculateTradeMetrics(parsed);
      const simulation = monteCarloBlockBootstrap(parsed, { iterations: 5000, seed: 20261130 });
      if (!metrics || !simulation) throw new Error('The dataset is not sufficient for the requested calculations.');
      setReport({ metrics, simulation, sample: parsed.length });
      if (foldsRaw.trim()) {
        const folds: unknown = JSON.parse(foldsRaw);
        if (!Array.isArray(folds)) throw new Error('Walk-forward folds must be a JSON array.');
        setFoldReport(evaluateWalkForward(folds as WalkForwardFold[]));
      }
      setStatus('Calculations completed locally. Imported outcomes are user-supplied and have not been independently broker-verified.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Validation could not be completed.');
      setStatus('No report generated.');
    }
  }

  const metrics = report?.metrics;
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-32 text-slate-100 sm:px-6">
      <header className="border-b border-white/10 pb-5">
        <Link href="/research" className="font-mono text-[10px] text-emerald-300 hover:underline">← MACROLYNC RESEARCH</Link>
        <p className="mt-5 font-mono text-[10px] tracking-[0.2em] text-cyan-200">RESEARCH GOVERNANCE / STRATEGY VALIDATION</p>
        <h1 className="mt-2 text-3xl font-semibold">Strategy validation workbench</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">Evaluate actual, closed MT5 outcomes using net R-multiples, confidence intervals, chronological walk-forward folds and a moving-block bootstrap. This is a research diagnostic—not a live signal, optimiser or profitability guarantee.</p>
      </header>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-white/10 bg-[#0b121a] p-5">
          <h2 className="text-lg font-semibold">Import closed-trade outcomes</h2>
          <p className="mt-2 text-xs leading-5 text-slate-400">JSON array; each record requires netR (net result in risk multiples) and a timezone-aware closedAt timestamp. Include spread, commission, swap and slippage in netR before importing.</p>
          <input type="file" accept=".json,application/json" onChange={(event) => void loadFile(event.target.files?.[0])} className="mt-4 block w-full text-xs text-slate-400 file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-xs file:text-slate-200" />
          <textarea rows={12} value={raw} onChange={(event) => setRaw(event.target.value)} placeholder={'[\n  {"netR": 1.2, "closedAt": "2026-01-05T10:00:00Z"},\n  {"netR": -1.0, "closedAt": "2026-01-06T12:00:00Z"}\n]'} className="mt-4 w-full rounded-lg border border-white/10 bg-black/30 p-3 font-mono text-xs leading-5 text-white" />
          <button type="button" onClick={run} disabled={!raw.trim()} className="mt-3 h-11 w-full rounded-lg bg-emerald-300 px-4 text-sm font-semibold text-[#06110d] disabled:opacity-50">Run validation diagnostics</button>
          {error && <p role="alert" className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/5 p-3 text-xs text-rose-200">{error}</p>}
          <p className="mt-3 text-[10px] leading-5 text-slate-500">{status} Data is processed in this browser and is not uploaded or saved by this workbench.</p>
        </section>

        <section className="space-y-5">
          <div className="rounded-xl border border-white/10 bg-[#0b121a] p-5">
            <h2 className="text-lg font-semibold">Optional walk-forward folds</h2>
            <p className="mt-2 text-xs leading-5 text-slate-400">Provide three or more chronological folds. Each fold must contain timestamped in-sample and out-of-sample trades; the engine enforces its minimum OOS sample rules.</p>
            <textarea rows={10} value={foldsRaw} onChange={(event) => setFoldsRaw(event.target.value)} placeholder="Paste a JSON array of WalkForwardFold records…" className="mt-3 w-full rounded-lg border border-white/10 bg-black/30 p-3 font-mono text-xs leading-5 text-white" />
          </div>
          <div className="rounded-xl border border-amber-300/20 bg-amber-300/[0.04] p-4">
            <p className="font-mono text-[10px] tracking-widest text-amber-200">RESEARCH TARGETS — NOT ASSUMED RESULTS</p>
            <p className="mt-2 text-sm text-slate-200">Target win rate: 60–65% · planned reward/risk: 1:2 · controlled drawdown · high-quality setups only.</p>
            <p className="mt-2 text-xs leading-5 text-slate-400">A point estimate is not proof. Sample size, confidence intervals, untouched OOS data, execution costs, regime coverage and drawdown limits must all pass before any strategy is considered validated.</p>
          </div>
        </section>
      </div>

      {metrics && report && (
        <section className="mt-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">Observed sample report</h2><span className="rounded-md border border-amber-300/30 px-3 py-1.5 font-mono text-[10px] text-amber-200">NOT INDEPENDENTLY VERIFIED</span></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Closed trades', String(report.sample)],
              ['Win rate', number(metrics.winRate * 100) + '%'],
              ['95% Wilson interval', number(metrics.winRateWilson95.lower * 100) + '–' + number(metrics.winRateWilson95.upper * 100) + '%'],
              ['Net expectancy', number(metrics.expectancyR) + ' R / trade'],
              ['Realized reward/risk', number(metrics.realizedRewardRisk)],
              ['Profit factor', number(metrics.profitFactor)],
              ['Maximum drawdown', number(metrics.maxDrawdownR) + ' R'],
              ['Total net result', number(metrics.totalR) + ' R'],
            ].map(([label, value]) => <article key={label} className="rounded-xl border border-white/10 bg-[#0b121a] p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 font-mono text-xl">{value}</p></article>)}
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0b121a] p-5">
            <h3 className="font-semibold">Moving-block bootstrap</h3>
            <p className="mt-1 text-xs text-slate-400">5,000 resamples of contiguous blocks from the supplied observed trade sequence. This preserves some short-run clustering; it does not simulate new market history.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <p className="text-xs text-slate-400">Ending equity p05 / p50 / p95<br /><strong className="font-mono text-slate-100">{number(report.simulation.endingEquityR.p05)} / {number(report.simulation.endingEquityR.p50)} / {number(report.simulation.endingEquityR.p95)} R</strong></p>
              <p className="text-xs text-slate-400">Maximum drawdown p50 / p95 / p99<br /><strong className="font-mono text-slate-100">{number(report.simulation.maxDrawdownPct.p50)} / {number(report.simulation.maxDrawdownPct.p95)} / {number(report.simulation.maxDrawdownPct.p99)}%</strong></p>
              <p className="text-xs text-slate-400">Bootstrap horizon<br /><strong className="font-mono text-slate-100">{report.simulation.horizon} trades</strong></p>
              <p className="text-xs text-slate-400">Bootstrap ruin threshold frequency<br /><strong className="font-mono text-slate-100">{number(report.simulation.ruinProbability * 100)}%</strong></p>
            </div>
          </div>
          {foldReport && <div className="rounded-xl border border-white/10 bg-[#0b121a] p-5"><h3 className="font-semibold">Walk-forward result: {foldReport.eligible ? 'ELIGIBLE' : 'BLOCKED'}</h3><p className="mt-2 text-xs text-slate-400">Folds: {foldReport.foldCount} · Aggregate OOS trades: {foldReport.aggregateOos?.trades ?? 0} · OOS expectancy: {number(foldReport.aggregateOos?.expectancyR)} R</p>{foldReport.blockers.length > 0 && <ul className="mt-3 list-disc pl-5 text-xs text-amber-200">{foldReport.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>}</div>}
        </section>
      )}
    </div>
  );
}
