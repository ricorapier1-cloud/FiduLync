import type { Metadata } from 'next';
import Link from 'next/link';
import { getMacroSnapshot } from '@/lib/macroEngine';
import { isFreshEnergyObservation } from '@/lib/macro/energyMarkets';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Macro Research Lab | MacroLync',
  description: 'Verified macro evidence, cross-asset research, falsifiable hypotheses and strategy validation.',
};

const G8 = ['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD'] as const;

function utc(value?: string) {
  if (!value) return 'UNAVAILABLE';
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString().replace('T', ' ').replace('.000Z', ' UTC') : 'INVALID TIMESTAMP';
}

export default async function MacroResearchPage() {
  const snapshot = await getMacroSnapshot();
  const currencies = new Map(snapshot.currencies.map((item) => [item.code, item]));
  const freshWti = isFreshEnergyObservation(snapshot.energyMarkets?.wti)
    ? snapshot.energyMarkets.wti.valueUsdPerBarrel : null;
  const freshBrent = isFreshEnergyObservation(snapshot.energyMarkets?.brent)
    ? snapshot.energyMarkets.brent.valueUsdPerBarrel : null;
  const policyInflationCount = G8.filter((code) => {
    const item = currencies.get(code);
    return item?.policyRateSource === 'provider' && item?.inflationSource === 'provider'
      && Boolean(item.policyRateObservationDate) && Boolean(item.inflationObservationDate);
  }).length;
  const yieldProfileCount = G8.filter((code) => {
    const item = currencies.get(code);
    return item?.twoYearYieldSource === 'provider' && item?.tenYearYieldSource === 'provider'
      && Number.isFinite(item.twoYearYield) && Number.isFinite(item.tenYearYield);
  }).length;
  const cotMarkets = snapshot.cot.length;
  const crossAssetCount = [
    snapshot.usTreasury?.nominal2YPct, snapshot.usTreasury?.nominal10YPct,
    snapshot.usTreasury?.real10YPct, snapshot.usTreasury?.breakevenTenYearPct,
    snapshot.vix?.value, freshWti, freshBrent, snapshot.crossAsset?.broadTradeWeightedUsd,
    snapshot.crossAsset?.highYieldSpreadBps,
  ].filter((value) => typeof value === 'number' && Number.isFinite(value)).length;
  const calendarState = snapshot.calendarSource === 'provider' ? 'PROVIDER SNAPSHOT' : 'UNVERIFIED / UNAVAILABLE';

  const cards = [
    { href: '/#regimes', title: 'Cross-Asset & Rates Matrix', description: 'US nominal and real yields, breakevens, broad USD, volatility, energy and credit context with observation provenance.', status: crossAssetCount + ' verified observations in current snapshot' },
    { href: '/research/notebook', title: 'Research Hypothesis Notebook', description: 'Record falsifiable macro theses, null hypotheses, evidence requirements, parameters and explicit invalidation criteria.', status: 'Private browser storage · draft records only' },
    { href: '/research/validation', title: 'Strategy Validation Workbench', description: 'Analyse actual imported closed-trade outcomes with net-R metrics, confidence intervals, moving-block bootstrap and chronological walk-forward folds.', status: 'Local-only · actual imported outcomes only' },
    { href: '/validation', title: 'MT5 Trade History', description: 'Inspect broker-linked closed deals and account history received from the authenticated MT5 connection.', status: 'Requires a live authenticated MT5 account link' },
    { href: '/workbench', title: 'Macro Regime Validation', description: 'Inspect point-in-time data requirements and the release gate for historical macro regime validation.', status: 'Historical performance withheld until verified' },
  ];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-32 text-slate-100 sm:px-6">
      <header className="border-b border-white/10 pb-6">
        <p className="font-mono text-[10px] tracking-[0.2em] text-emerald-300">MACROLYNC / RESEARCH WORKSPACES</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Macro research lab</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">A unified workspace for verified macro drivers, cross-asset evidence, falsifiable hypotheses and strategy validation. MacroLync governs fundamental research; MT5 EAs retain technical analysis, event execution rules and trade execution.</p>
        <div className="mt-4 flex flex-wrap gap-3 font-mono text-[10px] text-slate-400">
          <span className="rounded-md border border-white/10 px-3 py-2">SNAPSHOT: {snapshot.source.toUpperCase()}</span>
          <span className="rounded-md border border-white/10 px-3 py-2">AS OF: {utc(snapshot.asOf)}</span>
          <span className="rounded-md border border-white/10 px-3 py-2">G8 POLICY + INFLATION: {policyInflationCount}/8</span>
          <span className="rounded-md border border-white/10 px-3 py-2">G8 2Y + 10Y YIELDS: {yieldProfileCount}/8</span>
          <span className="rounded-md border border-white/10 px-3 py-2">COT MARKETS: {cotMarkets}</span>
          <span className="rounded-md border border-white/10 px-3 py-2">CALENDAR: {calendarState}</span>
        </div>
      </header>
      <section className="mt-6 grid gap-4 md:grid-cols-2">
        {cards.map((card) => (
          <Link key={card.href} href={card.href} className="group rounded-xl border border-white/10 bg-[#0b141c] p-5 transition hover:border-emerald-300/40">
            <p className="font-mono text-[10px] tracking-widest text-emerald-300">RESEARCH WORKSPACE</p>
            <h2 className="mt-3 text-lg font-semibold group-hover:text-emerald-200">{card.title}</h2>
            <p className="mt-3 text-sm leading-6 text-slate-400">{card.description}</p>
            <p className="mt-5 border-t border-white/10 pt-3 font-mono text-[10px] text-slate-500">{card.status}</p>
          </Link>
        ))}
      </section>
      <section className="mt-6 rounded-xl border border-white/10 bg-[#0b141c] p-5">
        <h2 className="font-semibold">Evidence discipline</h2>
        <p className="mt-2 text-sm leading-6 text-slate-400">Missing, stale, unlicensed or unverified inputs remain unavailable. Policy and inflation are not a substitute for sovereign yields or forward policy expectations. COT is weekly, not intraday. No synthetic values, fabricated prices, provisional confidence or unverified performance claims are used to fill gaps.</p>
      </section>
    </div>
  );
}
