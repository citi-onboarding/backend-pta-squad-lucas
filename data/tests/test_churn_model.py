"""Automated tests for out-of-time churn model training, Strategy B bands, and persistence (S2-05)."""

from __future__ import annotations

from datetime import datetime, timezone

import numpy as np
import pytest

from data.pipeline.churn_model import (
    ChurnFeatureSnapshot,
    ChurnRiskRecord,
    InMemoryChurnRiskStore,
    build_main_reason_pt,
    calibrate_strategy_b_thresholds,
    classify_risk_band,
    run_churn_model_pipeline,
    split_active_temporal_datasets,
)


def _build_realistic_panel() -> list[ChurnFeatureSnapshot]:
    """Build a deterministic 21-month B2B panel (2025-01 .. 2026-09) where:
    - Healthy customers order frequently with steady revenue and 0 overdue titles.
    - Churned customers exhibit steep 3-month revenue drops (-80%), low order counts,
      and overdue receivables while days_since_last_order is still 35..55 (<= 60 days,
      so >= 30 days of advance warning exists before hitting 90 days of inactivity).
    - Includes pre-first-order (None) and already-lost (>= 90 days) rows to test exclusions.
    """
    months = [f"2025-{m:02d}" for m in range(1, 13)] + [f"2026-{m:02d}" for m in range(1, 10)]
    segments = ["Construtora", "Revenda", "Instaladora", "Indústria"]
    snapshots: list[ChurnFeatureSnapshot] = []

    for m_idx, month in enumerate(months):
        is_unlabeled_recent = month >= "2026-07"
        for c_idx in range(1, 25):
            code = f"C{c_idx:04d}"
            seg = segments[c_idx % 4]

            # C0023: pre-first-order in 2025-01 and still pre-first-order in 2026-09
            if code == "C0023":
                snapshots.append(
                    ChurnFeatureSnapshot(
                        customer_code=code,
                        month=month,
                        orders_last_3m=0,
                        revenue_last_3m_cents=0,
                        revenue_prev_3m_cents=0,
                        days_since_last_order=None,
                        overdue_receivables=0,
                        segment=seg,
                        churned_90d=None,
                    )
                )
                continue

            # C0024: active earlier, but already lost (>= 90 days) in 2026-03, 2026-05, and 2026-09
            if code == "C0024" and month in {"2026-03", "2026-05", "2026-09"}:
                snapshots.append(
                    ChurnFeatureSnapshot(
                        customer_code=code,
                        month=month,
                        orders_last_3m=0,
                        revenue_last_3m_cents=0,
                        revenue_prev_3m_cents=250_000,
                        days_since_last_order=105,
                        overdue_receivables=2,
                        segment=seg,
                        churned_90d=None,
                    )
                )
                continue

            # Determine if this active snapshot will churn in the next 90 days:
            # Customers C0001..C0006 churn on specific months across train folds & post-2026-03 validation
            will_churn = (c_idx <= 6) and (m_idx % 3 == (c_idx % 3)) and (month >= "2025-03")

            if will_churn:
                # Steep deceleration while still <= 60 days since last order (>= 30d advance notice!)
                days = 42 + (c_idx % 14)  # 42..55 days (<= 60!)
                orders_3m = 1
                rev_prev = 600_000
                rev_last = 90_000  # -85% drop
                overdue = 2 + (c_idx % 2)
            else:
                days = 8 + ((c_idx + m_idx) % 18)  # 8..25 days
                orders_3m = 5 + (c_idx % 3)
                rev_prev = 500_000
                rev_last = 520_000
                overdue = 0

            snapshots.append(
                ChurnFeatureSnapshot(
                    customer_code=code,
                    month=month,
                    orders_last_3m=orders_3m,
                    revenue_last_3m_cents=rev_last,
                    revenue_prev_3m_cents=rev_prev,
                    days_since_last_order=days,
                    overdue_receivables=overdue,
                    segment=seg,
                    churned_90d=None if is_unlabeled_recent else bool(will_churn),
                )
            )

    return snapshots


