export type DataFreshness =
  | 'LIVE'
  | 'DELAYED'
  | 'LATEST PUBLISHED'
  | 'CACHED'
  | 'STALE'
  | 'DERIVED'
  | 'UNAVAILABLE';

export type MacroRegime =
  | 'POLICY_DIVERGENCE_CARRY'
  | 'INFLATION_SHOCK_HAWKISH'
  | 'GROWTH_SLOWDOWN_RISK_OFF'
  | 'COMMODITY_DRIVEN'
  | 'EVENT_LOCKOUT_HIGH_UNCERTAINTY'
  | 'INSUFFICIENT_EVIDENCE';

export type FundamentalBias =
  | 'STRONG_BULLISH'
  | 'BULLISH'
  | 'NEUTRAL'
  | 'BEARISH'
  | 'STRONG_BEARISH';

export type ConfidenceLevel =
  | 'HIGH'
  | 'MODERATE'
  | 'LOW'
  | 'INSUFFICIENT_EVIDENCE';

export type MacroCurrency = {
  code: string;
  centralBank: string;
  policyRate: number;
  inflation: number;
  inflationLabel: string;
  corePce?: number;
  cpi?: number;
  twoYearYield?: number;
  twoYearYieldSource?: 'provider' | 'reference';
  twoYearYieldProvider?: string;
  policyRateSource?: 'provider' | 'reference';
  inflationSource?: 'provider' | 'reference';
  policyRateObservationDate?: string;
  policyRateProvider?: string;
  inflationObservationDate?: string;
  inflationProvider?: string;
  gdpProvider?: string;
  unemploymentProvider?: string;
  wageGrowthProvider?: string;
  twoYearYieldObservationDate?: string;
  tenYearYield?: number;
  tenYearYieldSource?: 'provider' | 'reference';
  tenYearYieldProvider?: string;
  tenYearYieldObservationDate?: string;
  forwardPolicyRate12m?: number;
  forwardPolicyRateSource?: 'provider' | 'reference';
  forwardPolicyRateProvider?: string;
  forwardPolicyRateObservationDate?: string;
  stance: string;
  gdpGrowthYoY?: number;
  gdpObservationDate?: string;
  gdpSource?: 'provider' | 'reference';
  unemploymentRate?: number;
  unemploymentObservationDate?: string;
  unemploymentSource?: 'provider' | 'reference';
  wageGrowthYoY?: number;
  wageGrowthObservationDate?: string;
  wageGrowthSource?: 'provider' | 'reference';
  freshness?: DataFreshness;
  lastUpdatedUtc?: string;
};

export type CotPosition = {
  market: string;
  netContracts: number;
  percentile: number | null;
  weeklyChange: number | null;
  sampleSize?: number;
  commercialNet?: number;
  openInterest?: number;
  reportDate?: string;
  freshness?: DataFreshness;
};

export type EconomicCatalyst = {
  id: string;
  region: string;
  title: string;
  scheduledAt: string;
  impact: 'High' | 'Medium';
  consensus: string;
  actual: string | null;
  previous?: string | null;
  revised?: string | null;
  lockoutActive?: boolean;
};

export type CrossAssetTelemetry = {
  usTwoYearYield: number | null;
  usTenYearYield: number | null;
  usTenYearRealYield: number | null;
  usBreakevenTenYear: number | null;
  broadTradeWeightedUsd: number | null;
  vix: number | null;
  vixRegime: 'LOW' | 'ELEVATED' | 'STRESS' | 'UNAVAILABLE';
  goldUsd: number | null;
  crudeWti: number | null;
  brentCrude: number | null;
  copperUsd: number | null;
  highYieldSpreadBps: number | null;
  globalRiskAppetite: 'RISK_ON' | 'RISK_OFF' | 'NEUTRAL' | 'UNAVAILABLE';
  timestampUtc: string;
  freshness: DataFreshness;
};

export type CountryFundamentalProfile = {
  currency: string;
  country: string;
  centralBank: string;
  policyRate: number;
  headlineInflation: number;
  coreInflation: number;
  inflationAcceleration: 'ACCELERATING' | 'DECELERATING' | 'STABLE';
  gdpGrowthYoY: number;
  gdpGrowthQoQ: number;
  pmiComposite: number;
  unemploymentRate: number;
  wageGrowthYoY: number;
  currentAccountGdpPct: number;
  fiscalBalanceGdpPct: number;
  commoditySensitivity: 'NET_EXPORTER' | 'NET_IMPORTER' | 'BALANCED' | 'SOVEREIGN_HEDGE';
  centralBankStance: 'RESTRICTIVE_HOLD' | 'HAWKISH_TIGHTENING' | 'NEUTRAL' | 'DOVISH_PIVOT' | 'ACCOMMODATIVE';
  twoYearSovereignYield: number | null;
  tenYearSovereignYield: number | null;
  realRatePct: number;
  freshness: DataFreshness;
  lastUpdatedUtc: string;
};

