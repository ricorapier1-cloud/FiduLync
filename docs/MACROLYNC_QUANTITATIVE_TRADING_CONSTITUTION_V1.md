# MacroLync Quantitative Trading Constitution — V1.00

**Status:** Governing engineering standard  
**Applies to:** FiduLync Personal Quant Edition, MacroLync services, every connected EA, and future compatible trading systems  
**Primary rule:** Survival before profitability. Evidence before confidence. Stewardship before wealth.

This constitution is an engineering and operating standard, not a promise of trading profits, a guarantee against loss, or financial advice. It governs system design and deployment permission; it does not create a profitable trading edge by declaration.

## 1. Mission and product boundary

FiduLync is a private, single-operator quantitative macro-fundamental research and governance platform.

- MacroLync researches and publishes evidence-backed macro context, market regimes, event risk, data integrity and risk permissions.
- Connected Expert Advisors own their strategies, technical signals, entries, exits, stop-losses, position sizing, order submission and trade management.
- MacroLync must never place, modify or close broker orders.
- The platform must remain EA-neutral. No endpoint, schema, risk policy or UI may be hard-coded to one EA.
- Commercial storefront, subscriptions, customer licensing, billing and payment-processing functionality are outside the Personal Quant Edition product boundary. Existing legacy surfaces must remain inaccessible and must not be reintroduced as active product features without an explicit change to this constitution.

## 2. Seven governing pillars

1. **Capital preservation:** Prevent catastrophic and uncontrolled loss; never optimise returns at the expense of survival.
2. **Evidence before confidence:** Every material market claim must have traceable source, timestamp, freshness, units and validation status.
3. **Macroeconomic context:** Interpret currencies through relative monetary policy, inflation, growth, yields, positioning, liquidity, cross-asset conditions and event risk.
4. **Independent risk governance:** A portfolio-level governor must be able to restrict every connected EA independently of each EA's strategy logic.
5. **Universal compatibility:** Current and future EAs integrate through a versioned, documented, authenticated and EA-neutral contract.
6. **Continuous verification:** Test and monitor data, decisions, execution evidence, software integrity and strategy deterioration.
7. **Responsible wealth stewardship:** Scale only when independently verified evidence supports it; preserve reserves and avoid leverage-driven urgency.

## 3. Non-negotiable safety invariants

- Fail closed: missing, malformed, stale, contradictory, unauthenticated or unverified required evidence must never produce trade approval.
- The only macro governance verdicts are `APPROVE`, `REDUCE`, `REJECT` and `ABSTAIN`. Unknown values are treated as `ABSTAIN`.
- A failed request, timeout, invalid schema, unsupported version or unavailable risk ceiling is never approval.
- MacroLync may lower or deny a requested risk budget; it must never increase the EA's requested risk.
- Each EA must retain independent technical, execution, stop-loss and broker-side safeguards. Macro permission is not an entry signal.
- Portfolio risk must account for correlated positions and shared currency exposures. Multiple EAs do not automatically constitute diversification.
- No unlimited grid, martingale, unbounded averaging-down, loss-recovery escalation, or removal of protective controls to avoid realising a loss.
- No synthetic prices, fabricated observations, assumed balances, invented confidence, neutral placeholders presented as evidence, or stale data presented as live.
- Never represent a demo account, EA-reported metric, reference rate or backtest as independently verified live broker evidence.
- No strategy is entitled to remain active. A strategy that fails its acceptance or monitoring criteria loses permission to trade.
- Emergency shutdown and risk restrictions must remain available even when research services are degraded.

## 4. Separation of responsibilities

### MacroLync intelligence and governance

MacroLync may provide:
- Official macro releases and point-in-time vintages where available.
- Central-bank decisions, policy expectations and rate-path evidence.
- Sovereign yields and real-yield context.
- Inflation, labour, growth and economic-surprise evidence.
- CFTC/COT positioning with publication and reporting-date provenance.
- Verified economic-event schedules, pair-specific lockouts and native-calendar verification state.
- Cross-asset context, volatility and liquidity regime classifications.
- Currency and instrument dossiers with evidence, uncertainty and invalidation conditions.
- Global kill-switch state, risk ceilings and machine-readable reason codes.
- Audit records and account/EA telemetry with explicit source-quality labels.

MacroLync must not claim complete coverage when a required currency, series, event, source or observation is unavailable.

### EA execution

Each EA remains responsible for:
- Independent strategy and signal generation.
- Technical and market-microstructure checks.
- Broker symbol mapping and contract specifications.
- Position sizing and execution-time risk calculation.
- Stop-loss, take-profit and position management.
- Order submission and broker error handling.
- Its own hard risk limits and response to loss of MacroLync connectivity.

