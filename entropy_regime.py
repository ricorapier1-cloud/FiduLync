"""Entropy Regime Engine (v1).

Pure-Python, deterministic regime classification for MacroLync research and
monitoring. Inputs are oldest-to-newest closed-bar closes. This module does
not connect to MT5, brokers, market APIs, or execution systems.
"""
from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Mapping, Sequence


@dataclass(frozen=True)
class RegimeConfig:
    """Frozen v1 defaults; thresholds may be explicitly overridden."""

    lookback_bars: int = 200
    minimum_lookback_bars: int = 100
    noise_entropy: float = 0.85
    trend_entropy_max: float = 0.70
    range_entropy_min: float = 0.70
    range_entropy_max: float = 0.85
    noise_vol_ratio: float = 2.0
    noise_adx_max: float = 20.0
    trend_adx_min: float = 25.0
    trend_persistence_min: float = 60.0
    model_version: str = "v1.0"

    def __post_init__(self) -> None:
        if self.minimum_lookback_bars < 100:
            raise ValueError("minimum_lookback_bars cannot be below 100")
        if self.lookback_bars < self.minimum_lookback_bars:
            raise ValueError("lookback_bars must be >= minimum_lookback_bars")
        if not self.model_version.strip():
            raise ValueError("model_version must be non-empty")
        if not (0.0 <= self.trend_entropy_max <= self.range_entropy_min
                < self.range_entropy_max <= self.noise_entropy <= 1.0):
            raise ValueError("entropy thresholds must be ordered within [0, 1]")
        if self.noise_vol_ratio <= 0 or self.noise_adx_max < 0:
            raise ValueError("volatility and ADX thresholds must be valid")
        if self.trend_adx_min < 0 or not (0 <= self.trend_persistence_min <= 100):
            raise ValueError("trend thresholds must be valid")


@dataclass(frozen=True)
class RegimeResult:
    hnorm: float
    adx: float
    persistence_pct: float
    vol_ratio: float | None
    regime: str
    permission: str
    multiplier: float
    model_version: str
    entropy_bits: float
    sigma: float
    state_counts: tuple[int, int, int, int, int]
    ema_slope: float
    reason: str | None = None

    @property
    def entropy_label(self) -> str:
        if self.hnorm >= 0.85:
            return "High"
        if self.hnorm > 0.70:
            return "Moderate"
        return "Low"