class TestTemporalSplitWithoutLeakage:
    """Verify training excludes post-cutoff, unlabeled, pre-first-order, and >=90d rows."""

    def test_training_keeps_only_active_labeled_rows_up_to_cutoff_in_chronological_order(
        self,
    ) -> None:
        panel = _build_realistic_panel()
        train_df, val_df = split_active_temporal_datasets(panel, train_cutoff_month="2026-03")

        assert len(train_df) > 0
        assert len(val_df) > 0
        assert (train_df["month"] <= "2026-03").all()
        assert (val_df["month"] > "2026-03").all()
        assert (val_df["month"] <= "2026-06").all()
        assert train_df["days_since_last_order"].notna().all()
        assert (train_df["days_since_last_order"] < 90).all()
        assert (val_df["days_since_last_order"] < 90).all()
        assert train_df["churned_90d"].notna().all()
        assert val_df["churned_90d"].notna().all()
        assert list(train_df["month"]) == sorted(train_df["month"].tolist())


class TestStrategyBThresholdsAndAdvanceValidation:
    """Verify Strategy B dual thresholds on CV and 30-day advance recall vs >60d heuristic."""

    def test_strategy_b_calibrates_ks_high_and_90pct_cv_recall_medium_threshold(self) -> None:
        oof_y = np.array([0] * 90 + [1] * 10)
        oof_p = np.concatenate(
            [
                np.linspace(0.01, 0.28, 90),
                np.array([0.08, 0.14, 0.22, 0.31, 0.35, 0.42, 0.55, 0.68, 0.79, 0.91]),
            ]
        )

        t_medium, t_high = calibrate_strategy_b_thresholds(oof_y, oof_p, target_cv_recall=0.90)

        assert 0.0 < t_medium < t_high < 1.0
        assert t_high >= 0.30
        cv_medium_or_high_recall = float((oof_p[oof_y == 1] >= t_medium).mean())
        assert cv_medium_or_high_recall >= 0.90

    def test_out_of_time_validation_beats_60_day_baseline_on_30_day_advance_slice(self) -> None:
        panel = _build_realistic_panel()
        store = InMemoryChurnRiskStore()

        result = run_churn_model_pipeline(
            snapshots=panel,
            store=store,
            train_cutoff_month="2026-03",
            calculated_at=datetime(2026, 10, 5, 6, 0, tzinfo=timezone.utc),
        )

        assert result.train_rows > 0
        assert result.validation_rows > 0
        assert 0.0 < result.t_medium < result.t_high < 1.0
        assert result.baseline_metrics.advance_30d_recall == 0.0
        assert result.model_metrics.advance_30d_recall >= 0.70
        assert result.model_metrics.overall_recall > result.baseline_metrics.overall_recall


