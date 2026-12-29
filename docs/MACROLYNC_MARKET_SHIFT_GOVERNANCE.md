# MacroLync calendar and sudden market-shift governance

## Operating boundary

FiduLync is the macro research and governance plane. The MT5 EA is the execution and independent safety plane. FiduLync never places, modifies, or closes broker orders. A web-service approval is necessary but never sufficient for an EA entry.

## Calendar source roles

- ShowMyTrades is the first-choice no-key public schedule adapter; preserve its provider identity and UTC timestamps.
- Permission-approved FMP is the next fallback, followed by permission-approved Finnhub. Both require their configured credentials and explicit approval flags.
- FairEconomy is not an active ingestion adapter; `FAIRECONOMY_PUBLIC` is retained only as a legacy persisted-snapshot identifier.
- FRED and official statistical/central-bank endpoints are used for published observations and release provenance, not as a replacement for a live intraday FX calendar.
- MT5 CalendarValueHistory / CalendarEventById is independently checked inside the terminal using broker trade-server time.

A missing, malformed, stale (>900 seconds), conflicting, or unverified required calendar snapshot cannot clear a lockout. A cached prior snapshot may be displayed as STALE but cannot authorize a new entry. Event deduplication must retain provider IDs and source provenance; do not collapse conflicting event times into one apparently certain time.

## Shift detector contract

`lib/quant/suddenMarketShift.ts` is a pure deterministic decision function. It requires complete normalized telemetry. Missing required metrics produce EVENT_LOCKOUT / ABSTAIN. It emits NORMAL, ELEVATED_VOL, REGIME_SHIFT, EVENT_LOCKOUT, or KILL_SWITCH, with APPROVE / REDUCE / REJECT / ABSTAIN and a maximum risk ceiling.

Initial thresholds are conservative engineering guardrails, not calibrated trading alpha:
- Calendar freshness: 900 seconds maximum.
- Heartbeat: 30 seconds elevated/degraded; 90 seconds fail-closed.
- ATR ratio: 1.8 elevated; 2.5 plus volatility z-score >=3 hard regime shift.
- Realized range ratio: 2 elevated; 3 plus volatility z-score >=3 hard regime shift.
- Spread ratio: 2 elevated; 3 or robust z-score >=8 hard regime shift.
- Tick gap: 5x expected interval elevated; 10 seconds or 10x baseline hard regime shift.
- USD impulse and cross-pair dislocation are mandatory telemetry inputs; cross-pair >=10 bps and >=3 sigma is a hard regime shift.
- Daily loss >=0.75% blocks new entries; >=1.00% hard lock.
- HWM drawdown >=3.00% blocks new entries; >=4.00% hard lock.
- Margin usage >=20% is a risk warning; >=25% blocks new entries.

Risk ceilings: NORMAL 0.25%, ELEVATED_VOL 0.125%, all blocking states 0%. Aggregate open risk remains capped at 0.50%; the per-trade ceiling does not override account-level checks.

## Integration requirements

1. The telemetry publisher must send synchronized bid/ask, tick interval, ATR/range, cross-pair and account-risk measurements with observation timestamps and symbol identity.
2. The backend must reject stale, future-dated, malformed, or cross-symbol telemetry.
3. The EA must independently enforce native calendar, broker spread, tick, local volatility, daily loss, HWM drawdown, margin and kill-switch checks.
4. A bridge timeout or invalid payload means ABSTAIN. Existing protective stops and local emergency controls remain active.
5. Calendar lockout recovery requires a fresh verified schedule and expiry of the complete blackout. A hard capital lock requires explicit governance reset.
6. Thresholds must be forward-tested on IC Markets demo data before any live use. No profitability claim follows from passing these safety tests.
