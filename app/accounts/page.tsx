'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';

type Deal = {
  account_key: string;
  deal_ticket: string;
  position_id: string | null;
  symbol: string;
  side: string;
  entry_type: string;
  volume: number;
  price: number;
  profit: number;
  commission: number | null;
  swap: number | null;
  fee: number | null;
  costs_verified: boolean;
  deal_time_server: string;
  magic: string | null;
  comment: string | null;
};

type Position = {
  ticket: string;
  positionId: string | null;
  symbol: string;
  side: string;
  volume: number;
  profit: number;
  swap: number | null;
  openedAtServer: string;
  magic: string | null;
  comment: string | null;
};

type Account = {
  account_key: string;
  account_login: string;
  broker: string | null;
  server: string;
  currency: string;
  leverage: number;
  account_mode: string;
  balance: number;
  equity: number;
  margin: number;
  free_margin: number;
  margin_level: number | null;
  positions: Position[];
  observed_at: string;
  received_at: string;
};

type Payload = {
  status: string;
  generatedAtUtc: string;
  accounts: Account[];
  deals: Deal[];
  totalDealCount: number | null;
  returnedDealCount: number;
  historyCoverage: 'COMPLETE' | 'TRUNCATED' | 'UNKNOWN';
  error?: string;
};

type Mt5Status = {
  authStatus: 'VERIFIED' | 'INVALID TOKEN' | 'UNVERIFIED';
  status: string;
  lastHeartbeatUtc: string | null;
  heartbeatAgeSeconds: number | null;
  connectedBroker: string | null;
  connectedBrokerServer: string | null;
  accountEquity: number | null;
  accountBalance: number | null;
  dailyTradeCount: number | null;
  dailyLossCount: number | null;
  dailyLossLimit: number;
  heartbeatFresh: boolean;
  governanceVerified: boolean;
  reason?: string | null;
};

type ClosedTrade = {
  positionId: string;
  symbol: string;
  side: string;
  volume: number;
  net: number | null;
  closedAtServer: string;
  magic: string | null;
};

const money = (value: number, currency: string) => {
  const normalized = currency.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(normalized)) {
    return new Intl.NumberFormat(undefined, {
      style: 'currency', currency: normalized, maximumFractionDigits: 2,
    }).format(value);
  }
  return normalized + ' ' + new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
};

const number = (value: number | null | undefined, digits = 2) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value);

const utcToWat = (value: string | null | undefined) => {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Africa/Lagos',
  }).format(new Date(value));
};

const netDeal = (deal: Deal): number | null => {
  if (!deal.costs_verified || deal.commission === null || deal.swap === null || deal.fee === null) return null;
  const net = Number(deal.profit) + deal.commission + deal.swap + deal.fee;
  return Number.isFinite(net) ? net : null;
};

const closesPosition = (deal: Deal) => ['OUT', 'OUT_BY', 'INOUT'].includes(deal.entry_type);

