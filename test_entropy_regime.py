"""Unit and optional MT5 CSV parity tests for entropy_regime.py."""
from __future__ import annotations

import csv
import math
import os
import tempfile
import unittest
from pathlib import Path

from entropy_regime import (
    RegimeConfig,
    calculate_adx,
    kaufman_efficiency_ratio,
    to_diagnostic_row,
    _discretize_return,
    badge_color,
    entropy_regime,
    format_brief_line,
    to_ledger_row,
)


def deterministic_random_like_closes(count: int = 201) -> list[float]:
    """Deterministic pseudo-random-like prices without external dependencies."""
    closes = [1.10000]
    # Irrational-looking fixed cycle with both signs and varied magnitudes.
    shocks = (0.0017, -0.0021, 0.0008, -0.0013, 0.0024, -0.0006, 0.0011,
              -0.0018, 0.0003, 0.0020, -0.0025, 0.0014, -0.0009, 0.0005,
              -0.0011, 0.0022, -0.0004, 0.0016, -0.0020, 0.0007, -0.0015)
    for index in range(count - 1):
        shock = shocks[(index * 7 + index // 3) % len(shocks)]
        closes.append(closes[-1] * math.exp(shock))
    return closes


def monotonic_trend_closes(count: int = 201) -> list[float]:
    closes = [1.0]
    for index in range(count - 1):
        # Positive, gently varying returns: non-zero sigma, all positive signs.
        increment = 0.001 + (index % 9) * 0.000013
        closes.append(closes[-1] * math.exp(increment))
    return closes


def load_mt5_parity_fixture(path: str | Path) -> tuple[list[float], float]:
    """Load CSV columns 'close' and 'hnorm_mql5'.

    Export one row per close (201 rows for the default 200-return window).
    Repeat the MQL5 Hnorm value on every row, or populate it on the final row.
    """
    closes: list[float] = []
    mql5_values: list[float] = []
    with open(path, "r", newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames or not {"close", "hnorm_mql5"}.issubset(reader.fieldnames):
            raise ValueError("CSV must contain close and hnorm_mql5 columns")
        for row in reader:
            close_text = (row.get("close") or "").strip()
            if close_text:
                closes.append(float(close_text))
            expected_text = (row.get("hnorm_mql5") or "").strip()
            if expected_text:
                mql5_values.append(float(expected_text))
    if not mql5_values:
        raise ValueError("CSV must contain at least one hnorm_mql5 value")
    if any(not math.isfinite(value) for value in mql5_values):
        raise ValueError("hnorm_mql5 must be finite")
    if max(mql5_values) - min(mql5_values) > 1e-12:
        raise ValueError("hnorm_mql5 must be constant across the fixture")
    return closes, mql5_values[-1]


def assert_mt5_hnorm_parity(
    csv_path: str | Path, *, tolerance: float = 0.01, config: RegimeConfig | None = None
) -> float:
    """Assert Python/MQL5 Hnorm parity for an MT5-exported CSV fixture."""
    closes, expected = load_mt5_parity_fixture(csv_path)
    actual = entropy_regime(
        closes, adx=20.0, ema_slope=0.0, atr_14=1.0, atr_100_avg=1.0,
        config=config,
    ).hnorm
    difference = abs(actual - expected)
    if difference >= tolerance:
        raise AssertionError(
            f"Hnorm parity failed: Python={actual:.12f}, MQL5={expected:.12f}, "
            f"difference={difference:.12f}, tolerance={tolerance:.12f}"
        )
    return difference


class EntropyRegimeTests(unittest.TestCase):
    def test_deterministic_random_like_series_has_high_entropy(self) -> None:
        result = entropy_regime(
            deterministic_random_like_closes(), 17.0, 0.0001, 1.0, 1.0
        )
        self.assertGreater(result.hnorm, 0.85)
        self.assertEqual(result.regime, "NOISE")

    def test_clean_monotonic_trend_has_low_entropy_and_full_persistence(self) -> None:
        result = entropy_regime(
            monotonic_trend_closes(), 30.0, 0.001, 1.0, 1.0
        )
        self.assertLessEqual(result.hnorm, 0.70)
        self.assertAlmostEqual(result.persistence_pct, 100.0)
        self.assertEqual(result.regime, "TREND")
        self.assertEqual(result.permission, "TRADE_WITH_SLOPE")

    def test_zero_sigma_is_noise_with_exactly_one_normalized_entropy(self) -> None:
        closes = [1.0] * 201
        result = entropy_regime(closes, 40.0, 0.1, 1.0, 1.0)
        self.assertEqual(result.sigma, 0.0)
        self.assertEqual(result.hnorm, 1.0)
        self.assertEqual(result.reason, "ZERO_SIGMA")
        self.assertEqual(result.regime, "NOISE")
        self.assertEqual(result.multiplier, 0.0)

    def test_near_zero_sigma_uses_frozen_tolerance(self) -> None:
        closes = [1.0]
        for _ in range(200):
            closes.append(closes[-1] * math.exp(1e-13))
        result = entropy_regime(closes, 30.0, 1.0, 1.0, 1.0)
        self.assertLessEqual(result.sigma, 1e-12)
        self.assertEqual(result.hnorm, 1.0)
        self.assertEqual(result.reason, "ZERO_SIGMA")
        self.assertEqual(result.regime, "NOISE")

    def test_nonpositive_atr_average_returns_zero_volatility_ratio(self) -> None:
        result = entropy_regime(monotonic_trend_closes(), 30.0, 1.0, 1.0, 0.0)
        self.assertEqual(result.vol_ratio, 0.0)

    def test_discretization_threshold_boundaries(self) -> None:
        sigma = 2.0
        self.assertEqual(_discretize_return(-2.0000001, sigma), 0)
        self.assertEqual(_discretize_return(-2.0, sigma), 1)
        self.assertEqual(_discretize_return(-0.5000001, sigma), 1)
        self.assertEqual(_discretize_return(-0.5, sigma), 2)
        self.assertEqual(_discretize_return(0.5, sigma), 2)
        self.assertEqual(_discretize_return(0.5000001, sigma), 3)
        self.assertEqual(_discretize_return(2.0, sigma), 3)
        self.assertEqual(_discretize_return(2.0000001, sigma), 4)

    def test_classification_entropy_threshold_is_inclusive_for_noise(self) -> None:
        closes = deterministic_random_like_closes()
        baseline = entropy_regime(closes, 17.0, 0.0, 1.0, 1.0)
        cfg = RegimeConfig(noise_entropy=baseline.hnorm)
        result = entropy_regime(closes, 17.0, 0.0, 1.0, 1.0, config=cfg)
        self.assertAlmostEqual(result.hnorm, cfg.noise_entropy)
        self.assertEqual(result.regime, "NOISE")

    def test_classification_entropy_range_edges_are_exclusive(self) -> None:
        closes = deterministic_random_like_closes()
        baseline = entropy_regime(closes, 19.0, 0.0, 1.0, 1.0)
        # At the lower RANGE boundary the rule is strict (> 0.70-equivalent).
        lower_cfg = RegimeConfig(
            trend_entropy_max=0.0,
            range_entropy_min=baseline.hnorm,
            range_entropy_max=0.99,
            noise_entropy=1.0,
        )
        lower = entropy_regime(closes, 19.0, 0.0, 1.0, 1.0, config=lower_cfg)
        self.assertEqual(lower.regime, "TRANSITION")
        # At the upper RANGE boundary, NOISE's inclusive threshold wins.
        upper_cfg = RegimeConfig(
            trend_entropy_max=0.0,
            range_entropy_min=0.0,
            range_entropy_max=baseline.hnorm,
            noise_entropy=baseline.hnorm,
        )
        upper = entropy_regime(closes, 19.0, 0.0, 1.0, 1.0, config=upper_cfg)
        self.assertEqual(upper.regime, "NOISE")

    def test_trend_adx_and_persistence_thresholds_are_inclusive(self) -> None:
        closes = [1.0]
        for index in range(200):
            # Exactly 120 positive and 80 negative returns: 60% persistence.
            change = 0.001 if index < 120 else -0.001
            closes.append(closes[-1] * math.exp(change))
        baseline = entropy_regime(closes, 25.0, 1.0, 1.0, 1.0)
        cfg = RegimeConfig(
            trend_entropy_max=baseline.hnorm,
            range_entropy_min=baseline.hnorm,
            range_entropy_max=0.99,
            noise_entropy=1.0,
        )
        result = entropy_regime(closes, 25.0, 1.0, 1.0, 1.0, config=cfg)
        self.assertAlmostEqual(result.persistence_pct, 60.0)
        self.assertEqual(result.regime, "TREND")

    def test_population_standard_deviation_and_lookback_window(self) -> None:
        result = entropy_regime(monotonic_trend_closes(202), 30, 1, 1, 1)
        self.assertEqual(sum(result.state_counts), 200)
        self.assertGreater(result.sigma, 0)

    def test_volatility_noise_override(self) -> None:
        # A 2x ATR ratio with ADX below 20 forces NOISE unless entropy already does.
        result = entropy_regime(deterministic_random_like_closes(), 19, 0, 2, 1)
        self.assertEqual(result.regime, "NOISE")
        self.assertEqual(result.vol_ratio, 2.0)

    def test_zero_ema_slope_has_zero_persistence(self) -> None:
        result = entropy_regime(monotonic_trend_closes(), 30, 0, 1, 1)
        self.assertEqual(result.persistence_pct, 0.0)

    def test_brief_line_and_ledger_schema(self) -> None:
        result = entropy_regime([1.0] * 201, 17.2, 0.0, 1, 1)
        self.assertEqual(
            format_brief_line("EURUSD", result),
            "EURUSD Regime: Noise | Entropy 1.00 High | ADX 17 | "
            "Permission: Stand Aside breakout",
        )
        row = to_ledger_row("2026-12-23", "EURUSD", result)
        self.assertEqual(
            list(row),
            ["date", "symbol", "hnorm", "adx", "persistence_pct", "vol_ratio",
             "regime", "permission", "multiplier", "model_version"],
        )
        self.assertEqual(row["model_version"], "v1.1")

    def test_ledger_rows_are_separate_append_payloads(self) -> None:
        result = entropy_regime(monotonic_trend_closes(), 30.0, 1.0, 1.0, 1.0)
        first = to_ledger_row("2026-12-23", "EURUSD", result)
        second = to_ledger_row("2026-12-24", "EURUSD", result)
        self.assertIsNot(first, second)
        self.assertEqual(first["date"], "2026-12-23")
        self.assertEqual(second["date"], "2026-12-24")
        self.assertEqual(first["model_version"], "v1.1")
        self.assertEqual(
            set(first),
            {"date", "symbol", "hnorm", "adx", "persistence_pct", "vol_ratio",
             "regime", "permission", "multiplier", "model_version"},
        )
        first["hnorm"] = -1.0
        self.assertNotEqual(second["hnorm"], -1.0)
        self.assertGreaterEqual(result.hnorm, 0.0)

    def test_efficiency_ratio_distinguishes_straight_and_choppy_paths(self) -> None:
        straight = [1.0 + 0.01 * index for index in range(21)]
        choppy = [1.0]
        for index in range(20):
            choppy.append(choppy[-1] + (0.01 if index % 2 == 0 else -0.009))
        self.assertAlmostEqual(kaufman_efficiency_ratio(straight, 20), 1.0)
        self.assertLess(kaufman_efficiency_ratio(choppy, 20), 0.1)

    def test_efficiency_ratio_is_diagnostic_only(self) -> None:
        closes = monotonic_trend_closes()
        result = entropy_regime(closes, 30.0, 1.0, 1.0, 1.0)
        self.assertEqual(result.regime, "TREND")
        self.assertGreater(result.efficiency_ratio, 0.9)
        ledger = to_ledger_row("2026-12-23", "EURUSD", result)
        diagnostic = to_diagnostic_row("2026-12-23", "EURUSD", result)
        self.assertNotIn("efficiency_ratio", ledger)
        self.assertAlmostEqual(diagnostic["efficiency_ratio"], result.efficiency_ratio)
        self.assertEqual(diagnostic["adx_method"], "CALLER_SUPPLIED")

    def test_wilder_adx_helper_returns_value_and_provenance(self) -> None:
        highs, lows, closes = [], [], []
        for index in range(80):
            close = 1.0 + index * 0.002
            closes.append(close)
            highs.append(close + 0.001)
            lows.append(close - 0.001)
        adx = calculate_adx(highs, lows, closes, period=14)
        self.assertGreaterEqual(adx.value, 0.0)
        self.assertLessEqual(adx.value, 100.0)
        self.assertEqual(adx.period, 14)
        self.assertEqual(adx.method, "WILDER")
        result = entropy_regime(monotonic_trend_closes(), adx, 1.0, 1.0, 1.0)
        self.assertEqual(result.adx_method, "WILDER")
        self.assertEqual(result.adx_period, 14)

    def test_wilder_adx_rejects_misaligned_or_insufficient_ohlc(self) -> None:
        with self.assertRaises(ValueError):
            calculate_adx([2.0] * 20, [1.0] * 19, [1.5] * 20)
        with self.assertRaises(ValueError):
            calculate_adx([2.0] * 20, [1.0] * 20, [1.5] * 20)

    def test_badge_colors(self) -> None:
        self.assertEqual(badge_color("TREND"), "green")
        self.assertEqual(badge_color("RANGE"), "amber")
        self.assertEqual(badge_color("TRANSITION"), "amber")
        self.assertEqual(badge_color("NOISE"), "red")

    def test_mt5_csv_fixture_loader_and_parity_assertion(self) -> None:
        closes = monotonic_trend_closes()
        expected = entropy_regime(closes, 30, 0.1, 1, 1).hnorm
        with tempfile.TemporaryDirectory() as directory:
            fixture = Path(directory) / "mt5_export.csv"
            with fixture.open("w", newline="", encoding="utf-8") as handle:
                writer = csv.writer(handle)
                writer.writerow(["close", "hnorm_mql5"])
                for close in closes:
                    writer.writerow([f"{close:.15g}", f"{expected:.15g}"])
            difference = assert_mt5_hnorm_parity(fixture)
            self.assertLess(difference, 0.01)

    def test_optional_real_mt5_fixture_from_environment(self) -> None:
        fixture = os.getenv("MT5_ENTROPY_FIXTURE")
        if fixture:
            difference = assert_mt5_hnorm_parity(fixture)
            self.assertLess(difference, 0.01)


if __name__ == "__main__":
    unittest.main()