def _finite_number(value: float, name: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be a finite number") from exc
    if not math.isfinite(number):
        raise ValueError(f"{name} must be a finite number")
    return number


def _discretize_return(value: float, sigma: float) -> int:
    """Map one log return to one of the five frozen sigma states."""
    if sigma <= 0:
        raise ValueError("sigma must be positive for discretization")
    if value < -1.0 * sigma:
        return 0
    if value < -0.25 * sigma:
        return 1
    if value <= 0.25 * sigma:
        return 2
    if value <= 1.0 * sigma:
        return 3
    return 4


def _shannon_entropy(counts: Sequence[int]) -> float:
    total = sum(counts)
    if total <= 0:
        return 0.0
    entropy = 0.0
    for count in counts:
        if count > 0:
            probability = count / total
            entropy -= probability * math.log2(probability)
    return entropy


def entropy_regime(
    closes: Sequence[float],
    adx: float,
    ema_slope: float,
    atr_14: float,
    atr_100_avg: float,
    config: RegimeConfig | None = None,
) -> RegimeResult:
    """Calculate the v1 entropy regime from oldest-to-newest closed prices.

    Uses exactly the final config.lookback_bars log returns, requiring one
    additional close. A zero population sigma is explicitly classified NOISE
    with Hnorm=1.0, per the frozen contract.
    """
    cfg = config or RegimeConfig()
    adx_value = _finite_number(adx, "adx")
    slope = _finite_number(ema_slope, "ema_slope")
    atr_now = _finite_number(atr_14, "atr_14")
    atr_mean = _finite_number(atr_100_avg, "atr_100_avg")
    if adx_value < 0 or atr_now < 0 or atr_mean < 0:
        raise ValueError("ADX and ATR values cannot be negative")
    if len(closes) < cfg.lookback_bars + 1:
        raise ValueError(
            f"requires at least {cfg.lookback_bars + 1} closes; received {len(closes)}"
        )

    price_window = [
        _finite_number(value, f"closes[{index}]")
        for index, value in enumerate(closes[-(cfg.lookback_bars + 1):])
    ]
    if any(price <= 0 for price in price_window):
        raise ValueError("all close prices must be positive")

    returns = [
        math.log(price_window[index] / price_window[index - 1])
        for index in range(1, len(price_window))
    ]
    mean_return = sum(returns) / len(returns)
    variance = sum((value - mean_return) ** 2 for value in returns) / len(returns)
    sigma = math.sqrt(variance)

    zero_sigma = sigma <= 1e-12
    if zero_sigma:
        entropy_bits = math.log2(5.0)
        hnorm = 1.0
        counts = (0, 0, cfg.lookback_bars, 0, 0)
    else:
        mutable_counts = [0, 0, 0, 0, 0]
        for value in returns:
            mutable_counts[_discretize_return(value, sigma)] += 1
        counts = tuple(mutable_counts)
        entropy_bits = _shannon_entropy(counts)
        hnorm = min(1.0, max(0.0, entropy_bits / math.log2(5.0)))

    if slope > 0:
        persistence = 100.0 * sum(value > 0 for value in returns) / len(returns)
    elif slope < 0:
        persistence = 100.0 * sum(value < 0 for value in returns) / len(returns)
    else:
        persistence = 0.0

    vol_ratio = (atr_now / atr_mean) if atr_mean > 0 else 0.0

    if zero_sigma or hnorm >= cfg.noise_entropy or (
        vol_ratio >= cfg.noise_vol_ratio and adx_value < cfg.noise_adx_max
    ):
        regime, permission, multiplier = "NOISE", "STAND_ASIDE_BREAKOUT", 0.0
    elif (
        hnorm <= cfg.trend_entropy_max
        and adx_value >= cfg.trend_adx_min
        and persistence >= cfg.trend_persistence_min
    ):
        regime, permission, multiplier = "TREND", "TRADE_WITH_SLOPE", 1.0
    elif (
        cfg.range_entropy_min < hnorm < cfg.range_entropy_max
        and adx_value < cfg.noise_adx_max
    ):
        regime, permission, multiplier = "RANGE", "REDUCE_MEAN_REVERSION", 0.5
    else:
        regime, permission, multiplier = "TRANSITION", "REDUCE_TRANSITION", 0.5

    return RegimeResult(
        hnorm=hnorm,
        adx=adx_value,
        persistence_pct=persistence,
        vol_ratio=vol_ratio,
        regime=regime,
        permission=permission,
        multiplier=multiplier,
        model_version=cfg.model_version,
        entropy_bits=entropy_bits,
        sigma=sigma,
        state_counts=counts,
        ema_slope=slope,
        reason="ZERO_SIGMA" if zero_sigma else None,
    )


_PERMISSION_TEXT = {
    "STAND_ASIDE_BREAKOUT": "Stand Aside breakout",
    "TRADE_WITH_SLOPE": "Trade with slope",
    "REDUCE_MEAN_REVERSION": "Reduce mean reversion",
    "REDUCE_TRANSITION": "Reduce transition",
}


def format_brief_line(symbol: str, result: RegimeResult) -> str:
    """Format a concise human-readable MacroLync regime brief."""
    if not symbol or not symbol.strip():
        raise ValueError("symbol must be non-empty")
    regime = result.regime.title()
    permission_text = _PERMISSION_TEXT[result.permission]
    return (
        f"{symbol} Regime: {regime} | Entropy {result.hnorm:.2f} "
        f"{result.entropy_label} | ADX {result.adx:.0f} | "
        f"Permission: {permission_text}"
    )


def to_ledger_row(date_str: str, symbol: str, result: RegimeResult) -> dict[str, object]:
    """Return the immutable, versioned v1 ledger payload."""
    if not date_str or not date_str.strip():
        raise ValueError("date_str must be non-empty")
    if not symbol or not symbol.strip():
        raise ValueError("symbol must be non-empty")
    return {
        "date": date_str,
        "symbol": symbol,
        "hnorm": result.hnorm,
        "adx": result.adx,
        "persistence_pct": result.persistence_pct,
        "vol_ratio": result.vol_ratio,
        "regime": result.regime,
        "permission": result.permission,
        "multiplier": result.multiplier,
        "model_version": result.model_version,
    }


def badge_color(regime: str | RegimeResult) -> str:
    """Map regime to a semantic UI badge color name."""
    name = regime.regime if isinstance(regime, RegimeResult) else str(regime)
    colors: Mapping[str, str] = {
        "TREND": "green",
        "RANGE": "amber",
        "TRANSITION": "amber",
        "NOISE": "red",
    }
    try:
        return colors[name.upper()]
    except KeyError as exc:
        raise ValueError(f"unknown regime: {name}") from exc