export default function AccountsPage() {
  const [token, setToken] = useState('');
  const [payload, setPayload] = useState<Payload | null>(null);
  const [status, setStatus] = useState<'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'ERROR'>('DISCONNECTED');
  const [message, setMessage] = useState('');
  const [lastRefresh, setLastRefresh] = useState<string | null>(null);
  const [selectedAccountKey, setSelectedAccountKey] = useState('');
  const [mt5Status, setMt5Status] = useState<Mt5Status | null>(null);
  const [authStatus, setAuthStatus] = useState<'UNVERIFIED' | 'VERIFIED' | 'INVALID TOKEN'>('UNVERIFIED');
  const [now, setNow] = useState(0);

  const refresh = useCallback(async (preferredAccountKey = '') => {
    setStatus((current) => current === 'CONNECTED' ? current : 'CONNECTING');
    setAuthStatus('UNVERIFIED');
    try {
      const statusResponse = await fetch('/api/v1/mt5-status', { cache: 'no-store', credentials: 'same-origin' });
      const statusData = await statusResponse.json() as Mt5Status & { error?: string };
      setAuthStatus(statusData.authStatus);
      setMt5Status(statusData);
      if (statusResponse.status === 401) {
        setAuthStatus('INVALID TOKEN');
        setMt5Status({ ...statusData, authStatus: 'INVALID TOKEN' });
        throw new Error('Invalid MT5_ACCOUNT_READ_TOKEN. Check the Vercel Production value.');
      }
      if (!statusResponse.ok) throw new Error(statusData.error ?? 'MT5 status handshake unavailable.');
      const response = await fetch('/api/v1/accounts', {
        cache: 'no-store', credentials: 'same-origin',
      });
      const data = await response.json() as Payload;
      if (!response.ok) throw new Error(data.error ?? 'Account service unavailable.');
      const selectedKey = data.accounts?.some((account) => account.account_key === preferredAccountKey)
        ? preferredAccountKey
        : data.accounts?.[0]?.account_key ?? '';
      setPayload(data);
      setSelectedAccountKey(selectedKey);
      setLastRefresh(new Date().toISOString());
      setStatus('CONNECTED');
      setMessage(data.status === 'AWAITING_FIRST_SYNC'
        ? 'Read access verified. Waiting for the first MT5 publisher sync.'
        : data.accounts?.length ? '' : 'No MT5 account snapshot has been received yet.');
    } catch (error) {
      setStatus('ERROR');
      setMessage(error instanceof Error ? error.message : 'Could not retrieve private account data.');
    }
  }, []);

  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const savedAccountKey = window.sessionStorage.getItem('macrolinc-selected-account-key') ?? '';
      if (savedAccountKey) setSelectedAccountKey(savedAccountKey);
      void fetch('/api/v1/account-session', { cache: 'no-store', credentials: 'same-origin' })
        .then((response) => response.json())
        .then((session: { authenticated?: boolean }) => {
          if (session.authenticated) void refresh(savedAccountKey);
        })
        .catch(() => setMessage('Private account session could not be verified. Reconnect your account-read credential.'));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => {
    if (selectedAccountKey) window.sessionStorage.setItem('macrolinc-selected-account-key', selectedAccountKey);
  }, [selectedAccountKey]);

  useEffect(() => {
    if (status !== 'CONNECTED') return;
    const timer = window.setInterval(() => void refresh(selectedAccountKey), 30_000);
    return () => window.clearInterval(timer);
  }, [status, selectedAccountKey, refresh]);

  const selected = payload?.accounts.find((account) => account.account_key === selectedAccountKey) ?? payload?.accounts[0] ?? null;
  const selectedDeals = useMemo(() => selected
    ? (payload?.deals ?? []).filter((deal) => deal.account_key === selected.account_key)
    : [], [payload?.deals, selected]);

  const closedTrades = useMemo<ClosedTrade[]>(() => {
    if (!selected) return [];
    const openIds = new Set(selected.positions.map((position) => position.positionId).filter((value): value is string => Boolean(value)));
    const groups = new Map<string, Deal[]>();
    selectedDeals.forEach((deal) => {
      if (!deal.position_id) return;
      const current = groups.get(deal.position_id) ?? [];
      current.push(deal);
      groups.set(deal.position_id, current);
    });
    return [...groups.entries()].flatMap(([positionId, items]) => {
      if (openIds.has(positionId) || !items.some((deal) => deal.entry_type === 'IN') || !items.some(closesPosition)) return [];
      const entry = items.find((deal) => deal.entry_type === 'IN' && ['BUY', 'SELL'].includes(deal.side));
      const exit = items.filter(closesPosition)
        .sort((left, right) => right.deal_time_server.localeCompare(left.deal_time_server))[0];
      if (!entry || !exit) return [];
      return [{
        positionId,
        symbol: entry.symbol,
        side: entry.side,
        volume: items.filter((deal) => deal.entry_type === 'IN').reduce((sum, deal) => sum + Number(deal.volume), 0),
        net: items.every((deal) => netDeal(deal) !== null)
          ? items.reduce((sum, deal) => sum + (netDeal(deal) ?? 0), 0)
          : null,
        closedAtServer: exit.deal_time_server,
        magic: entry.magic,
      }];
    }).sort((left, right) => right.closedAtServer.localeCompare(left.closedAtServer));
  }, [selected, selectedDeals]);

  const analytics = useMemo(() => {
    const values = closedTrades.flatMap((trade) => trade.net === null ? [] : [trade.net]);
    const wins = values.filter((value) => value > 0);
    const losses = values.filter((value) => value < 0);
    const grossWin = wins.reduce((sum, value) => sum + value, 0);
    const grossLoss = Math.abs(losses.reduce((sum, value) => sum + value, 0));
    return {
      count: values.length,
      totalClosed: closedTrades.length,
      incompleteCosts: closedTrades.length - values.length,
      net: values.reduce((sum, value) => sum + value, 0),
      winRate: values.length ? wins.length / values.length * 100 : null,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    };
  }, [closedTrades]);

  const receivedAgeMs = selected && now > 0 ? now - Date.parse(selected.received_at) : null;
  const observedAgeMs = selected && now > 0 ? now - Date.parse(selected.observed_at) : null;
  const timestampFresh = (age: number | null) => age !== null && Number.isFinite(age)
    && age >= -30_000 && age <= 60_000;
  const accountFresh = timestampFresh(receivedAgeMs) && timestampFresh(observedAgeMs);

  const saveToken = async () => {
    const value = token.trim();
    if (value.length < 32) {
      setMessage('The account-read token must be at least 32 characters.');
      setStatus('ERROR');
      return;
    }
    setStatus('CONNECTING');
    try {
      const response = await fetch('/api/v1/account-session', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: value }),
      });
      const result = await response.json() as { error?: string; authenticated?: boolean };
      if (!response.ok || !result.authenticated) throw new Error(result.error ?? 'Secure account session could not be established.');
      setToken('');
      await refresh(selectedAccountKey);
    } catch (error) {
      setStatus('ERROR');
      setMessage(error instanceof Error ? error.message : 'Secure account session could not be established.');
    }
  };

  const disconnect = () => {
    void fetch('/api/v1/account-session', {
      method: 'DELETE', credentials: 'same-origin',
    }).catch(() => undefined);
    window.sessionStorage.removeItem('macrolinc-selected-account-key');
    setToken('');
    setPayload(null);
    setSelectedAccountKey('');
    setMt5Status(null);
    setAuthStatus('UNVERIFIED');
    setStatus('DISCONNECTED');
    setMessage('Private account session disconnected from this browser.');
  };

  return (
    <main className="min-h-screen bg-[#070b12] px-4 py-8 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-cyan-300">MacroLync · Private Account Data</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight">MT5 Account Link</h1>
            <p className="mt-1 text-sm text-slate-400">Read-only account health, exposure, heartbeat and governance telemetry.</p>
          </div>
          <Link href="/" className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800">
            Return to Desk
          </Link>
        </div>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Private account-read credential</h2>
              <p className="mt-1 text-xs leading-5 text-slate-400">Use the value of Vercel <code>MT5_ACCOUNT_READ_TOKEN</code>. It is exchanged for a short-lived HttpOnly, Secure browser session; JavaScript storage never retains the credential. Never paste your IC Markets master or investor password here.</p>
            </div>
            <span className={'rounded-full px-3 py-1 text-xs font-mono ' + (status === 'CONNECTED' ? 'bg-emerald-500/10 text-emerald-300' : status === 'ERROR' ? 'bg-rose-500/10 text-rose-300' : 'bg-slate-800 text-slate-300')}>
              {status}
            </span>
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="Paste MT5_ACCOUNT_READ_TOKEN"
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
            />
            <button onClick={saveToken} disabled={token.trim().length < 32 || status === 'CONNECTING'} className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40">
              Save & Connect
            </button>
            <button onClick={disconnect} className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800">
              Disconnect
            </button>
          </div>
          {message && <p className="mt-3 text-sm text-amber-200">{message}</p>}
          {lastRefresh && <p className="mt-2 text-xs text-slate-500">Account API last refreshed: {utcToWat(lastRefresh)} WAT</p>}
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-[10px] font-mono text-slate-500">TOKEN AUTHENTICATION</p>
              <p className={'mt-1 text-sm font-semibold ' + (authStatus === 'VERIFIED' ? 'text-emerald-300' : authStatus === 'INVALID TOKEN' ? 'text-rose-300' : 'text-slate-300')}>{authStatus}</p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-[10px] font-mono text-slate-500">LATEST EA HEARTBEAT</p>
              <p className="mt-1 text-sm font-semibold text-slate-100">{utcToWat(mt5Status?.lastHeartbeatUtc)} WAT</p>
              <p className="mt-1 text-[10px] text-slate-500">{mt5Status?.heartbeatAgeSeconds === null || mt5Status?.heartbeatAgeSeconds === undefined ? 'Age unavailable' : mt5Status.heartbeatAgeSeconds + ' seconds old'}</p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-[10px] font-mono text-slate-500">BROKER / SERVER</p>
              <p className="mt-1 text-sm font-semibold text-slate-100">{mt5Status?.connectedBroker ?? '—'}</p>
              <p className="mt-1 text-[10px] text-slate-500">{mt5Status?.connectedBrokerServer ?? 'Not connected'}</p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <p className="text-[10px] font-mono text-slate-500">DAILY LOSS GOVERNANCE</p>
              <p className="mt-1 text-sm font-semibold text-slate-100">{mt5Status?.dailyLossCount ?? '—'} / {mt5Status?.dailyLossLimit ?? 2} losses</p>
              <p className="mt-1 text-[10px] text-slate-500">{mt5Status?.dailyTradeCount === null || mt5Status?.dailyTradeCount === undefined ? 'Trade count unavailable' : mt5Status.dailyTradeCount + ' closed trades · broker-server day'}</p>
            </div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3"><p className="text-[10px] font-mono text-slate-500">HEARTBEAT EQUITY / BALANCE</p><p className="mt-1 text-sm text-slate-100">{mt5Status?.accountEquity === null || mt5Status?.accountEquity === undefined ? '—' : number(mt5Status.accountEquity)} / {mt5Status?.accountBalance === null || mt5Status?.accountBalance === undefined ? '—' : number(mt5Status.accountBalance)}</p></div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3"><p className="text-[10px] font-mono text-slate-500">EA HEARTBEAT STATUS</p><p className={'mt-1 text-sm font-semibold ' + (mt5Status?.heartbeatFresh ? 'text-emerald-300' : 'text-amber-200')}>{mt5Status?.status ?? 'NOT CHECKED'}</p><p className="mt-1 text-[10px] text-slate-500">{mt5Status?.reason ?? (mt5Status?.governanceVerified ? 'Governance verified' : 'Governance evidence incomplete')}</p></div>
          </div>
        </section>

        <section className="mt-6 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.035] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-mono uppercase tracking-[0.18em] text-emerald-300">Investor authentication · read-only</p>
              <h2 className="mt-1 text-lg font-semibold text-slate-100">Link an MT5 account without trading access</h2>
            </div>
            <span className="rounded-full border border-emerald-400/30 px-3 py-1 text-xs font-mono text-emerald-200">NO BROKER PASSWORD STORED</span>
          </div>
          <p className="mt-3 max-w-4xl text-sm leading-6 text-slate-300">
            The investor password is entered only in the official MetaTrader 5 terminal. Never enter it on this website or send it to MacroLync. The terminal&apos;s investor session is view-only; this separate publisher sends account snapshots and history using the private ingestion token.
          </p>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-6 text-slate-300">
            <li>In MT5 Desktop, create or change the investor password from Tools → Options → Server → Change, then select the investor-password option. Keep your master password private.</li>
            <li>Open a separate MT5 terminal instance and sign in using the account login, exact broker server and investor password.</li>
            <li>Confirm the terminal is displaying the intended account and that its session is investor/read-only.</li>
            <li>In that investor terminal, attach the MacroLync read-only account publisher below and configure its separate <code>MT5_ACCOUNT_INGEST_TOKEN</code>.</li>
            <li>Keep this terminal online. MacroLync will show received account snapshots and deal history; stale or missing data is never treated as connected.</li>
          </ol>
          <div className="mt-4 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs leading-5 text-amber-100">
            Use a separate terminal instance from any terminal running Integrated Quant_Core. Logging the execution terminal in with an investor password would replace its session and prevent that session from trading. Investor linking does not authorise live execution.
          </div>
          <p className="mt-3 text-xs leading-5 text-slate-400">
            Investor passwords are not submitted to MacroLync, Vercel or Supabase. Only the terminal&apos;s read-only publisher token is used for data ingestion. Full publishing requires MT5 Desktop on a Windows computer or VPS; the Android app cannot run this publisher.
          </p>
        </section>

        <section className="mt-6 rounded-xl border border-cyan-400/20 bg-cyan-400/[0.035] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-mono uppercase tracking-[0.18em] text-cyan-300">MT5 account-health connection</p>
              <h2 className="mt-1 text-lg font-semibold text-slate-100">Install the read-only account publisher</h2>
            </div>
            <a href="/MacroLyncAccountPublisher.mq5" className="rounded-lg border border-cyan-300/40 px-3 py-2 text-sm font-semibold text-cyan-200 hover:bg-cyan-300/10" download>
              Download MT5 publisher
            </a>
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300">
            This publisher sends authenticated account snapshots, open-position exposure, closed-deal history and broker-server-day governance telemetry. It does not transmit quotes or candles and cannot place, modify or close trades.
          </p>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-6 text-slate-300">
            <li>Copy the downloaded file into MT5 <code>MQL5/Experts</code> and compile it in MetaEditor.</li>
            <li>In MT5, open Tools → Options → Expert Advisors and allow WebRequest for <code>https://fidulync.vercel.app</code>.</li>
            <li>Attach the publisher to one chart. Set <code>InpAccountIngestToken</code> to the exact Vercel <code>MT5_ACCOUNT_INGEST_TOKEN</code> value.</li>
            <li>Keep MT5 online. Account-health snapshots publish every 15 seconds; deal history is refreshed every five minutes.</li>
            <li>Return to the Desk. The selected account is remembered in this browser session; the read credential remains in an HttpOnly cookie.</li>
          </ol>
          <p className="mt-4 text-xs leading-5 text-amber-200/90">
            The publisher has not been compiled or connected to your broker from this environment. Do not treat the account feed as connected until heartbeat and account timestamps appear fresh.
          </p>
        </section>

        {payload && payload.accounts.length > 1 && (
          <section className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
            <label htmlFor="account-select" className="text-sm text-slate-300">Linked MT5 account</label>
            <select id="account-select" value={selectedAccountKey} onChange={(event) => setSelectedAccountKey(event.target.value)}
              className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100">
              {payload.accounts.map((account) => (
                <option key={account.account_key} value={account.account_key}>
                  {account.broker ?? 'MT5'} · {account.account_login} · {account.server} · {account.account_mode}
                </option>
              ))}
            </select>
          </section>
        )}

        {selected && (
          <>
            <section className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                ['BALANCE', money(selected.balance, selected.currency)],
                ['EQUITY', money(selected.equity, selected.currency)],
                ['FREE MARGIN', money(selected.free_margin, selected.currency)],
                ['MARGIN LEVEL', selected.margin_level === null ? '—' : number(selected.margin_level) + '%'],
              ].map(([label, value]) => (
                <article key={label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                  <p className="text-[11px] font-mono tracking-[0.16em] text-slate-500">{label}</p>
                  <p className="mt-2 text-xl font-semibold tabular-nums text-slate-100">{value}</p>
                </article>
              ))}
            </section>

            <section className="mt-6 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{selected.broker ?? 'MT5'} · {selected.account_login}</h2>
                  <p className="mt-1 text-xs text-slate-400">{selected.server} · {selected.account_mode} · {selected.currency} · 1:{selected.leverage}</p>
                </div>
                <span className={'rounded-full px-3 py-1 text-xs font-mono ' + (accountFresh ? 'bg-emerald-500/10 text-emerald-300' : 'bg-amber-500/10 text-amber-200')}>
                  {accountFresh ? 'ACCOUNT HEARTBEAT FRESH' : 'ACCOUNT SNAPSHOT STALE'}
                </span>
              </div>
              <p className="mt-3 text-xs text-slate-500">
                Broker observation: {utcToWat(selected.observed_at)} WAT · Server received: {utcToWat(selected.received_at)} WAT
              </p>
            </section>

            <section className="mt-6 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Open broker positions</h2>
                  <p className="mt-1 text-xs text-slate-400">Live position snapshot from MT5; no manual entries are mixed into this table.</p>
                </div>
                <span className="text-xs font-mono text-slate-400">{selected.positions.length} OPEN</span>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-sm">
                  <thead className="text-[11px] uppercase tracking-wider text-slate-500">
                    <tr><th className="py-2">Symbol</th><th>Side</th><th>Volume</th><th>Net P/L</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {selected.positions.map((position) => (
                      <tr key={position.ticket}>
                        <td className="py-3 font-semibold">{position.symbol}</td>
                        <td>{position.side}</td>
                        <td className="tabular-nums">{number(position.volume, 3)}</td>
                        <td className={'tabular-nums font-semibold ' + (position.swap === null ? 'text-amber-200' : position.profit + position.swap >= 0 ? 'text-emerald-300' : 'text-rose-300')}>
                          {position.swap === null ? 'SWAP UNVERIFIED' : money(position.profit + position.swap, selected.currency)}
                        </td>
                      </tr>
                    ))}
                    {selected.positions.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-500">No open positions in the latest broker snapshot.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="mt-6 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Closed broker trade history</h2>
                  <p className="mt-1 text-xs text-slate-400">Trades are reconstructed from MT5 deal tickets and position identifiers. Times below remain in broker-server time.</p>
                </div>
                <span className="text-xs font-mono text-slate-400">{analytics.count} COST-VERIFIED / {analytics.totalClosed} CLOSED</span>
              </div>
              {payload.historyCoverage !== 'COMPLETE' && (
                <p className="mt-3 rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-xs leading-5 text-amber-200">
                  {payload.historyCoverage === 'TRUNCATED'
                    ? `History is incomplete: ${number(payload.totalDealCount, 0)} deals exist but only ${number(payload.returnedDealCount, 0)} were returned. Performance statistics are partial and must not be treated as full-history results.`
                    : 'History coverage could not be verified. Performance statistics must be treated as incomplete.'}
                </p>
              )}
              {analytics.incompleteCosts > 0 && (
                <p className="mt-2 text-xs text-amber-200">
                  {analytics.incompleteCosts} reconstructed closed trade(s) excluded because at least one deal has unverified commission, swap or fee data.
                </p>
              )}
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg bg-slate-950/70 p-3"><p className="text-[10px] font-mono text-slate-500">COST-VERIFIED NET P/L</p><p className="mt-1 font-semibold">{money(analytics.net, selected.currency)}</p></div>
                <div className="rounded-lg bg-slate-950/70 p-3"><p className="text-[10px] font-mono text-slate-500">OBSERVED WIN RATE</p><p className="mt-1 font-semibold">{analytics.winRate === null ? '—' : number(analytics.winRate) + '%'}</p></div>
                <div className="rounded-lg bg-slate-950/70 p-3"><p className="text-[10px] font-mono text-slate-500">OBSERVED PROFIT FACTOR</p><p className="mt-1 font-semibold">{analytics.profitFactor === null ? '—' : number(analytics.profitFactor)}</p></div>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">These are descriptive account statistics, not a validated forward win probability or proof of strategy expectancy.</p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="text-[11px] uppercase tracking-wider text-slate-500">
                    <tr><th className="py-2">Symbol</th><th>Side</th><th>Volume</th><th>Position ID</th><th>Closed (broker time)</th><th>Net P/L</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {closedTrades.slice(0, 100).map((trade) => (
                      <tr key={trade.positionId}>
                        <td className="py-3 font-semibold">{trade.symbol}</td>
                        <td>{trade.side}</td>
                        <td className="tabular-nums">{number(trade.volume, 3)}</td>
                        <td className="font-mono text-xs text-slate-500">{trade.positionId}</td>
                        <td className="font-mono text-xs">{trade.closedAtServer}</td>
                        <td className={'tabular-nums font-semibold ' + (trade.net === null ? 'text-amber-200' : trade.net >= 0 ? 'text-emerald-300' : 'text-rose-300')}>{trade.net === null ? 'COSTS UNVERIFIED' : money(trade.net, selected.currency)}</td>
                      </tr>
                    ))}
                    {closedTrades.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-slate-500">No complete closed trades have been received from MT5 yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {status === 'CONNECTED' && !selected && (
          <section className="mt-6 rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
            Access is verified. No MT5 account snapshot has arrived. Install the publisher above and keep the terminal connected.
          </section>
        )}
      </div>
    </main>
  );
}
