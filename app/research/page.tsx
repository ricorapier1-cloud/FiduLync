import type { Metadata } from 'next';
import Link from 'next/link';
import { getMacroSnapshot } from '@/lib/macroEngine';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Macro Research Lab',
  description: 'Research workspaces for verified macro drivers, cross-asset evidence, hypotheses and strategy validation.',
};

function stamp(value?: string) {
  if (!value) return 'Unavailable';
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().replace('T', ' ').replace('.000Z', ' UTC') : 'Invalid timestamp';
}

export default async function MacroResearchPage() {
  const snapshot = await getMacroSnapshot();
  const verifiedCurrencies = snapshot.currencies.filter((item) =>
    item.policyRateSource === 'provider' && item.inflationSource === 'provider');
  const verifiedAssets = [
    snapshot.usIndicators?.tenYearTreasuryYieldPct, snapshot.usIndicators?.tenYearRealYieldPct,
    snapshot.usIndicators?.tenYearBreakevenInflationPct, snapshot.usIndicators?.usdBroadIndex,
    snapshot.usIndicators?.vixIndex, snapshot.usIndicators?.sp500Index,
    snapshot.usIndicators?.wtiOilUsd, snapshot.usIndicators?.brentOilUsd,
    snapshot.usIndicators?.usHighYieldSpreadPct,
  ].filter((value) => typeof value === 'number' && Number.isFinite(value)).length;
  const workspaces = [
    { href: '/analytics', title: 'Cross-Asset & Rates Matrix', description: 'Nominal and real yields, breakevens, USD, volatility, equity, energy and credit observations with source timestamps.', status: verifiedAssets + ' verified observations in current snapshot' },
    { href: '/research/notebook', title: 'Research Hypothesis Notebook', description: 'Record falsifiable macro theses, affected currencies, evidence requirements, null hypotheses and invalidation criteria.', status: 'Local browser storage · not synced' },
    { href: '/research/validation', title: 'Strategy Validation Workbench', description: 'Evaluate actual closed-trade outcomes, confidence intervals, moving-block bootstrap and chronological walk-forward folds.', status: 'Local-only calculations · imported records' },
  ];
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-32 text-slate-100 sm:px-6">
      <header className="border-b border-white/10 pb-6">
        <p className="font-mono text-[10px] tracking-[0.2em] text-emerald-300">MACROLYNC / RESEARCH WORKSPACES</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Research &amp; validation lab</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">A structured workspace for understanding macro drivers, preserving falsifiable hypotheses and validating strategy outcomes. MacroLync provides macro research; the MT5 EAs retain ownership of technical analysis and execution.</p>
        <div className="mt-4 flex flex-wrap gap-3 font-mono text-[10px] text-slate-400">
          <span className="rounded-md border border-white/10 px-3 py-2">SNAPSHOT: {snapshot.source.toUpperCase()}</span>
          <span className="rounded-md border border-white/10 px-3 py-2">AS OF: {stamp(snapshot.asOf)}</span>
          <span className="rounded-md border border-white/10 px-3 py-2">VERIFIED G8 PROFILES: {verifiedCurrencies.length}/8</span>
          <span className="rounded-md border border-white/10 px-3 py-2">COT MARKETS: {snapshot.cot.length}</span>
        </div>
      </header>
      <section className="mt-6 grid gap-4 lg:grid-cols-3">
        {workspaces.map((workspace) => (
          <Link key={workspace.href} href={workspace.href} className="group rounded-xl border border-white/10 bg-[#0b141c] p-5 transition hover:border-emerald-300/40">
            <p className="font-mono text-[10px] tracking-widest text-emerald-300">RESEARCH WORKSPACE</p>
            <h2 className="mt-3 text-lg font-semibold group-hover:text-emerald-200">{workspace.title}</h2>
            <p className="mt-3 text-sm leading-6 text-slate-400">{workspace.description}</p>
            <p className="mt-5 border-t border-white/10 pt-3 font-mono text-[10px] text-slate-500">{workspace.status}</p>
          </Link>
        ))}
      </section>
      <section className="mt-6 rounded-xl border border-white/10 bg-[#0b141c] p-5">
        <h2 className="font-semibold">Evidence discipline</h2>
        <p className="mt-2 text-sm leading-6 text-slate-400">Unavailable, stale or unverified inputs remain unavailable. Macro releases are latest-published observations, COT is weekly, and cross-asset series follow their source cadence. No synthetic confidence, fabricated prices or unverified performance statistics are displayed.</p>
      </section>
    </div>
  );
}