An EA must not interpret `APPROVE` as an instruction to trade. It means only that the macro governance layer did not prohibit the proposal within the returned ceiling.

## 5. Universal EA contract

The universal interface must be versioned and documented, authenticated per EA identity, rate-limited, observable and backward-compatible under an explicit deprecation policy.

The proposal-aware decision contract carries:
- Broker-normalized symbol.
- EA-proposed direction.
- Requested risk percentage.
- Authenticated client identity derived from the credential, never caller-supplied identity.
- Optional account binding using an opaque, non-login identifier.
- Schema version, generated-at timestamp, data-integrity state and reason codes.
- One of the four governance verdicts and a risk ceiling that cannot raise requested risk.

Contract rules:
- Unknown schema versions, malformed responses and unknown verdicts fail closed.
- Credentials are unique per EA, stored only in server-side secret configuration and never logged or committed.
- Account identifiers and credentials must not be exposed in browser bundles or public telemetry.
- Telemetry supplied by an EA must be labelled as EA-reported unless independently reconciled to broker-side evidence.
- One EA's identity, telemetry, rate limit and account binding must not leak into another EA's context.
- Any future API version must have contract tests and a migration/deprecation plan.

## 6. Data integrity and provenance

Every decision-relevant observation must preserve, where applicable:
- Provider and source URL or stable source identifier.
- Observation value and unit.
- Observation period, release time and retrieval time.
- Timezone-aware UTC timestamps.
- Freshness classification: LIVE, DELAYED, LATEST PUBLISHED, CACHED, STALE, DERIVED or UNAVAILABLE.
- Validation result, transformation lineage and known limitations.

Additional controls:
- Distinguish release date from observation period and retrieval timestamp.
- Preserve point-in-time vintages; do not backfill revised data into historical decisions without marking the revision.
- A cached value may be used only under an explicit freshness policy and must remain labelled CACHED.
- Missing data remains missing. It must not be silently replaced by zero, neutral, a prior value or a synthetic estimate.
- Reference exchange rates must never be labelled as executable broker bid/ask quotes.
- A calendar feed failure or insufficient forward coverage is not a quiet calendar.
- Derived metrics must disclose inputs and methodology; confidence scores are evidence scores, not win probabilities unless separately calibrated and validated.

## 7. Risk governance

Risk is governed at both EA and portfolio levels.

- The portfolio governor applies the strictest applicable limit across platform policy, account policy, strategy policy, market regime, event lockout and EA request.
- Correlation and common-currency exposure must be evaluated across the entire connected fleet.
- Daily loss, drawdown, margin usage, loss streak, abnormal volatility, spread, slippage, stale heartbeat and data-quality gates must be explicit and auditable.
- Global kill switch must be independent of an individual EA's process.
- Re-enabling after a hard stop requires verified recovery conditions and an auditable action; no automatic loss-recovery restart.
- Risk ceilings are limits, not targets or guarantees of maximum realised loss. Gaps, slippage, liquidity failure and broker execution can exceed planned loss.

The currently documented platform ceiling of 0.25% per trade and initial aggregate open-risk policy of 0.50% are implementation baselines, not universal optimal values. Changes require evidence, tests, explicit approval and synchronized EA/API enforcement.

## 8. Strategy research and acceptance

No EA or strategy receives live permission solely because of a profitable backtest.

Required evidence before live consideration:
1. Reproducible historical tests with realistic bid/ask, spread, commission, swap and slippage assumptions.
2. Out-of-sample evaluation on data not used for model selection.
3. Walk-forward evaluation across multiple market regimes.
4. Parameter sensitivity and robustness analysis; reject fragile parameter cliffs.
5. Monte Carlo and trade-sequence stress analysis.
6. Tail-loss, gap, execution-failure and liquidity stress tests.
7. Broker-specific symbol, contract, margin and execution verification.
8. Demo forward testing with timestamped, reconciled trade evidence.
9. Independent review of code, risk controls, data lineage and test methodology.
10. Documented acceptance decision, limits, monitoring plan and rollback criteria.

Report at least net expectancy, profit factor, equity drawdown, risk-adjusted return, tail loss, trade distribution, exposure, costs, slippage, regime attribution and sample size. A metric without its sample, period and calculation method is not sufficient evidence.

MQL5 source must be compiled in MetaEditor and tested in MT5 Strategy Tester. A TypeScript build or web deployment does not certify MQL5 compilation or strategy profitability.

## 9. Monitoring, audit and operational resilience

