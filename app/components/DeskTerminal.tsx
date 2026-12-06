'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MacroSnapshot } from '@/types/macro';
import type { GoldMacroContext } from '@/lib/macro/goldAndRegimeEngine';

type MT5Status = {
  status: string;
  heartbeatFresh: boolean;
  heartbeatAgeSeconds: number | null;
  connectedBroker: string | null;
  connectedBrokerServer: string | null;
  accountEquity: number | null;
  accountBalance: number | null;
  liveSpread: number | null;
  spreadPoints: number | null;
  spreadSymbol: string | null;
  activeSpreadPoints: number | null;
  activeSpreadSymbol: string | null;
  floatingPnl: number | null;
  exposureByCurrency: Record<string, number> | null;
  rollingSevenDayDrawdownPct: number | null;
  openCurrencyLegs: string[] | null;
  dailyTradeCount: number | null;
  dailyLossCount: number | null;
  dailyLossLimit: number | null;
  reason: string | null;
};

type KillSwitchStatus = { active: boolean; reason: string | null; updatedAtUtc: string };
type Account = { account_key: string; broker: string | null; server: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function display(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(digits);
}

function parseCurrencyExposure(value: unknown): Record<string, number> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.some(([currency, amount]) =>
    !/^[A-Z]{3}$/.test(currency) || typeof amount !== 'number' || !Number.isFinite(amount))) return null;
  return Object.fromEntries(entries) as Record<string, number>;
}

function parseMt5Status(payload: Record<string, unknown>): MT5Status {
  return {
    status: typeof payload.status === 'string' ? payload.status : 'UNAVAILABLE',
    heartbeatFresh: payload.heartbeatFresh === true,
    heartbeatAgeSeconds: typeof payload.heartbeatAgeSeconds === 'number' && Number.isFinite(payload.heartbeatAgeSeconds) ? payload.heartbeatAgeSeconds : null,
    connectedBroker: typeof payload.connectedBroker === 'string' ? payload.connectedBroker : null,
    connectedBrokerServer: typeof payload.connectedBrokerServer === 'string' ? payload.connectedBrokerServer : null,
    accountEquity: typeof payload.accountEquity === 'number' && Number.isFinite(payload.accountEquity) ? payload.accountEquity : null,
    accountBalance: typeof payload.accountBalance === 'number' && Number.isFinite(payload.accountBalance) ? payload.accountBalance : null,
    liveSpread: typeof payload.liveSpread === 'number' && Number.isFinite(payload.liveSpread) ? payload.liveSpread : null,
    spreadPoints: typeof payload.spreadPoints === 'number' && Number.isSafeInteger(payload.spreadPoints) ? payload.spreadPoints : null,
    spreadSymbol: typeof payload.spreadSymbol === 'string' ? payload.spreadSymbol : null,
    activeSpreadPoints: typeof payload.activeSpreadPoints === 'number' && Number.isFinite(payload.activeSpreadPoints) ? payload.activeSpreadPoints : null,
    activeSpreadSymbol: typeof payload.activeSpreadSymbol === 'string' ? payload.activeSpreadSymbol : null,
    floatingPnl: typeof payload.floatingPnl === 'number' && Number.isFinite(payload.floatingPnl) ? payload.floatingPnl : null,
    exposureByCurrency: parseCurrencyExposure(payload.exposureByCurrency),
    rollingSevenDayDrawdownPct: typeof payload.rollingSevenDayDrawdownPct === 'number' && Number.isFinite(payload.rollingSevenDayDrawdownPct) ? payload.rollingSevenDayDrawdownPct : null,
    openCurrencyLegs: Array.isArray(payload.openCurrencyLegs)
      ? payload.openCurrencyLegs.filter((item): item is string => typeof item === 'string')
      : null,
    dailyTradeCount: typeof payload.dailyTradeCount === 'number' && Number.isSafeInteger(payload.dailyTradeCount) ? payload.dailyTradeCount : null,
    dailyLossCount: typeof payload.dailyLossCount === 'number' && Number.isSafeInteger(payload.dailyLossCount) ? payload.dailyLossCount : null,
    dailyLossLimit: typeof payload.dailyLossLimit === 'number' && Number.isSafeInteger(payload.dailyLossLimit) ? payload.dailyLossLimit : null,
    reason: typeof payload.reason === 'string' ? payload.reason : null,
  };
}