class TestRiskBandsAndPlainPortugueseReasons:
    """Verify HIGH/MEDIUM/LOW classification and concrete plain-Portuguese explanations (RN-20)."""

    def test_assigns_high_medium_low_bands_monotonically(self) -> None:
        assert classify_risk_band(0.05, t_medium=0.106, t_high=0.190) == "LOW"
        assert classify_risk_band(0.14, t_medium=0.106, t_high=0.190) == "MEDIUM"
        assert classify_risk_band(0.25, t_medium=0.106, t_high=0.190) == "HIGH"

    def test_generates_concrete_portuguese_main_reason_per_behavioral_driver(self) -> None:
        revenue_drop_snap = ChurnFeatureSnapshot(
            customer_code="C0101",
            month="2026-09",
            orders_last_3m=2,
            revenue_last_3m_cents=100_000,
            revenue_prev_3m_cents=400_000,
            days_since_last_order=20,
            overdue_receivables=0,
            segment="Instaladora",
            churned_90d=None,
        )
        reason_drop = build_main_reason_pt(
            revenue_drop_snap,
            band="HIGH",
            driver_scores={"rev_change_ratio": 1.8, "days_since_last_order": 0.2},
        )
        assert "75%" in reason_drop
        assert "menos" in reason_drop.lower()

        recency_snap = ChurnFeatureSnapshot(
            customer_code="C0102",
            month="2026-09",
            orders_last_3m=2,
            revenue_last_3m_cents=300_000,
            revenue_prev_3m_cents=300_000,
            days_since_last_order=58,
            overdue_receivables=0,
            segment="Revenda",
            churned_90d=None,
        )
        reason_recency = build_main_reason_pt(
            recency_snap,
            band="HIGH",
            driver_scores={"days_since_last_order": 1.9, "overdue_receivables": 0.0},
        )
        assert "58" in reason_recency
        assert "dias" in reason_recency.lower()

        overdue_snap = ChurnFeatureSnapshot(
            customer_code="C0103",
            month="2026-09",
            orders_last_3m=4,
            revenue_last_3m_cents=350_000,
            revenue_prev_3m_cents=340_000,
            days_since_last_order=12,
            overdue_receivables=3,
            segment="Construtora",
            churned_90d=None,
        )
        reason_overdue = build_main_reason_pt(
            overdue_snap,
            band="MEDIUM",
            driver_scores={"overdue_receivables": 1.5, "days_since_last_order": 0.1},
        )
        assert "3" in reason_overdue
        assert "vencid" in reason_overdue.lower()

        healthy_snap = ChurnFeatureSnapshot(
            customer_code="C0104",
            month="2026-09",
            orders_last_3m=6,
            revenue_last_3m_cents=550_000,
            revenue_prev_3m_cents=500_000,
            days_since_last_order=9,
            overdue_receivables=0,
            segment="Indústria",
            churned_90d=None,
        )
        reason_low = build_main_reason_pt(healthy_snap, band="LOW", driver_scores={})
        assert len(reason_low.strip()) > 10


class TestActiveScoringPruningAndIdempotency:
    """Verify active-only scoring, pruning of >=90d inactive rows, and weekly idempotency."""

    def test_excludes_pre_first_order_and_prunes_newly_lost_customers(self) -> None:
        panel = _build_realistic_panel()
        store = InMemoryChurnRiskStore()
        store.seed_existing(
            ChurnRiskRecord(
                customer_code="C0024",
                band="HIGH",
                probability=0.82,
                main_reason="Está há 80 dias sem realizar pedidos",
                snapshot_month="2026-08",
                calculated_at=datetime(2026, 9, 28, 6, 0, tzinfo=timezone.utc),
            )
        )

        run_churn_model_pipeline(
            snapshots=panel,
            store=store,
            train_cutoff_month="2026-03",
            calculated_at=datetime(2026, 10, 5, 6, 0, tzinfo=timezone.utc),
        )

        stored_codes = {r.customer_code for r in store.all_records()}
        assert len(stored_codes) == 22  # C0001..C0022 active; C0023 (None) & C0024 (105d) excluded/pruned
        assert "C0023" not in stored_codes
        assert "C0024" not in stored_codes
        for rec in store.all_records():
            assert rec.snapshot_month == "2026-09"
            assert 0.0 <= rec.probability <= 1.0
            assert rec.band in {"HIGH", "MEDIUM", "LOW"}
            assert len(rec.main_reason.strip()) > 0

    def test_double_run_updates_in_place_without_duplicating_rows_and_refreshes_timestamp(
        self,
    ) -> None:
        panel = _build_realistic_panel()
        store = InMemoryChurnRiskStore()
        t1 = datetime(2026, 10, 5, 6, 0, tzinfo=timezone.utc)
        t2 = datetime(2026, 10, 12, 6, 0, tzinfo=timezone.utc)

        run_churn_model_pipeline(snapshots=panel, store=store, calculated_at=t1)
        first_by_code = {r.customer_code: r for r in store.all_records()}

        run_churn_model_pipeline(snapshots=panel, store=store, calculated_at=t2)
        second_rows = store.all_records()
        second_by_code = {r.customer_code: r for r in second_rows}

        assert len(second_rows) == 22
        assert len(second_rows) == len(second_by_code)
        for code, rec2 in second_by_code.items():
            rec1 = first_by_code[code]
            assert rec2.band == rec1.band
            assert rec2.main_reason == rec1.main_reason
            assert rec2.calculated_at == t2