- Record decision inputs, schema version, verdict, reason codes, timestamps, client identity, data-integrity state and risk ceiling without recording secrets.
- Maintain append-only or tamper-evident decision evidence where technically feasible.
- Reconcile account snapshots and trade/deal history with broker-origin evidence; reject time rewinds, duplicates and incomplete cost attribution.
- Alert on provider failures, stale data, missed scheduled syncs, heartbeat loss, schema mismatch, abnormal spread/slippage, risk-limit breaches and strategy degradation.
- Distinguish application availability from data availability and from trade permission.
- Preserve a tested rollback path and known-good deployment reference.
- Production readiness requires successful lint, typecheck, automated tests, production build, deployment verification and post-deployment smoke checks.
- Database migrations must be reviewed for idempotency, access grants, RLS, service-role boundaries, rollback implications and production data safety before application.

## 10. Security and privacy

- Keep the application and source repository public only to the extent that no private credentials, account secrets, personal trading records or sensitive operational data are exposed.
- Public UI access must not imply public access to private account data, kill-switch controls, telemetry or privileged APIs.
- Enforce server-side authentication and authorization on every privileged endpoint; do not rely on hidden UI controls.
- Store API tokens and service credentials only in secret environment variables or a dedicated secret manager.
- Never request, store or transmit an MT5 investor password through the MacroLync web application. Use a separately secured, read-only account publisher or a supported broker/data integration with explicit scope and revocation.
- Do not expose raw account logins, passwords, tokens or secret-bearing configuration in logs, URLs, screenshots, client code or error messages.
- Review legacy commerce/payment environment variables and routes; do not activate or rely on them in the Personal Quant Edition.

## 11. Release and change governance

- `main` is the single canonical production line.
- Do not create feature branches by default. Use direct, small, reviewable mainline changes only when the complete change can be safely validated before merge; otherwise use one short-lived integration branch, not a branch per feature.
- Do not delete historical branches until their commits and unique changes have been inventoried and safely reconciled.
- No production change may be described as complete before the deployed commit, build result and smoke checks are verified.
- A failed quality gate blocks release. Do not bypass lint, typecheck, tests or production build to force a deployment.
- Prefer reversible changes and explicit migrations over broad rewrites.
- Each change must state the constitutional invariant it supports, tests added or updated, failure modes considered and operational impact.

## 12. Operational states

The system must clearly distinguish:
- **RESEARCH_ONLY:** research can be displayed, but no execution permission is available.
- **CLEARED:** required governance evidence is verified; an EA may still decline the trade.
- **REDUCED_RISK:** permission exists only under a lower risk ceiling.
- **LOCKED:** a verified hard restriction prohibits new entries.
- **ABSTAIN / UNAVAILABLE:** evidence or service health is insufficient; no new entry is permitted.

These states must never be conflated with strategy profitability or guaranteed execution outcomes.

## 13. Governing decision test

Before adding, changing or releasing any capability, answer all of the following:

1. Does it preserve the boundary between research, governance and execution?
2. Is every decision-relevant input real, sourced, timestamped and freshness-checked?
3. Does failure lead to a safe state?
4. Can every compatible EA use the same stable contract?
5. Can the feature be tested, audited, monitored and rolled back?
6. Does it reduce operational or trading risk without manufacturing confidence?
7. Is the feature necessary for the private single-operator mission?

If a material answer is no, the change must not be represented as production-ready.

---

**Constitutional maxim:** Build for survival. Prove the edge. Protect the capital. Compound with discipline.

**Review policy:** Amend this constitution only through an explicit, documented decision. Implementation details may evolve; the safety invariants remain binding.


## Operating-policy clarification — MacroLync is observational, not a trade limiter

The trader's explicit operating preference is that MacroLync must not impose hard caps on trade count, daily losses, position count, lot size, requested risk, drawdown, or trading direction. MacroLync must not automatically pause new entries, reduce requested EA risk, close positions, modify orders, or interfere with stop-losses, trailing stops, watchdogs, or other local position-management logic.

MacroLync's authority is limited to research, telemetry, measurement, historical attribution, data-quality reporting, and clearly labelled warnings. New accounts and EAs are observational by default. Governance values returned by the V1.0 sidecar are neutral compatibility values only and must not be interpreted as trading permission, risk ceilings, or execution instructions.

Execution and any protective limits are the responsibility of the trader's EA and broker, under settings explicitly chosen by the trader. The platform may display actual loss, exposure, drawdown, margin, and trade-count observations, but must not convert those observations into an app-enforced cap. A warning must remain a warning.

Legacy MacroLync API adapters that implement fail-closed execution gates are deprecated for this operating model and must be replaced by the network-free V1.0 client before an EA is treated as migrated. This clarification supersedes any earlier platform-level numerical risk ceiling described in this constitution as an operating baseline.