export default function DeskTerminal({
  initialSnapshot,
  initialGoldContext,
  onSnapshotChange,
  onGoldContextChange,
}: {
  initialSnapshot: MacroSnapshot;
  initialGoldContext: GoldMacroContext | null;
  onSnapshotChange: (snapshot: MacroSnapshot) => void;
  onGoldContextChange: (context: GoldMacroContext | null) => void;
}) {
  const [accountReadToken, setAccountReadToken] = useState<string | null>(null);
  const [accountKey, setAccountKey] = useState<string | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [mt5Status, setMt5Status] = useState<MT5Status | null>(null);
  const [killSwitchToken, setKillSwitchToken] = useState('');
  const [killSwitchInput, setKillSwitchInput] = useState('');
  const [killSwitchStatus, setKillSwitchStatus] = useState<KillSwitchStatus | null>(null);
  const [killSwitchKnown, setKillSwitchKnown] = useState(false);
  const [killSwitchBusy, setKillSwitchBusy] = useState(false);
  const [killSwitchError, setKillSwitchError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const providerStatuses = initialSnapshot.providerStatus ?? [];
  const healthyProviders = providerStatuses.filter((provider) => provider.status === 'HEALTHY' || provider.status === 'STANDBY').length;
  const accountHeader = mt5Status?.heartbeatFresh
    ? [mt5Status.connectedBroker ?? account?.broker, mt5Status.connectedBrokerServer ?? account?.server].filter(Boolean).join(' · ')
    : 'No fresh MT5 heartbeat';

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetch('/api/v1/account-session', { cache: 'no-store', credentials: 'same-origin' })
        .then((response) => response.json())
        .then((session: { authenticated?: boolean }) => setAccountReadToken(session.authenticated ? 'COOKIE_SESSION' : null))
        .catch(() => setAccountReadToken(null));
      void fetch('/api/v1/kill-switch-session', { cache: 'no-store', credentials: 'same-origin' })
        .then((response) => response.json())
        .then((session: { authenticated?: boolean }) => {
          setKillSwitchToken(session.authenticated ? 'COOKIE_SESSION' : '');
          if (session.authenticated) setKillSwitchKnown(false);
        })
        .catch(() => setKillSwitchToken(''));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!accountReadToken) {
      const timer = window.setTimeout(() => {
        setAccountKey(null);
        setAccount(null);
        setMt5Status(null);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    let active = true;
    const loadAccounts = async () => {
      const response = await fetch('/api/v1/accounts', {
        cache: 'no-store', credentials: 'same-origin',
      });
      if (!response.ok) throw new Error('Authenticated MT5 accounts are unavailable.');
      const payload: unknown = await response.json();
      if (!isRecord(payload) || !Array.isArray(payload.accounts)) throw new Error('Authenticated MT5 account response is invalid.');
      const accounts = payload.accounts.filter((item): item is Account => isRecord(item)
        && typeof item.account_key === 'string'
        && typeof item.server === 'string'
        && (item.broker === null || typeof item.broker === 'string'));
      const savedKey = window.sessionStorage.getItem('macrolinc-selected-account-key');
      const selected = accounts.find((item) => item.account_key === savedKey) ?? accounts[0] ?? null;
      if (active) {
        setAccount(selected);
        setAccountKey(selected?.account_key ?? null);
      }
    };
    void loadAccounts().catch((error: unknown) => {
      console.error('MT5 account monitor could not load linked accounts:', error);
      if (active) {
        setAccount(null);
        setAccountKey(null);
      }
    });
    const timer = window.setInterval(() => {
      void loadAccounts().catch((error: unknown) => console.error('MT5 account monitor refresh failed:', error));
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [accountReadToken]);

  useEffect(() => {
    if (!accountReadToken || !accountKey) {
      const timer = window.setTimeout(() => setMt5Status(null), 0);
      return () => window.clearTimeout(timer);
    }
    let active = true;
    const refresh = async () => {
      const response = await fetch('/api/v1/mt5-status?' + new URLSearchParams({ accountKey }).toString(), {
        cache: 'no-store', credentials: 'same-origin',
      });
      const payload: unknown = await response.json();
      if (!response.ok || !isRecord(payload) || typeof payload.status !== 'string') {
        throw new Error('Authenticated MT5 heartbeat status is unavailable.');
      }
      if (active) setMt5Status(parseMt5Status(payload));
    };
    void refresh().catch((error: unknown) => {
      console.error('MT5 account monitor heartbeat refresh failed:', error);
      if (active) setMt5Status(null);
    });
    const timer = window.setInterval(() => {
      void refresh().catch((error: unknown) => console.error('MT5 account monitor heartbeat refresh failed:', error));
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [accountKey, accountReadToken]);

  const refreshKillSwitch = useCallback(async () => {
    if (!killSwitchToken) return;
    const response = await fetch('/api/v1/macro-kill-switch', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const payload: unknown = await response.json();
    if (!response.ok || !isRecord(payload) || typeof payload.active !== 'boolean'
      || typeof payload.updatedAtUtc !== 'string') {
      throw new Error(isRecord(payload) && typeof payload.error === 'string' ? payload.error : 'Global kill-switch state is unavailable.');
    }
    setKillSwitchStatus({
      active: payload.active,
      reason: typeof payload.reason === 'string' ? payload.reason : null,
      updatedAtUtc: payload.updatedAtUtc,
    });
    setKillSwitchKnown(true);
    setKillSwitchError(null);
  }, [killSwitchToken]);

  useEffect(() => {
    if (!killSwitchToken) return;
    const initialTimer = window.setTimeout(() => {
      void refreshKillSwitch().catch((error: unknown) => {
        setKillSwitchKnown(false);
        setKillSwitchStatus(null);
        setKillSwitchError(error instanceof Error ? error.message : 'Global kill-switch state is unavailable.');
      });
    }, 0);
    const timer = window.setInterval(() => {
      void refreshKillSwitch().catch((error: unknown) => {
        setKillSwitchKnown(false);
        setKillSwitchStatus(null);
        setKillSwitchError(error instanceof Error ? error.message : 'Global kill-switch state is unavailable.');
      });
    }, 15_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [killSwitchToken, refreshKillSwitch]);

  const forceSync = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const response = await fetch('/api/macro/snapshot?force=true', { cache: 'no-store' });
      if (!response.ok) throw new Error('Macro snapshot refresh HTTP ' + response.status);
      const freshSnapshot: unknown = await response.json();
      if (!isRecord(freshSnapshot) || !Array.isArray(freshSnapshot.currencies) || !Array.isArray(freshSnapshot.catalysts)) {
        throw new Error('Macro snapshot response failed validation.');
      }
      onSnapshotChange(freshSnapshot as unknown as MacroSnapshot);
      const goldResponse = await fetch('/api/macro/gold-context', { cache: 'no-store' });
      if (!goldResponse.ok) throw new Error('Gold macro context refresh HTTP ' + goldResponse.status);
      const goldPayload: unknown = await goldResponse.json();
      if (!isRecord(goldPayload) || typeof goldPayload.overallState !== 'string' || !isRecord(goldPayload.drivers)) {
        throw new Error('Gold macro context response failed validation.');
      }
      const goldContext = goldPayload as unknown as GoldMacroContext;
      onGoldContextChange(goldContext);
    } catch (error) {
      console.error('MacroLync research refresh failed:', error);
      setRefreshError(error instanceof Error ? error.message : 'Macro research refresh failed.');
    } finally {
      setRefreshing(false);
    }
  };

  const saveKillSwitchToken = async () => {
    const token = killSwitchInput.trim();
    if (token.length < 32) {
      setKillSwitchError('The private kill-switch token must be at least 32 characters.');
      return;
    }
    try {
      const response = await fetch('/api/v1/kill-switch-session', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const result = await response.json() as { authenticated?: boolean; error?: string };
      if (!response.ok || !result.authenticated) throw new Error(result.error ?? 'Secure kill-switch session could not be established.');
      setKillSwitchToken('COOKIE_SESSION');
      setKillSwitchInput('');
      setKillSwitchKnown(false);
      setKillSwitchError(null);
    } catch (error) {
      setKillSwitchError(error instanceof Error ? error.message : 'Secure kill-switch session could not be established.');
    }
  };

  const toggleGlobalKillSwitch = async () => {
    if (!killSwitchToken || !killSwitchKnown || !killSwitchStatus || killSwitchBusy) return;
    const enabled = !killSwitchStatus.active;
    if (!enabled && !window.confirm('Clear the global MacroLync lockout? Trading remains subject to every other server and EA gate.')) return;
    setKillSwitchBusy(true);
    setKillSwitchError(null);
    try {
      const response = await fetch('/api/v1/macro-kill-switch', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const payload: unknown = await response.json();
      if (!response.ok || !isRecord(payload) || typeof payload.active !== 'boolean' || typeof payload.updatedAtUtc !== 'string') {
        throw new Error(isRecord(payload) && typeof payload.error === 'string' ? payload.error : 'Global kill-switch update failed.');
      }
      setKillSwitchStatus({
        active: payload.active,
        reason: typeof payload.reason === 'string' ? payload.reason : null,
        updatedAtUtc: payload.updatedAtUtc,
      });
      setKillSwitchKnown(true);
    } catch (error) {
      setKillSwitchStatus(null);
      setKillSwitchKnown(false);
      setKillSwitchError(error instanceof Error ? error.message : 'Global kill-switch update failed.');
    } finally {
      setKillSwitchBusy(false);
    }
  };

  const killSwitchLabel = !killSwitchToken ? 'ADMIN TOKEN REQUIRED'
    : !killSwitchKnown ? 'CONTROL UNAVAILABLE'
      : killSwitchStatus?.active ? 'GLOBAL KILL SWITCH ACTIVE' : 'GLOBAL KILL SWITCH CLEARED';

  return (
    <section id="desk-terminal" className="desk-terminal scroll-mt-24" aria-label="Institutional monitoring and governance">
      <div className="desk-topbar">
        <div>
          <span className="desk-kicker">MACROLYNC / INSTITUTIONAL RESEARCH</span>
          <h2>Monitoring &amp; Governance</h2>
        </div>
        <div className="desk-top-meta">
          <span className="desk-live"><i />FUNDAMENTAL DATA · {healthyProviders}/{providerStatuses.length || '—'} PROVIDERS</span>
          <span>SNAPSHOT {initialSnapshot.asOf || 'UNAVAILABLE'}</span>
          <button type="button" onClick={() => void forceSync()} disabled={refreshing}>{refreshing ? 'SYNCING…' : 'REFRESH MACRO DATA'}</button>
        </div>
      </div>
      {refreshError && <p role="status" className="mb-3 text-xs text-red-300">{refreshError}</p>}
      <section className="rounded-lg border border-white/10 bg-[#11151d] p-3 sm:p-4" aria-label="Read-only MT5 account health monitor">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="desk-kicker">MT5 BRIDGE · MONITORING ONLY</span>
            <p className="mt-1 text-xs text-slate-400">{accountHeader}</p>
          </div>
          <a href="/accounts" className="rounded border border-cyan-400/40 px-3 py-2 text-xs text-cyan-200 hover:bg-cyan-400/10">LINK MT5 ACCOUNT</a>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[10px] font-mono sm:grid-cols-3 xl:grid-cols-6">
          <div className="rounded border border-white/10 p-2"><span className="text-slate-500">HEARTBEAT</span><strong className={`mt-1 block ${mt5Status?.heartbeatFresh ? 'text-emerald-300' : 'text-red-300'}`}>{mt5Status?.heartbeatFresh ? `FRESH · ${mt5Status.heartbeatAgeSeconds ?? '—'}s` : mt5Status?.status ?? 'NOT CONNECTED'}</strong></div>
          <div className="rounded border border-white/10 p-2"><span className="text-slate-500">EQUITY</span><strong className="mt-1 block text-slate-100">{mt5Status?.heartbeatFresh ? display(mt5Status.accountEquity) : '—'}</strong></div>
          <div className="rounded border border-white/10 p-2"><span className="text-slate-500">BALANCE</span><strong className="mt-1 block text-slate-100">{mt5Status?.heartbeatFresh ? display(mt5Status.accountBalance) : '—'}</strong></div>
          <div className="rounded border border-white/10 p-2"><span className="text-slate-500">ACTIVE SPREAD · {mt5Status?.activeSpreadSymbol ?? mt5Status?.spreadSymbol ?? 'BROKER'}</span><strong className="mt-1 block text-slate-100">{mt5Status?.heartbeatFresh ? (mt5Status.liveSpread === null ? '—' : display(mt5Status.liveSpread, 5)) : 'UNVERIFIED'}{mt5Status?.activeSpreadPoints !== null && mt5Status?.activeSpreadPoints !== undefined ? ` · ${display(mt5Status.activeSpreadPoints, 1)} pt` : mt5Status?.spreadPoints !== null && mt5Status?.spreadPoints !== undefined ? ` · ${mt5Status.spreadPoints} pt` : ''}</strong></div>
          <div className="rounded border border-white/10 p-2"><span className="text-slate-500">FLOATING PNL</span><strong className="mt-1 block text-slate-100">{mt5Status?.heartbeatFresh ? display(mt5Status.floatingPnl) : 'UNVERIFIED'}</strong></div>
          <div className="rounded border border-white/10 p-2"><span className="text-slate-500">7D DRAWDOWN</span><strong className="mt-1 block text-slate-100">{mt5Status?.heartbeatFresh ? display(mt5Status.rollingSevenDayDrawdownPct) + '%' : 'UNVERIFIED'}</strong></div>
          <div className="rounded border border-white/10 p-2"><span className="text-slate-500">OPEN EXPOSURE · LOTS</span><strong className="mt-1 block text-slate-100">{mt5Status?.heartbeatFresh ? (mt5Status.exposureByCurrency ? Object.entries(mt5Status.exposureByCurrency).map(([currency, amount]) => `${currency} ${display(amount, 4)}`).join(' · ') || 'NONE REPORTED' : mt5Status.openCurrencyLegs?.join(', ') || 'UNAVAILABLE') : 'UNVERIFIED'}</strong></div>
          <div className="rounded border border-white/10 p-2"><span className="text-slate-500">TODAY · BROKER DAY</span><strong className="mt-1 block text-slate-100">{mt5Status?.heartbeatFresh ? `${mt5Status.dailyTradeCount ?? '—'} TRADES · ${mt5Status.dailyLossCount ?? '—'}/${mt5Status.dailyLossLimit ?? '—'} LOSSES` : 'UNVERIFIED'}</strong></div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
          <div>
            <span className="desk-kicker">GLOBAL EA KILL SWITCH</span>
            <strong className={`mt-1 block text-xs ${killSwitchKnown && !killSwitchStatus?.active ? 'text-emerald-300' : 'text-red-300'}`}>{killSwitchLabel}</strong>
            {killSwitchStatus?.reason && <small className="text-[10px] text-slate-500">{killSwitchStatus.reason}</small>}
          </div>
          <details className="rounded border border-white/10 bg-black/20 p-2">
            <summary className="cursor-pointer text-[10px] font-mono text-slate-400">KILL SWITCH CONTROL</summary>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <label className="min-w-0 flex-1">
                <span className="sr-only">Private global kill-switch token</span>
                <input
                  type="password"
                  autoComplete="off"
                  value={killSwitchInput}
                  onChange={(event) => setKillSwitchInput(event.target.value)}
                  placeholder="Private MACRO_KILL_SWITCH_TOKEN"
                  className="w-full rounded border border-white/15 bg-black/30 px-3 py-2 text-xs text-slate-100"
                />
              </label>
              <button type="button" onClick={saveKillSwitchToken} className="rounded border border-white/20 px-3 py-2 text-xs text-slate-200">CONNECT CONTROL</button>
              <button
                type="button"
                onClick={() => void toggleGlobalKillSwitch()}
                disabled={!killSwitchKnown || killSwitchBusy}
                className={`rounded border px-3 py-2 text-xs font-mono disabled:cursor-not-allowed disabled:opacity-50 ${killSwitchStatus?.active ? 'border-red-400/50 text-red-200' : 'border-emerald-400/50 text-emerald-200'}`}
              >
                {killSwitchBusy ? 'UPDATING…' : killSwitchStatus?.active ? 'CLEAR GLOBAL LOCKOUT' : 'ACTIVATE GLOBAL LOCKOUT'}
              </button>
            </div>
            {killSwitchError && <p role="status" className="mt-2 text-xs text-red-300">{killSwitchError}</p>}
          </details>
        </div>
        <p className="mt-3 text-[10px] text-slate-500">Account telemetry and the kill-switch state are reported to external EAs through the authenticated macro-context bridge. Broker health does not alter any fundamental score or directional macro verdict.</p>
      </section>
      {initialGoldContext && <span className="sr-only">Gold macro context: {initialGoldContext.overallState}</span>}
    </section>
  );
}
