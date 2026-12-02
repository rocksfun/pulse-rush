#!/usr/bin/env python3
"""
PULSE RUSH — 90-Day Cohort Unit-Economics & Sensitivity Model.

Pure Python 3 standard-library implementation reproducing:
  - Daily paid/seeded intake schedules (Conservative, Base $1M Target, Upside)
  - Viral offspring propagation (55% D+1 / 30% D+2 / 15% D+3)
  - Piecewise log-linear retention interpolation across (D0=100%, D1, D7, D30) extrapolated to D89
  - DAU-level Ad revenue + User-level cumulative Cohort IAP revenue
  - Exact SKU mix pricing ($4.99-$9.99 -> $7.4900 Base AOV)
  - Gross-to-Net reconciliation across:
      1) Web-Direct Stripe Checkout (2.9% + $0.30/tx -> 6.91% at $7.49 AOV)
      2) Multi-Channel Blended Stress Test (60% Web Stripe + 25% Store 15% + 15% TMA Stars 35% -> 13.14%)
      3) Survey 2 Historical 4.5% IAP Fee Sensitivity Reference
  - 5x3 Sensitivity Matrix (K in [0.50..1.00] x monetization_mult in [0.7, 1.0, 1.3])
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass, replace
import json
import math
import sys
from typing import Dict, Iterable, List, Sequence, Tuple


SIM_DAYS = 90
VIRAL_WEIGHTS: Tuple[Tuple[int, float], ...] = ((1, 0.55), (2, 0.30), (3, 0.15))
SENSITIVITY_K_VALUES: Tuple[float, ...] = (0.50, 0.70, 0.80, 0.90, 1.00)
SENSITIVITY_MULTS: Tuple[float, ...] = (0.7, 1.0, 1.3)
SURVEY2_REF_IAP_FEE = 0.045


@dataclass(frozen=True)
class SkuSpec:
    sku_id: str
    label: str
    price: float
    base_weight: float
    conservative_weight: float
    upside_weight: float


CANONICAL_SKUS: Tuple[SkuSpec, ...] = (
    SkuSpec("ad_free_pass", "Ad-Free Pass", 4.99, 0.25, 0.50, 0.10),
    SkuSpec("rival_pro_bundle", "Rival Pro Bundle", 7.99, 0.25, 0.00, 0.50),
    SkuSpec("season_pass", "Season Pass", 9.99, 0.35, 0.20, 0.30),
    SkuSpec("revive_tokens_15", "Revive Tokens (15x)", 4.99, 0.15, 0.30, 0.10),
)


@dataclass(frozen=True)
class ScenarioParams:
    key: str
    name: str
    intake: Tuple[int, ...]
    cpi: float
    k_factor: float
    d1: float
    d7: float
    d30: float
    rv_ecpm: float
    rv_imp: float
    int_ecpm: float
    int_imp: float
    iap_conv: float
    iap_aov: float
    survey2_active_dau_mult: float


@dataclass(frozen=True)
class ScenarioResult:
    key: str
    name: str
    mode: str
    active_dau_mult: float
    total_intake: int
    cpi: float
    ua_spend: float
    k_factor: float
    total_users: float
    viral_multiplier: float
    avg_dau: float
    peak_dau: float
    total_dau_days: float
    ad_arpdau: float
    blended_arpdau: float
    ad_rev: float
    iap_conv: float
    iap_aov: float
    iap_rev: float
    gross_rev: float
    stripe_fee_rate: float
    stripe_fee_amt: float
    net_web_stripe: float
    post_ua_web_stripe: float
    blended_fee_rate: float
    blended_fee_amt: float
    net_multi_channel: float
    post_ua_multi_channel: float
    survey2_ref_fee_rate: float
    survey2_ref_fee_amt: float
    net_survey2_ref: float
    post_ua_survey2_ref: float
    ltv_gross_per_paid: float
    ltv_cac_gross: float
    ltv_cac_net_stripe: float


def get_scenarios() -> Tuple[ScenarioParams, ...]:
    return (
        ScenarioParams(
            key="conservative",
            name="Conservative (Web-Only)",
            intake=tuple([1722] * SIM_DAYS),
            cpi=0.032,
            k_factor=0.45,
            d1=0.27,
            d7=0.06,
            d30=0.015,
            rv_ecpm=10.0,
            rv_imp=1.2,
            int_ecpm=5.0,
            int_imp=1.4,
            iap_conv=0.008,
            iap_aov=5.99,
            survey2_active_dau_mult=0.83710,
        ),
        ScenarioParams(
            key="base",
            name="Base ($1M Target Path)",
            intake=tuple(1800 + 275 * d for d in range(SIM_DAYS)),
            cpi=0.22,
            k_factor=0.80,
            d1=0.35,
            d7=0.12,
            d30=0.035,
            rv_ecpm=15.0,
            rv_imp=1.5,
            int_ecpm=7.0,
            int_imp=1.8,
            iap_conv=0.015,
            iap_aov=7.49,
            survey2_active_dau_mult=0.794827,
        ),
        ScenarioParams(
            key="upside",
            name="Upside (Viral Breakout)",
            intake=tuple([1800] * 30 + [3000] * 60),
            cpi=0.16,
            k_factor=1.02,
            d1=0.38,
            d7=0.14,
            d30=0.045,
            rv_ecpm=16.0,
            rv_imp=1.6,
            int_ecpm=7.5,
            int_imp=2.0,
            iap_conv=0.018,
            iap_aov=7.99,
            survey2_active_dau_mult=0.791193,
        ),
    )


def validate_weights(weights: Iterable[float], label: str = "weights") -> float:
    """Validate that all weights are non-negative and sum to 1.0 within 1e-6."""
    w_list = list(weights)
    if len(w_list) == 0:
        raise ValueError(f"{label} must not be empty")
    if any(w < 0.0 or not math.isfinite(w) for w in w_list):
        raise ValueError(f"{label} must be finite and non-negative: {w_list}")
    total = sum(w_list)
    if abs(total - 1.0) > 1e-6:
        raise ValueError(f"{label} must sum to 1.0 (got {total})")
    return total


def stripe_fee_rate(aov: float) -> float:
    """Exact Stripe US domestic card fee rate: (2.9% * AOV + $0.30) / AOV."""
    if not math.isfinite(aov) or aov <= 0.0:
        raise ValueError(f"aov must be > 0 (got {aov})")
    return (0.029 * aov + 0.30) / aov


def blended_multichannel_fee_rate(aov: float) -> float:
    """
    Week 2+ Hybrid Channel Stress Test:
      60% Web Stripe Checkout (2.9% + $0.30/tx)
      25% Apple/Google Small Business Program (15.0%)
      15% Telegram Stars retail spread (35.0%)
    """
    if not math.isfinite(aov) or aov <= 0.0:
        raise ValueError(f"aov must be > 0 (got {aov})")
    return 0.60 * stripe_fee_rate(aov) + 0.25 * 0.15 + 0.15 * 0.35


def build_retention_curve(d1: float, d7: float, d30: float, days: int = SIM_DAYS) -> List[float]:
    """Piecewise log-linear retention interpolation across (D0=1.0, D1, D7, D30) extrapolated to D89."""
    if isinstance(days, bool) or not isinstance(days, int) or days < 1:
        raise ValueError(f"days must be an integer >= 1 (got {days})")
    if not (1.0 >= d1 >= d7 >= d30 > 0.0):
        raise ValueError(f"Retention anchors must be strictly positive and non-increasing: {(d1, d7, d30)}")
    ret = [0.0] * days
    ret[0] = 1.0
    if days > 1:
        ret[1] = d1
    log_d1 = math.log(d1)
    log_d7 = math.log(d7)
    log_d30 = math.log(d30)
    log_7 = math.log(7.0)
    log_30_minus_7 = math.log(30.0) - log_7
    for t in range(2, min(7, days)):
        ret[t] = math.exp(log_d1 + (math.log(float(t)) / log_7) * (log_d7 - log_d1))
    if days > 7:
        ret[7] = d7
    for t in range(8, days):
        ret[t] = math.exp(log_d7 + ((math.log(float(t)) - log_7) / log_30_minus_7) * (log_d30 - log_d7))
    return ret


def simulate_cohort(
    intake: Sequence[int],
    k_factor: float,
    retention: Sequence[float],
    active_dau_mult: float = 1.0,
    viral_weights: Tuple[Tuple[int, float], ...] = VIRAL_WEIGHTS,
) -> Tuple[List[float], List[float]]:
    """Simulate daily cohorts with 55%/30%/15% viral offspring and resulting DAU."""
    days = len(intake)
    if days == 0:
        raise ValueError("intake must not be empty")
    if any(x < 0 for x in intake):
        raise ValueError("intake entries must be non-negative")
    if not math.isfinite(k_factor) or k_factor < 0.0:
        raise ValueError(f"k_factor must be >= 0 (got {k_factor})")
    if not math.isfinite(active_dau_mult) or active_dau_mult <= 0.0:
        raise ValueError(f"active_dau_mult must be > 0 (got {active_dau_mult})")
    if len(retention) < days:
        raise ValueError(f"retention length ({len(retention)}) must be >= intake length ({days})")
    if any(r <= 0.0 or r > 1.0 or not math.isfinite(r) for r in retention[:days]):
        raise ValueError("retention values must be in (0.0, 1.0]")
    if any(offset < 1 for offset, _ in viral_weights):
        raise ValueError(f"viral_weights offsets must be >= 1: {viral_weights}")
    validate_weights([w for _, w in viral_weights], label="viral_weights")

    cohorts = [0.0] * days
    dau = [0.0] * days
    for d in range(days):
        cohorts[d] += float(intake[d])
        for offset, weight in viral_weights:
            if d + offset < days:
                cohorts[d + offset] += cohorts[d] * k_factor * weight
        cohort_size = cohorts[d]
        for age in range(days - d):
            dau[d + age] += cohort_size * retention[age] * active_dau_mult
    return cohorts, dau


def _validate_scenario_params(params: ScenarioParams, mode: str, iap_fee: float) -> float:
    if mode not in ("survey2", "pure"):
        raise ValueError(f"Unsupported mode: {mode}")
    if len(params.intake) == 0 or any(x < 0 for x in params.intake):
        raise ValueError("params.intake must be non-empty and contain only non-negative values")
    if sum(params.intake) <= 0:
        raise ValueError("sum(params.intake) must be > 0")
    if not math.isfinite(params.cpi) or params.cpi <= 0.0:
        raise ValueError(f"cpi must be > 0 (got {params.cpi})")
    if not math.isfinite(params.k_factor) or params.k_factor < 0.0:
        raise ValueError(f"k_factor must be >= 0 (got {params.k_factor})")
    if not math.isfinite(params.iap_conv) or params.iap_conv < 0.0:
        raise ValueError(f"iap_conv must be >= 0 (got {params.iap_conv})")
    if not math.isfinite(params.iap_aov) or params.iap_aov <= 0.0:
        raise ValueError(f"iap_aov must be > 0 (got {params.iap_aov})")
    if not math.isfinite(params.rv_ecpm) or params.rv_ecpm < 0.0:
        raise ValueError(f"rv_ecpm must be >= 0 (got {params.rv_ecpm})")
    if not math.isfinite(params.rv_imp) or params.rv_imp < 0.0:
        raise ValueError(f"rv_imp must be >= 0 (got {params.rv_imp})")
    if not math.isfinite(params.int_ecpm) or params.int_ecpm < 0.0:
        raise ValueError(f"int_ecpm must be >= 0 (got {params.int_ecpm})")
    if not math.isfinite(params.int_imp) or params.int_imp < 0.0:
        raise ValueError(f"int_imp must be >= 0 (got {params.int_imp})")
    if not math.isfinite(iap_fee) or not (0.0 <= iap_fee < 1.0):
        raise ValueError(f"iap_fee must satisfy 0.0 <= iap_fee < 1.0 (got {iap_fee})")
    active_dau_mult = params.survey2_active_dau_mult if mode == "survey2" else 1.0
    if not math.isfinite(active_dau_mult) or active_dau_mult <= 0.0:
        raise ValueError(f"active_dau_mult must be > 0 (got {active_dau_mult})")
    return active_dau_mult


def evaluate_scenario(
    params: ScenarioParams,
    mode: str,
    iap_fee: float = SURVEY2_REF_IAP_FEE,
) -> ScenarioResult:
    active_dau_mult = _validate_scenario_params(params, mode, iap_fee)
    retention = build_retention_curve(params.d1, params.d7, params.d30, len(params.intake))
    cohorts, dau = simulate_cohort(params.intake, params.k_factor, retention, active_dau_mult)

    total_intake = sum(params.intake)
    ua_spend = total_intake * params.cpi
    total_users = math.fsum(cohorts)
    viral_multiplier = total_users / total_intake
    total_dau_days = math.fsum(dau)
    if total_dau_days <= 0.0:
        raise ValueError("total_dau_days must be > 0")
    avg_dau = total_dau_days / len(params.intake)
    peak_dau = max(dau)

    ad_arpdau = (params.rv_ecpm / 1000.0) * params.rv_imp + (params.int_ecpm / 1000.0) * params.int_imp
    ad_rev = total_dau_days * ad_arpdau
    iap_rev = total_users * params.iap_conv * params.iap_aov
    gross_rev = ad_rev + iap_rev
    blended_arpdau = gross_rev / total_dau_days

    s_rate = stripe_fee_rate(params.iap_aov)
    s_amt = iap_rev * s_rate
    net_stripe = ad_rev + (iap_rev - s_amt)
    post_ua_stripe = net_stripe - ua_spend

    b_rate = blended_multichannel_fee_rate(params.iap_aov)
    b_amt = iap_rev * b_rate
    net_blend = ad_rev + (iap_rev - b_amt)
    post_ua_blend = net_blend - ua_spend

    ref_amt = iap_rev * iap_fee
    net_ref = ad_rev + (iap_rev - ref_amt)
    post_ua_ref = net_ref - ua_spend

    ltv_gross = gross_rev / total_intake
    ltv_cac_gross = ltv_gross / params.cpi
    ltv_cac_net_stripe = (net_stripe / total_intake) / params.cpi

    return ScenarioResult(
        key=params.key,
        name=params.name,
        mode=mode,
        active_dau_mult=active_dau_mult,
        total_intake=total_intake,
        cpi=params.cpi,
        ua_spend=ua_spend,
        k_factor=params.k_factor,
        total_users=total_users,
        viral_multiplier=viral_multiplier,
        avg_dau=avg_dau,
        peak_dau=peak_dau,
        total_dau_days=total_dau_days,
        ad_arpdau=ad_arpdau,
        blended_arpdau=blended_arpdau,
        ad_rev=ad_rev,
        iap_conv=params.iap_conv,
        iap_aov=params.iap_aov,
        iap_rev=iap_rev,
        gross_rev=gross_rev,
        stripe_fee_rate=s_rate,
        stripe_fee_amt=s_amt,
        net_web_stripe=net_stripe,
        post_ua_web_stripe=post_ua_stripe,
        blended_fee_rate=b_rate,
        blended_fee_amt=b_amt,
        net_multi_channel=net_blend,
        post_ua_multi_channel=post_ua_blend,
        survey2_ref_fee_rate=iap_fee,
        survey2_ref_fee_amt=ref_amt,
        net_survey2_ref=net_ref,
        post_ua_survey2_ref=post_ua_ref,
        ltv_gross_per_paid=ltv_gross,
        ltv_cac_gross=ltv_cac_gross,
        ltv_cac_net_stripe=ltv_cac_net_stripe,
    )


def run_sensitivity_matrix(
    mode: str,
    k_values: Sequence[float] = SENSITIVITY_K_VALUES,
    mults: Sequence[float] = SENSITIVITY_MULTS,
) -> List[Dict[str, object]]:
    if mode not in ("survey2", "pure"):
        raise ValueError(f"Unsupported mode: {mode}")
    if len(k_values) == 0 or any(not math.isfinite(k) or k < 0.0 for k in k_values):
        raise ValueError(f"k_values must be non-empty and >= 0 (got {k_values})")
    if len(mults) == 0 or any(not math.isfinite(m) or m < 0.0 for m in mults):
        raise ValueError(f"monetization multipliers must be non-empty and >= 0 (got {mults})")

    base = [s for s in get_scenarios() if s.key == "base"][0]
    active_dau_mult = _validate_scenario_params(base, mode, SURVEY2_REF_IAP_FEE)
    retention = build_retention_curve(base.d1, base.d7, base.d30, len(base.intake))
    ad_arpdau = (base.rv_ecpm / 1000.0) * base.rv_imp + (base.int_ecpm / 1000.0) * base.int_imp

    rows: List[Dict[str, object]] = []
    for k in k_values:
        cohorts, dau = simulate_cohort(base.intake, k, retention, active_dau_mult)
        total_users = math.fsum(cohorts)
        total_dau_days = math.fsum(dau)
        base_gross = total_dau_days * ad_arpdau + total_users * base.iap_conv * base.iap_aov
        gross_by_mult = {f"{m:.1f}x": base_gross * m for m in mults}
        row: Dict[str, object] = {
            "k_factor": k,
            "total_users": total_users,
            "viral_multiplier": total_users / sum(base.intake),
        }
        if tuple(mults) == SENSITIVITY_MULTS:
            row["gross_0_7x"] = gross_by_mult["0.7x"]
            row["gross_1_0x"] = gross_by_mult["1.0x"]
            row["gross_1_3x"] = gross_by_mult["1.3x"]
        else:
            row["gross_by_mult"] = gross_by_mult
        rows.append(row)
    return rows


def compute_timing_diagnostics(params: ScenarioParams, mode: str) -> Dict[str, float]:
    """
    Compute dynamically:
      1) Cohort arrival concentration in Days 60-89 and Days 83-89
      2) Full-cohort 90d LTV IAP vs DAU-weighted in-window [0..89] realized IAP
      3) D0-D3 unit ROAS diagnostics per $CPI paid user (viral offspring, DAU-days,
         Ad rev, required D0-D3 net IAP for ROAS >= 1.0x, and DAU-weighted D0-D3 ROAS)
    """
    active_dau_mult = _validate_scenario_params(params, mode, SURVEY2_REF_IAP_FEE)
    days = len(params.intake)
    retention = build_retention_curve(params.d1, params.d7, params.d30, days)
    cohorts, dau = simulate_cohort(params.intake, params.k_factor, retention, active_dau_mult)
    res = evaluate_scenario(params, mode)

    total_users = math.fsum(cohorts)
    d60_start = min(60, days)
    d83_start = min(83, days)
    d60_89_users = math.fsum(cohorts[d60_start:days])
    d83_89_users = math.fsum(cohorts[d83_start:days])
    d89_users = cohorts[-1]

    full_lifecycle_dau_per_user = math.fsum(retention) * active_dau_mult
    in_window_dau_weighted_iap = res.iap_rev * (math.fsum(dau) / (total_users * full_lifecycle_dau_per_user))
    trailing_d90_120_iap = res.iap_rev - in_window_dau_weighted_iap
    in_window_dau_weighted_gross = res.ad_rev + in_window_dau_weighted_iap

    d0_d3_days = min(4, days)
    unit_intake = (1,) + (0,) * (d0_d3_days - 1)
    unit_cohorts, unit_dau = simulate_cohort(unit_intake, params.k_factor, retention[:d0_d3_days], active_dau_mult)
    d0_d3_users = sum(unit_cohorts)
    d0_d3_dau_days = sum(unit_dau)
    d0_d3_ad_rev = d0_d3_dau_days * res.ad_arpdau
    cohort_90d_net_iap = d0_d3_users * params.iap_conv * params.iap_aov * (1.0 - res.stripe_fee_rate)
    required_d0_d3_net_iap = max(0.0, params.cpi - d0_d3_ad_rev)
    required_d0_d3_iap_share = required_d0_d3_net_iap / cohort_90d_net_iap if cohort_90d_net_iap > 0.0 else 0.0
    dau_weighted_d0_d3_net_iap = cohort_90d_net_iap * (
        d0_d3_dau_days / (d0_d3_users * full_lifecycle_dau_per_user)
    )
    dau_weighted_d0_d3_roas = (d0_d3_ad_rev + dau_weighted_d0_d3_net_iap) / params.cpi

    return {
        "d60_89_users": d60_89_users,
        "d60_89_share": d60_89_users / total_users,
        "d83_89_users": d83_89_users,
        "d83_89_share": d83_89_users / total_users,
        "d89_users": d89_users,
        "full_lifecycle_dau_per_user": full_lifecycle_dau_per_user,
        "full_cohort_iap_rev": res.iap_rev,
        "in_window_dau_weighted_iap": in_window_dau_weighted_iap,
        "trailing_d90_120_iap": trailing_d90_120_iap,
        "full_cohort_gross_rev": res.gross_rev,
        "in_window_dau_weighted_gross": in_window_dau_weighted_gross,
        "d0_d3_users": d0_d3_users,
        "d0_d3_dau_days": d0_d3_dau_days,
        "d0_d3_ad_rev": d0_d3_ad_rev,
        "d0_d3_ad_cpi_share": d0_d3_ad_rev / params.cpi,
        "cohort_90d_net_iap_per_paid": cohort_90d_net_iap,
        "required_d0_d3_net_iap": required_d0_d3_net_iap,
        "required_d0_d3_iap_share": required_d0_d3_iap_share,
        "dau_weighted_d0_d3_net_iap": dau_weighted_d0_d3_net_iap,
        "dau_weighted_d0_d3_roas": dau_weighted_d0_d3_roas,
    }


def compute_working_capital_trough(params: ScenarioParams, mode: str) -> Dict[str, float | int]:
    """
    Simulate daily cumulative cashflow under 30-day retention-weighted IAP accrual and payout lags:
      - Stripe Checkout: 7-day initial hold, then 5-day rolling settlement (Days 0-2 settle on Day 7; d>7 settles d-5)
      - AdSense H5: monthly settlement (~25th next month: Month 1 [0..29] on Day 54, Month 2 [30..59] on Day 84)
      - Apple/Google Store (25% in Multi-Channel, 15% fee): 45 days post-month-end (Month 1 [0..29] on Day 74)
      - Telegram Stars (15% in Multi-Channel, 35% fee): 21-day rolling hold (d>=21 settles d-21)
    """
    active_dau_mult = _validate_scenario_params(params, mode, SURVEY2_REF_IAP_FEE)
    days = len(params.intake)
    retention = build_retention_curve(params.d1, params.d7, params.d30, days)
    cohorts, dau = simulate_cohort(params.intake, params.k_factor, retention, active_dau_mult)
    ad_arpdau = (params.rv_ecpm / 1000.0) * params.rv_imp + (params.int_ecpm / 1000.0) * params.int_imp

    iap_window = min(30, days)
    ret_window_sum = sum(retention[:iap_window])
    daily_iap_gross = [0.0] * days
    for d in range(days):
        cohort_iap = cohorts[d] * params.iap_conv * params.iap_aov
        for age in range(min(iap_window, days - d)):
            daily_iap_gross[d + age] += cohort_iap * (retention[age] / ret_window_sum)

    daily_ad = [dau[d] * ad_arpdau for d in range(days)]
    daily_ua = [float(params.intake[d]) * params.cpi for d in range(days)]
    s_rate = stripe_fee_rate(params.iap_aov)

    web_cash = 0.0
    web_trough = 0.0
    web_trough_day = 0

    multi_cash = 0.0
    multi_trough = 0.0
    multi_trough_day = 0

    for d in range(days):
        web_cash -= daily_ua[d]
        multi_cash -= daily_ua[d]

        stripe_inflow = 0.0
        if d == 7:
            stripe_inflow = sum(daily_iap_gross[0:min(3, days)]) * (1.0 - s_rate)
        elif d > 7:
            stripe_inflow = daily_iap_gross[d - 5] * (1.0 - s_rate)

        web_cash += stripe_inflow
        multi_cash += 0.60 * stripe_inflow

        if d >= 21:
            multi_cash += 0.15 * daily_iap_gross[d - 21] * (1.0 - 0.35)

        if d == 54 and days > 29:
            m1_ad = sum(daily_ad[0:30])
            web_cash += m1_ad
            multi_cash += m1_ad
        if d == 84 and days > 59:
            m2_ad = sum(daily_ad[30:60])
            web_cash += m2_ad
            multi_cash += m2_ad

        if d == 74 and days > 29:
            m1_store_iap = 0.25 * sum(daily_iap_gross[0:30]) * (1.0 - 0.15)
            multi_cash += m1_store_iap

        if web_cash < web_trough:
            web_trough = web_cash
            web_trough_day = d
        if multi_cash < multi_trough:
            multi_trough = multi_cash
            multi_trough_day = d

    return {
        "web_trough_usd": web_trough,
        "web_trough_day": web_trough_day,
        "web_ending_cash_usd": web_cash,
        "multi_channel_trough_usd": multi_trough,
        "multi_channel_trough_day": multi_trough_day,
        "multi_channel_ending_cash_usd": multi_cash,
    }


def compute_sku_rows() -> List[Dict[str, object]]:
    rows: List[Dict[str, object]] = []
    for sku in CANONICAL_SKUS:
        fee_dollar = 0.029 * sku.price + 0.30
        fee_pct = fee_dollar / sku.price
        net_proceeds = sku.price - fee_dollar
        rows.append(
            {
                "sku_id": sku.sku_id,
                "label": sku.label,
                "price": sku.price,
                "base_weight": sku.base_weight,
                "conservative_weight": sku.conservative_weight,
                "upside_weight": sku.upside_weight,
                "stripe_fee_dollar": fee_dollar,
                "stripe_fee_pct": fee_pct,
                "net_proceeds": net_proceeds,
                "status": "CANONICAL",
            }
        )
    # Contrast rejected $0.99 micro-SKU
    micro_price = 0.99
    micro_fee = 0.029 * micro_price + 0.30
    rows.append(
        {
            "sku_id": "rejected_micro_099",
            "label": "Rejected Micro-SKU Contrast",
            "price": micro_price,
            "base_weight": 0.0,
            "conservative_weight": 0.0,
            "upside_weight": 0.0,
            "stripe_fee_dollar": micro_fee,
            "stripe_fee_pct": micro_fee / micro_price,
            "net_proceeds": micro_price - micro_fee,
            "status": "REJECTED",
        }
    )
    return rows


def verify_all(mode: str) -> List[str]:
    checks: List[str] = []

    # 1. Viral offspring weights
    weight_sum = sum(w for _, w in VIRAL_WEIGHTS)
    assert math.isclose(weight_sum, 1.0, rel_tol=0.0, abs_tol=1e-12), f"Viral weights != 1.0: {weight_sum}"
    checks.append("viral_weights_sum == 1.00")

    # 2. Retention curve boundaries & strict monotonicity
    scenarios = get_scenarios()
    for sc in scenarios:
        ret = build_retention_curve(sc.d1, sc.d7, sc.d30, len(sc.intake))
        assert len(ret) == SIM_DAYS
        assert ret[0] == 1.0
        assert math.isclose(ret[1], sc.d1, abs_tol=1e-12)
        assert math.isclose(ret[7], sc.d7, abs_tol=1e-12)
        assert math.isclose(ret[30], sc.d30, abs_tol=1e-12)
        for t in range(SIM_DAYS - 1):
            assert ret[t] >= ret[t + 1] > 0.0, f"Non-monotonic retention at t={t} for {sc.key}"
        assert ret[89] < ret[30]
    checks.append("retention_curves_boundaries_and_monotonicity")

    # 3. Boundary behavior: K=0 must produce zero viral offspring & DAU <= cumulative cohorts
    base_sc = [s for s in scenarios if s.key == "base"][0]
    base_ret = build_retention_curve(base_sc.d1, base_sc.d7, base_sc.d30)
    zero_k_cohorts, zero_k_dau = simulate_cohort(base_sc.intake, 0.0, base_ret, 1.0)
    assert math.isclose(sum(zero_k_cohorts), float(sum(base_sc.intake)), abs_tol=1e-9)
    cum_users = 0.0
    for d in range(SIM_DAYS):
        cum_users += zero_k_cohorts[d]
        assert zero_k_dau[d] <= cum_users + 1e-9
    checks.append("zero_k_and_dau_upper_bound_invariants")

    # 4. Evaluate all 3 scenarios and verify cohort totals & accounting identities
    results: Dict[str, ScenarioResult] = {}
    for sc in scenarios:
        res = evaluate_scenario(sc, mode)
        results[sc.key] = res
        assert math.isclose(res.gross_rev, res.ad_rev + res.iap_rev, abs_tol=1e-6)
        assert math.isclose(res.net_web_stripe, res.ad_rev + res.iap_rev * (1.0 - res.stripe_fee_rate), abs_tol=1e-6)
        assert math.isclose(res.post_ua_web_stripe, res.net_web_stripe - res.ua_spend, abs_tol=1e-6)
        assert math.isclose(res.net_multi_channel, res.ad_rev + res.iap_rev * (1.0 - res.blended_fee_rate), abs_tol=1e-6)
        assert math.isclose(res.post_ua_multi_channel, res.net_multi_channel - res.ua_spend, abs_tol=1e-6)
        assert math.isclose(res.net_survey2_ref, res.ad_rev + res.iap_rev * (1.0 - SURVEY2_REF_IAP_FEE), abs_tol=1e-6)
        assert math.isclose(res.post_ua_survey2_ref, res.net_survey2_ref - res.ua_spend, abs_tol=1e-6)
        assert math.isclose(res.blended_arpdau, res.gross_rev / res.total_dau_days, abs_tol=1e-9)
        assert math.isclose(res.ltv_cac_gross, (res.gross_rev / res.total_intake) / res.cpi, abs_tol=1e-9)

    cons, base, up = results["conservative"], results["base"], results["upside"]
    assert cons.total_intake == 154_980 and round(cons.total_users) == 277_683 and round(cons.ua_spend) == 4_959
    assert base.total_intake == 1_263_375 and round(base.total_users) == 5_536_520 and round(base.ua_spend) == 277_942
    assert up.total_intake == 234_000 and round(up.total_users) == 8_788_583 and round(up.ua_spend) == 37_440
    checks.append("exact_intake_ua_and_viral_user_cohorts")

    # 5. Ad ARPDAU & SKU Mix / Fee checks
    assert math.isclose(cons.ad_arpdau, 0.0190, abs_tol=1e-9)
    assert math.isclose(base.ad_arpdau, 0.0351, abs_tol=1e-9)
    assert math.isclose(up.ad_arpdau, 0.0406, abs_tol=1e-9)

    base_w_sum = sum(s.base_weight for s in CANONICAL_SKUS)
    cons_w_sum = sum(s.conservative_weight for s in CANONICAL_SKUS)
    up_w_sum = sum(s.upside_weight for s in CANONICAL_SKUS)
    assert math.isclose(base_w_sum, 1.0, abs_tol=1e-12)
    assert math.isclose(cons_w_sum, 1.0, abs_tol=1e-12)
    assert math.isclose(up_w_sum, 1.0, abs_tol=1e-12)

    base_aov_calc = sum(s.price * s.base_weight for s in CANONICAL_SKUS)
    cons_aov_calc = sum(s.price * s.conservative_weight for s in CANONICAL_SKUS)
    up_aov_calc = sum(s.price * s.upside_weight for s in CANONICAL_SKUS)
    assert math.isclose(base_aov_calc, 7.49, abs_tol=1e-9)
    assert math.isclose(cons_aov_calc, 5.99, abs_tol=1e-9)
    assert math.isclose(up_aov_calc, 7.99, abs_tol=1e-9)

    assert math.isclose(stripe_fee_rate(7.49), (0.029 * 7.49 + 0.30) / 7.49, abs_tol=1e-12), "Stripe fee formula mismatch at $7.49"
    assert math.isclose(stripe_fee_rate(7.49), 0.06905340453938585, abs_tol=1e-9), "Stripe fee at $7.49 != 6.9053%"
    assert math.isclose(stripe_fee_rate(4.99), (0.029 * 4.99 + 0.30) / 4.99, abs_tol=1e-9), "Stripe fee at $4.99 mismatch"
    assert math.isclose(stripe_fee_rate(0.99), (0.029 * 0.99 + 0.30) / 0.99, abs_tol=1e-12), "Stripe fee formula mismatch at $0.99"
    assert math.isclose(stripe_fee_rate(0.99), 0.33203030303030305, abs_tol=1e-9), "Stripe fee at $0.99 != 33.203%"
    assert math.isclose(blended_multichannel_fee_rate(7.49), 0.1314320427236315, abs_tol=1e-9), "Multi-channel blended fee != 13.1432%"
    checks.append("ad_arpdau_sku_mix_and_stripe_fee_reconciliation")

    # 6. Mode-specific revenue checks
    if mode == "survey2":
        assert abs(cons.gross_rev - 24_343.0) <= 1.0, f"Cons gross={cons.gross_rev}"
        assert abs(base.gross_rev - 1_139_732.0) <= 1.0, f"Base gross={base.gross_rev}"
        assert abs(up.gross_rev - 2_265_416.0) <= 1.0, f"Upside gross={up.gross_rev}"
        assert abs(base.avg_dau - 163_882.0) <= 1.0, f"Base avg_dau={base.avg_dau}"
        assert abs(base.net_web_stripe - 1_096_779.0) <= 1.0, f"Base net_web_stripe={base.net_web_stripe}"
        assert abs(base.net_multi_channel - 1_057_978.0) <= 1.0, f"Base net_multi_channel={base.net_multi_channel}"
        assert abs(base.net_survey2_ref - 1_111_741.0) <= 1.5, f"Base net_survey2_ref={base.net_survey2_ref}"
        checks.append("survey2_calibrated_revenue_and_dau_reconciliation")
    else:
        assert round(cons.gross_rev) == 26_491, f"Pure cons gross={cons.gross_rev}"
        assert round(base.gross_rev) == 1_273_370, f"Pure base gross={base.gross_rev}"
        assert round(up.gross_rev) == 2_529_711, f"Pure upside gross={up.gross_rev}"
        assert round(base.avg_dau) == 206_186, f"Pure base avg_dau={base.avg_dau}"
        checks.append("pure_log_linear_revenue_and_dau_reconciliation")

    # 7. 5x3 Sensitivity Matrix invariants
    matrix = run_sensitivity_matrix(mode)
    expected_users = [2_444_490, 3_898_653, 5_536_520, 9_437_902, 25_859_310]
    assert len(matrix) == 5
    for idx, row in enumerate(matrix):
        assert abs(round(float(row["total_users"])) - expected_users[idx]) <= 1
        assert float(row["gross_0_7x"]) < float(row["gross_1_0x"]) < float(row["gross_1_3x"])
        if idx > 0:
            prev = matrix[idx - 1]
            assert float(row["gross_0_7x"]) > float(prev["gross_0_7x"])
            assert float(row["gross_1_0x"]) > float(prev["gross_1_0x"])
            assert float(row["gross_1_3x"]) > float(prev["gross_1_3x"])
        if math.isclose(float(row["k_factor"]), 0.80, abs_tol=1e-9):
            assert math.isclose(float(row["gross_1_0x"]), base.gross_rev, abs_tol=1e-6)
    checks.append("sensitivity_matrix_5x3_monotonicity_and_base_match")

    # 8. Input domain guards must reject invalid parameters with ValueError
    invalid_calls = [
        ("stripe_fee_rate(0.0)", lambda: stripe_fee_rate(0.0)),
        ("stripe_fee_rate(-5.0)", lambda: stripe_fee_rate(-5.0)),
        ("blended_multichannel_fee_rate(0.0)", lambda: blended_multichannel_fee_rate(0.0)),
        ("build_retention_curve(days=0)", lambda: build_retention_curve(0.35, 0.12, 0.035, days=0)),
        ("build_retention_curve(invalid_order)", lambda: build_retention_curve(0.10, 0.20, 0.035, days=90)),
        ("simulate_cohort(k=-0.5)", lambda: simulate_cohort(base_sc.intake, -0.5, base_ret, 1.0)),
        ("simulate_cohort(neg_intake)", lambda: simulate_cohort((-10,) * 5, 0.5, base_ret[:5], 1.0)),
        ("simulate_cohort(empty_intake)", lambda: simulate_cohort((), 0.5, base_ret, 1.0)),
        ("simulate_cohort(active_dau_mult=0.0)", lambda: simulate_cohort(base_sc.intake, 0.5, base_ret, 0.0)),
        ("simulate_cohort(active_dau_mult=-1.0)", lambda: simulate_cohort(base_sc.intake, 0.5, base_ret, -1.0)),
        ("simulate_cohort(neg_weights)", lambda: simulate_cohort(base_sc.intake, 0.5, base_ret, 1.0, ((1, -0.1), (2, 1.1)))),
        ("validate_weights(sum!=1)", lambda: validate_weights([0.4, 0.4])),
        ("evaluate_scenario(cpi=0.0)", lambda: evaluate_scenario(replace(base_sc, cpi=0.0), mode)),
        ("evaluate_scenario(cpi=-0.22)", lambda: evaluate_scenario(replace(base_sc, cpi=-0.22), mode)),
        ("evaluate_scenario(active_dau_mult=0.0)", lambda: evaluate_scenario(replace(base_sc, survey2_active_dau_mult=0.0), "survey2")),
        ("evaluate_scenario(iap_conv=-0.01)", lambda: evaluate_scenario(replace(base_sc, iap_conv=-0.01), mode)),
        ("evaluate_scenario(iap_aov=0.0)", lambda: evaluate_scenario(replace(base_sc, iap_aov=0.0), mode)),
        ("evaluate_scenario(rv_ecpm=-1.0)", lambda: evaluate_scenario(replace(base_sc, rv_ecpm=-1.0), mode)),
        ("evaluate_scenario(rv_imp=-1.0)", lambda: evaluate_scenario(replace(base_sc, rv_imp=-1.0), mode)),
        ("evaluate_scenario(int_ecpm=-1.0)", lambda: evaluate_scenario(replace(base_sc, int_ecpm=-1.0), mode)),
        ("evaluate_scenario(int_imp=-1.0)", lambda: evaluate_scenario(replace(base_sc, int_imp=-1.0), mode)),
        ("evaluate_scenario(iap_fee=1.0)", lambda: evaluate_scenario(base_sc, mode, iap_fee=1.0)),
        ("run_sensitivity_matrix(mult=-0.5)", lambda: run_sensitivity_matrix(mode, mults=(-0.5, 1.0))),
    ]
    for label, fn in invalid_calls:
        raised = False
        try:
            fn()
        except ValueError:
            raised = True
        assert raised, f"Expected ValueError for invalid input: {label}"
    checks.append("input_domain_guards_raise_value_error")

    # 9. Cohort timing, Day-89 truncation, D0-D3 ROAS & working-capital trough diagnostics
    base_timing = compute_timing_diagnostics(base_sc, mode)
    base_cashflow = compute_working_capital_trough(base_sc, mode)
    assert 0.55 < base_timing["d60_89_share"] < 0.56
    assert base_timing["in_window_dau_weighted_iap"] < base_timing["full_cohort_iap_rev"]
    assert math.isclose(
        base_timing["in_window_dau_weighted_gross"],
        base.ad_rev + base_timing["in_window_dau_weighted_iap"],
        abs_tol=1e-6,
    )
    w1, w2, w3 = (w for _, w in VIRAL_WEIGHTS)
    k = base_sc.k_factor
    expected_d0_d3_users = (
        1.0
        + k * w1
        + (k * w2 + (k * w1) ** 2)
        + (k * w3 + 2.0 * (k * w1) * (k * w2) + (k * w1) ** 3)
    )
    assert math.isclose(base_timing["d0_d3_users"], expected_d0_d3_users, abs_tol=1e-9)
    assert base_timing["dau_weighted_d0_d3_roas"] < 1.0
    assert float(base_cashflow["multi_channel_trough_usd"]) < float(base_cashflow["web_trough_usd"]) < 0.0
    if mode == "survey2":
        assert abs(base_timing["in_window_dau_weighted_iap"] - 425_582.0) <= 1.0
        assert abs(base_timing["in_window_dau_weighted_gross"] - 943_286.0) <= 1.0
        assert abs(base_timing["dau_weighted_d0_d3_roas"] - 0.7793) <= 0.001
        assert abs(float(base_cashflow["web_trough_usd"]) - (-11_295.56)) <= 0.1
        assert int(base_cashflow["web_trough_day"]) == 23
        assert abs(float(base_cashflow["multi_channel_trough_usd"]) - (-25_710.18)) <= 0.1
        assert int(base_cashflow["multi_channel_trough_day"]) == 45
    checks.append("cohort_timing_d0_d3_roas_and_cashflow_trough_verified")

    return checks


def fmt_usd(val: float) -> str:
    sign = "-" if val < 0 else ""
    return f"{sign}${round(abs(val)):,}"


def fmt_signed_usd(val: float) -> str:
    sign = "+" if val >= 0 else "-"
    return f"{sign}${round(abs(val)):,}"


def render_markdown(
    mode: str,
    results: List[ScenarioResult],
    matrix: List[Dict[str, object]],
    skus: List[Dict[str, object]],
    timing_base: Dict[str, float],
    cashflow_base: Dict[str, float | int],
    checks: List[str],
) -> str:
    lines: List[str] = []
    lines.append(f"# PULSE RUSH — 90-Day Unit-Economics Report (mode=`{mode}`)")
    lines.append("")
    lines.append("## 1. Three-Scenario 90-Day Forecast")
    lines.append("")
    lines.append(
        "| Metric | Conservative (Web-Only) | Base ($1M Target Path) | Upside (Viral Breakout) |"
    )
    lines.append("|---|---:|---:|---:|")
    c, b, u = results
    lines.append(f"| **Retention Calibration (`active_dau_mult`)** | `{c.active_dau_mult:.6f}` | `{b.active_dau_mult:.6f}` | `{u.active_dau_mult:.6f}` |")
    lines.append(f"| **Paid / Seeded Intake (90d)** | {c.total_intake:,} | {b.total_intake:,} | {u.total_intake:,} |")
    lines.append(f"| **Blended CPI / Seed Cost** | ${c.cpi:.3f} | ${b.cpi:.2f} | ${u.cpi:.2f} |")
    lines.append(f"| **Total UA Spend** | {fmt_usd(c.ua_spend)} | {fmt_usd(b.ua_spend)} | {fmt_usd(u.ua_spend)} |")
    lines.append(f"| **K-Factor** | {c.k_factor:.2f} | {b.k_factor:.2f} | {u.k_factor:.2f} |")
    lines.append(f"| **Total Users Acquired (90d)** | {round(c.total_users):,} ({c.viral_multiplier:.2f}x) | {round(b.total_users):,} ({b.viral_multiplier:.2f}x) | {round(u.total_users):,} ({u.viral_multiplier:.2f}x) |")
    lines.append(f"| **Average DAU** | {round(c.avg_dau):,} | {round(b.avg_dau):,} | {round(u.avg_dau):,} |")
    lines.append(f"| **Peak DAU** | {round(c.peak_dau):,} | {round(b.peak_dau):,} | {round(u.peak_dau):,} |")
    lines.append(f"| **Ad ARPDAU** | ${c.ad_arpdau:.4f} | ${b.ad_arpdau:.4f} | ${u.ad_arpdau:.4f} |")
    lines.append(f"| **Blended ARPDAU (Ad + IAP)** | ${c.blended_arpdau:.4f} | ${b.blended_arpdau:.4f} | ${u.blended_arpdau:.4f} |")
    lines.append(f"| **Ad Revenue (90d, net of ad-net cut)** | {fmt_usd(c.ad_rev)} | {fmt_usd(b.ad_rev)} | {fmt_usd(u.ad_rev)} |")
    lines.append(f"| **IAP Conversion / Blended AOV** | {c.iap_conv*100:.1f}% / ${c.iap_aov:.2f} | {b.iap_conv*100:.1f}% / ${b.iap_aov:.2f} | {u.iap_conv*100:.1f}% / ${u.iap_aov:.2f} |")
    lines.append(f"| **IAP Gross Revenue (90d)** | {fmt_usd(c.iap_rev)} | {fmt_usd(b.iap_rev)} | {fmt_usd(u.iap_rev)} |")
    lines.append(f"| **Total Gross Revenue (90d)** | **{fmt_usd(c.gross_rev)}** | **{fmt_usd(b.gross_rev)}** | **{fmt_usd(u.gross_rev)}** |")
    lines.append(f"| **Web-Direct Net Revenue (Exact Stripe `2.9%+$0.30`)** | {fmt_usd(c.net_web_stripe)} | {fmt_usd(b.net_web_stripe)} | {fmt_usd(u.net_web_stripe)} |")
    lines.append(f"| **Web-Direct Post-UA Margin** | {fmt_signed_usd(c.post_ua_web_stripe)} | {fmt_signed_usd(b.post_ua_web_stripe)} | {fmt_signed_usd(u.post_ua_web_stripe)} |")
    lines.append(f"| **Gross LTV / Paid CPI** | {c.ltv_cac_gross:.2f}x | {b.ltv_cac_gross:.2f}x | {u.ltv_cac_gross:.2f}x |")
    lines.append("")

    lines.append("## 2. Gross-to-Net Fee Reconciliation")
    lines.append("")
    lines.append(
        "| Fee Basis | Conservative Net (Post-UA) | Base IAP Fee ($) | Base Net Pre-UA | Base Post-UA Margin | Upside Net (Post-UA) |"
    )
    lines.append("|---|---:|---:|---:|---:|---:|")
    lines.append(
        f"| **Web-Direct Stripe (`(0.029*AOV+0.30)/AOV`: {c.stripe_fee_rate*100:.2f}% / {b.stripe_fee_rate*100:.2f}% / {u.stripe_fee_rate*100:.2f}%)** | "
        f"{fmt_usd(c.net_web_stripe)} ({fmt_signed_usd(c.post_ua_web_stripe)}) | "
        f"{fmt_usd(b.stripe_fee_amt)} | {fmt_usd(b.net_web_stripe)} | {fmt_signed_usd(b.post_ua_web_stripe)} | "
        f"{fmt_usd(u.net_web_stripe)} ({fmt_signed_usd(u.post_ua_web_stripe)}) |"
    )
    lines.append(
        f"| **Multi-Channel Blend (60% Stripe + 25% Store 15% + 15% TMA 35%: {c.blended_fee_rate*100:.2f}% / {b.blended_fee_rate*100:.2f}% / {u.blended_fee_rate*100:.2f}%)** | "
        f"{fmt_usd(c.net_multi_channel)} ({fmt_signed_usd(c.post_ua_multi_channel)}) | "
        f"{fmt_usd(b.blended_fee_amt)} | {fmt_usd(b.net_multi_channel)} | {fmt_signed_usd(b.post_ua_multi_channel)} | "
        f"{fmt_usd(u.net_multi_channel)} ({fmt_signed_usd(u.post_ua_multi_channel)}) |"
    )
    lines.append(
        f"| **Survey 2 Historical 4.50% Reference** | "
        f"{fmt_usd(c.net_survey2_ref)} ({fmt_signed_usd(c.post_ua_survey2_ref)}) | "
        f"{fmt_usd(b.survey2_ref_fee_amt)} | {fmt_usd(b.net_survey2_ref)} | {fmt_signed_usd(b.post_ua_survey2_ref)} | "
        f"{fmt_usd(u.net_survey2_ref)} ({fmt_signed_usd(u.post_ua_survey2_ref)}) |"
    )
    lines.append("")

    lines.append("## 3. 5x3 Sensitivity Matrix (Base Intake Schedule, Gross Revenue)")
    lines.append("")
    lines.append("| K-Factor | Total Users (90d) | Viral Mult | 0.7x Monetization | 1.0x Monetization | 1.3x Monetization |")
    lines.append("|---:|---:|---:|---:|---:|---:|")
    for row in matrix:
        lines.append(
            f"| {float(row['k_factor']):.2f} | {round(float(row['total_users'])):,} | {float(row['viral_multiplier']):.2f}x | "
            f"{fmt_usd(float(row['gross_0_7x']))} | {fmt_usd(float(row['gross_1_0x']))} | {fmt_usd(float(row['gross_1_3x']))} |"
        )
    lines.append("")

    lines.append("## 4. Canonical SKU Mix & Stripe Fee Math (`2.9% + $0.30/tx`)")
    lines.append("")
    lines.append("| `SkuId` | Product | Gross Price | Base Mix | Stripe Fee ($) | Stripe Fee (%) | Net Proceeds | Status |")
    lines.append("|---|---|---:|---:|---:|---:|---:|---|")
    for row in skus:
        mix_str = f"{float(row['base_weight'])*100:.0f}%" if row["status"] == "CANONICAL" else "0%"
        lines.append(
            f"| `{row['sku_id']}` | {row['label']} | ${float(row['price']):.2f} | {mix_str} | "
            f"${float(row['stripe_fee_dollar']):.4f} | {float(row['stripe_fee_pct'])*100:.2f}% | "
            f"${float(row['net_proceeds']):.4f} | {row['status']} |"
        )
    base_aov = sum(s.price * s.base_weight for s in CANONICAL_SKUS)
    base_s_rate = stripe_fee_rate(base_aov)
    lines.append(
        f"| **Blended Base AOV** | **Canonical 25/25/35/15 Mix** | **${base_aov:.2f}** | **100%** | "
        f"**${0.029*base_aov+0.30:.4f}** | **{base_s_rate*100:.2f}%** (`{base_s_rate*100:.4f}%`) | "
        f"**${base_aov*(1-base_s_rate):.4f}** | **CANONICAL** |"
    )
    lines.append("")

    lines.append("## 5. Base Cohort Timing, D0-D3 Unit ROAS & Working-Capital Diagnostics")
    lines.append("")
    lines.append("| Diagnostic Metric | Computed Value | Interpretation |")
    lines.append("|---|---:|---|")
    lines.append(f"| **D60-D89 Cohort Arrival Share** | {timing_base['d60_89_share']*100:.2f}% ({round(timing_base['d60_89_users']):,} users) | Late-window arrivals (`D83-D89`: {timing_base['d83_89_share']*100:.2f}%, `D89`: {round(timing_base['d89_users']):,}) |")
    lines.append(f"| **Full-Cohort 90d LTV IAP vs DAU-Weighted `[0..89]` IAP** | {fmt_usd(timing_base['full_cohort_iap_rev'])} vs {fmt_usd(timing_base['in_window_dau_weighted_iap'])} | {fmt_usd(timing_base['trailing_d90_120_iap'])} trailing into D90-D120 if IAP follows DAU-days |")
    lines.append(f"| **In-Window `[0..89]` DAU-Weighted Gross Revenue** | {fmt_usd(timing_base['in_window_dau_weighted_gross'])} | vs {fmt_usd(timing_base['full_cohort_gross_rev'])} full-cohort 90d LTV Gross |")
    lines.append(f"| **D0-D3 Unit Paid Cohort (`CPI=$0.22`, `K=0.80`)** | {timing_base['d0_d3_users']:.4f} users / {timing_base['d0_d3_dau_days']:.4f} DAU-days | D0-D3 Ad Rev: ${timing_base['d0_d3_ad_rev']:.4f} ({timing_base['d0_d3_ad_cpi_share']*100:.1f}% of CPI) |")
    lines.append(f"| **Required D0-D3 Net IAP for `ROAS >= 1.0x`** | ${timing_base['required_d0_d3_net_iap']:.4f} ({timing_base['required_d0_d3_iap_share']*100:.1f}% of ${timing_base['cohort_90d_net_iap_per_paid']:.4f}) | Requires front-loaded D0-D3 IAP (`ad_free_pass` / `revive_tokens_15`) |")
    lines.append(f"| **DAU-Weighted D0-D3 Unit ROAS (Flat-DAU Accrual)** | {timing_base['dau_weighted_d0_d3_roas']:.3f}x | D0-D3 Net IAP=${timing_base['dau_weighted_d0_d3_net_iap']:.4f}; triggers blind freeze if unadjusted |")
    lines.append(f"| **Web-Only Working-Capital Trough** | {fmt_usd(float(cashflow_base['web_trough_usd']))} (Day {int(cashflow_base['web_trough_day'])}) | Stripe 7d/5d + AdSense monthly ~25th next month |")
    lines.append(f"| **Multi-Channel Working-Capital Trough** | {fmt_usd(float(cashflow_base['multi_channel_trough_usd']))} (Day {int(cashflow_base['multi_channel_trough_day'])}) | Adds Apple/Google 45d post-month-end + TMA 21d hold |")
    lines.append("")
    lines.append(f"[PASS] Verified {len(checks)} unit invariants in mode='{mode}': {', '.join(checks)}")
    return "\n".join(lines)


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="PULSE RUSH 90-day cohort unit-economics & verification script.")
    parser.add_argument(
        "--mode",
        choices=("survey2", "pure"),
        default="survey2",
        help="Retention DAU calibration mode: 'survey2' (matches Survey 2 Sec 1.4) or 'pure' (uncalibrated log-linear).",
    )
    parser.add_argument(
        "--format",
        choices=("markdown", "json"),
        default="markdown",
        help="Output format (markdown or json).",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Run unit assertions and exit 0 on pass or non-zero on failure (also runs by default).",
    )
    args = parser.parse_args(argv)

    try:
        checks = verify_all(args.mode)
    except AssertionError as exc:
        print(f"[FAIL] Economics verification assertion failed: {exc}", file=sys.stderr)
        return 1

    scenarios = get_scenarios()
    results = [evaluate_scenario(sc, args.mode) for sc in scenarios]
    base_sc = [sc for sc in scenarios if sc.key == "base"][0]
    matrix = run_sensitivity_matrix(args.mode)
    skus = compute_sku_rows()
    timing_all = {sc.key: compute_timing_diagnostics(sc, args.mode) for sc in scenarios}
    cashflow_all = {sc.key: compute_working_capital_trough(sc, args.mode) for sc in scenarios}

    if args.format == "json":
        payload = {
            "mode": args.mode,
            "verified": True,
            "checks": checks,
            "scenarios": [asdict(r) for r in results],
            "sensitivity_matrix": matrix,
            "skus": skus,
            "timing_and_cashflow": {
                sc.key: {
                    "timing": timing_all[sc.key],
                    "cashflow": cashflow_all[sc.key],
                }
                for sc in scenarios
            },
        }
        print(json.dumps(payload, indent=2))
    elif args.verify:
        # Print concise pass summary plus key Base figures when --verify is explicitly passed alone
        base = [r for r in results if r.key == "base"][0]
        bt = timing_all["base"]
        bc = cashflow_all["base"]
        print(
            f"[PASS] mode={args.mode} | checks={len(checks)} | "
            f"Base: users={round(base.total_users):,}, avg_dau={round(base.avg_dau):,}, "
            f"gross=${round(base.gross_rev):,}, web_stripe_net=${round(base.net_web_stripe):,} "
            f"(post_ua=+${round(base.post_ua_web_stripe):,}), "
            f"multi_channel_net=${round(base.net_multi_channel):,}, "
            f"survey2_ref_net=${round(base.net_survey2_ref):,} | "
            f"in_window_gross=${round(bt['in_window_dau_weighted_gross']):,}, "
            f"d0_d3_roas={bt['dau_weighted_d0_d3_roas']:.3f}x, "
            f"trough_web={fmt_usd(float(bc['web_trough_usd']))}@D{int(bc['web_trough_day'])}, "
            f"trough_multi={fmt_usd(float(bc['multi_channel_trough_usd']))}@D{int(bc['multi_channel_trough_day'])}"
        )
    else:
        print(render_markdown(args.mode, results, matrix, skus, timing_all[base_sc.key], cashflow_all[base_sc.key], checks))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