export type PairDossier = {
  symbol: string;
  base: string;
  quote: string;
  macroRegime: MacroRegime;
  fundamentalBias: FundamentalBias;
  biasScore: number; // -100 to +100
  confidence: ConfidenceLevel;
  policyDiffBps: number | null;
  realPolicyRateDiffBps: number | null;
  twoYearYieldDiffBps: number | null;
  cotPercentileDiff: number | null;
  crossAssetConfirmation: string;
  summary: string;
  supportingEvidence: string[];
  contradictingEvidence: string[];
  scenarios: {
    bullish: { probabilityPct: number | null; title: string; catalysts: string[] };
    bearish: { probabilityPct: number | null; title: string; catalysts: string[] };
    neutral: { probabilityPct: number | null; title: string; catalysts: string[] };
  };
  invalidationTriggers: string[];
  nextCatalyst: {
    title: string;
    scheduledAt: string;
    region: string;
    impact: 'High' | 'Medium';
    lockoutActive: boolean;
  } | null;
  eventRiskLockout: boolean;
};

export type ProviderStatus = {
  name: string;
  endpoint: string;
  status: 'HEALTHY' | 'DEGRADED' | 'OFFLINE' | 'UNCONFIGURED' | 'PERMISSION_REQUIRED' | 'STANDBY';
  detail?: string;
  nextAction?: string;
  latestObservationDate?: string | null;
  latencyMs: number | null;
  lastSuccessfulSyncUtc: string | null;
  rateLimitRemaining: number | null;
  circuitBreakerTripped: boolean;
  freshness: DataFreshness;
};

export type EnergyMarketObservation = { valueUsdPerBarrel: number; observationDate: string; retrievedAtUtc: string; source: 'EIA'; freshness: 'LATEST PUBLISHED' | 'STALE' };
export type EnergyMarkets = { wti: EnergyMarketObservation; brent: EnergyMarketObservation; brentWtiSpreadUsd: number };

export type TreasuryYieldObservation = {
  date: string;
  nominal2YPct: number;
  nominal3MPct: number;
  nominal10YPct: number;
  real10YPct: number;
  breakevenTenYearPct: number;
};

export type TreasuryYieldData = {
  source: 'US TREASURY';
  observationDate: string;
  retrievedAtUtc: string;
  nominal2YPct: number;
  nominal3MPct: number;
  nominal10YPct: number;
  real10YPct: number;
  twoYearTenYearSpreadBps: number;
  twoYearThreeMonthSpreadBps: number;
  breakevenTenYearPct: number;
  freshness: 'LATEST PUBLISHED' | 'STALE';
  history?: TreasuryYieldObservation[];
};

export type UsdBroadIndexData = {
  source: 'FRED';
  value: number;
  observationDate: string;
  retrievedAtUtc: string;
  freshness: 'LATEST PUBLISHED' | 'STALE';
};

export type CboeVixData = {
  source: 'CBOE';
  value: number;
  observationDate: string;
  retrievedAtUtc: string;
  freshness: 'LATEST PUBLISHED' | 'STALE';
  history: Array<{ date: string; value: number }>;
};

export type MacroSnapshot = {
  asOf: string;
  source: 'fallback' | 'provider' | 'partial';
  cotSource?: 'unavailable' | 'provider';
  calendarSource?: 'unavailable' | 'reference' | 'provider';
  calendarProvider?: 'FAIRECONOMY_PUBLIC' | 'FINNHUB' | 'FMP' | 'CUSTOM_MACRO_PROVIDER';
  calendarRetrievedAtUtc?: string;
  calendarCoverageEndUtc?: string;
  calendarCoverageCurrencies?: string[];
  calendarLatencyMs?: number;
  providerLatencyMs?: Record<string, number>;
  ecbRates?: Record<string, number>;
  currencies: MacroCurrency[];
  cot: CotPosition[];
  catalysts: EconomicCatalyst[];
  crossAsset?: CrossAssetTelemetry;
  regime?: MacroRegime;
  countryProfiles?: CountryFundamentalProfile[];
  providerStatus?: ProviderStatus[];
  energyMarkets?: EnergyMarkets;
  usdBroadIndex?: UsdBroadIndexData;
  usTreasury?: TreasuryYieldData;
  vix?: CboeVixData;
};

export type MarketQuote = {
  symbol: 'EURUSD' | 'GBPUSD' | 'USDJPY' | 'AUDUSD' | 'USDCAD' | 'USDCHF' | 'NZDUSD' | 'XAUUSD';
  price: number;
  changePercent: number | null;
  timestamp: string;
  source: 'mt5' | 'finnhub';
};

export type ResearchHypothesis = {
  id: string;
  pair: string;
  regime: MacroRegime;
  bias: FundamentalBias;
  confidence: ConfidenceLevel;
  thesis: string;
  supportingEvidence: string[];
  invalidationConditions: string[];
  scenarios: {
    bullPct: number;
    basePct: number;
    bearPct: number;
  };
  status: 'ACTIVE' | 'VALIDATED' | 'INVALIDATED' | 'RETIRED';
  createdAtUtc: string;
  updatedAtUtc: string;
};

export type RegimeBacktestCycle = {
  cycleId: string;
  period: string;
  regime: MacroRegime;
  primaryPair: string;
  policySpreadBps: number;
  benchmarkReturnPct: number;
  maxDrawdownPct: number;
  sampleObservations: number;
  sampleSizeAdequate: boolean;
  vintageIntegrity: 'POINT_IN_TIME_VERIFIED' | 'REVISION_ADJUSTED';
  regimeStability: 'STABLE' | 'TRANSITIONAL' | 'HIGH_VOLATILITY';
  methodologyNotes: string;
};
