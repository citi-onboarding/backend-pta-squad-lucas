"""Churn risk prediction model, Strategy B band calibration, and weekly persistence (S2-05)."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import os
import sys
from typing import Literal, Protocol, Sequence
import uuid
import warnings

import numpy as np
import pandas as pd
from scipy.stats import ks_2samp
from sklearn import metrics
from sklearn.compose import ColumnTransformer
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import MinMaxScaler, OneHotEncoder

warnings.filterwarnings("ignore", category=ConvergenceWarning)

RiskBand = Literal["HIGH", "MEDIUM", "LOW"]

NUM_COLS: list[str] = [
    "orders_last_3m",
    "revenue_last_3m_cents",
    "revenue_prev_3m_cents",
    "days_since_last_order",
    "overdue_receivables",
]
CAT_COLS: list[str] = ["segment"]

# Champion hyperparameters validated out-of-time in data/notebooks/validacao.ipynb (Trial 16)
CHAMPION_PARAMS: dict[str, float | bool] = {
    "C": 0.27227513696697253,
    "l1_ratio": 0.7190005312289109,
    "pos_weight": 3.8184826066523487,
    "fit_intercept": False,
    "tol": 5.3952974657834856e-05,
}

DEFAULT_CV_FOLDS: list[tuple[str, list[str]]] = [
    ("2025-09", ["2025-10", "2025-11"]),
    ("2025-11", ["2025-12", "2026-01"]),
    ("2026-01", ["2026-02", "2026-03"]),
]

ACTIVE_MAX_DAYS_EXCLUSIVE: int = 90
ADVANCE_WARNING_MAX_DAYS: int = 60
MIN_SIGNIFICANT_REVENUE_DROP_PCT: int = 15
MIN_RECENCY_REASON_DAYS: int = 21
LOW_FREQUENCY_MAX_ORDERS_3M: int = 2


@dataclass(frozen=True)
class ChurnFeatureSnapshot:
    customer_code: str
    month: str
    orders_last_3m: int
    revenue_last_3m_cents: int
    revenue_prev_3m_cents: int
    days_since_last_order: int | None
    overdue_receivables: int
    segment: str
    churned_90d: bool | None


@dataclass(frozen=True)
class ChurnRiskRecord:
    customer_code: str
    band: RiskBand
    probability: float
    main_reason: str
    snapshot_month: str
    calculated_at: datetime


@dataclass(frozen=True)
class ValidationMetrics:
    overall_recall: float
    overall_precision: float
    advance_30d_recall: float
    unique_customer_recall: float
    ks_stat: float
    roc_auc: float
    flagged_count: int


@dataclass(frozen=True)
class PipelineRunResult:
    train_rows: int
    validation_rows: int
    t_medium: float
    t_high: float
    baseline_metrics: ValidationMetrics
    model_metrics: ValidationMetrics
    scored_records: list[ChurnRiskRecord]


class ChurnRiskStore(Protocol):
    def upsert_active_and_prune(self, records: Sequence[ChurnRiskRecord]) -> None: ...


class InMemoryChurnRiskStore:
    """In-memory fake store for unit and pipeline idempotency tests."""

    def __init__(self) -> None:
        self._by_code: dict[str, ChurnRiskRecord] = {}

    def seed_existing(self, record: ChurnRiskRecord) -> None:
        self._by_code[record.customer_code] = record

    def upsert_active_and_prune(self, records: Sequence[ChurnRiskRecord]) -> None:
        active_codes = {r.customer_code for r in records}
        self._by_code = {
            code: existing
            for code, existing in self._by_code.items()
            if code in active_codes
        }
        for rec in records:
            self._by_code[rec.customer_code] = rec

    def all_records(self) -> list[ChurnRiskRecord]:
        return [self._by_code[k] for k in sorted(self._by_code)]


def _snapshots_to_dataframe(snapshots: Sequence[ChurnFeatureSnapshot]) -> pd.DataFrame:
    if not snapshots:
        return pd.DataFrame(
            columns=[
                "customer_code",
                "month",
                *NUM_COLS,
                "segment",
                "churned_90d",
            ]
        )
    frame = pd.DataFrame(
        [
            {
                "customer_code": s.customer_code,
                "month": s.month,
                "orders_last_3m": int(s.orders_last_3m),
                "revenue_last_3m_cents": int(s.revenue_last_3m_cents),
                "revenue_prev_3m_cents": int(s.revenue_prev_3m_cents),
                "days_since_last_order": s.days_since_last_order,
                "overdue_receivables": int(s.overdue_receivables),
                "segment": s.segment,
                "churned_90d": s.churned_90d,
            }
            for s in snapshots
        ]
    )
    return frame.sort_values(["month", "customer_code"], kind="mergesort").reset_index(drop=True)


def split_active_temporal_datasets(
    snapshots: Sequence[ChurnFeatureSnapshot],
    train_cutoff_month: str = "2026-03",
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Filter strictly to active labeled rows (days_since_last_order < 90 and non-null
    churned_90d) and split chronologically into <= train_cutoff_month and > train_cutoff_month."""
    frame = _snapshots_to_dataframe(snapshots)
    if frame.empty:
        return frame.copy(), frame.copy()

    active_mask = (
        frame["days_since_last_order"].notna()
        & (frame["days_since_last_order"].fillna(999) < 90)
        & frame["churned_90d"].notna()
    )
    active = frame.loc[active_mask].copy()
    active["days_since_last_order"] = active["days_since_last_order"].astype(int)
    active["churned_90d"] = active["churned_90d"].astype(bool)

    train_df = active.loc[active["month"] <= train_cutoff_month].reset_index(drop=True)
    val_df = active.loc[active["month"] > train_cutoff_month].reset_index(drop=True)
    return train_df, val_df


def _build_champion_pipeline() -> Pipeline:
    prep = ColumnTransformer(
        transformers=[
            ("num", MinMaxScaler(), NUM_COLS),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), CAT_COLS),
        ]
    )
    clf = LogisticRegression(
        C=float(CHAMPION_PARAMS["C"]),
        l1_ratio=float(CHAMPION_PARAMS["l1_ratio"]),
        solver="saga",
        class_weight={0: 1.0, 1: float(CHAMPION_PARAMS["pos_weight"])},
        fit_intercept=bool(CHAMPION_PARAMS["fit_intercept"]),
        tol=float(CHAMPION_PARAMS["tol"]),
        max_iter=3000,
        random_state=42,
    )
    return Pipeline([("prep", prep), ("clf", clf)])


def calibrate_strategy_b_thresholds(
    oof_targets: np.ndarray,
    oof_probs: np.ndarray,
    target_cv_recall: float = 0.90,
) -> tuple[float, float]:
    """Calibrate Strategy B dual thresholds strictly from out-of-fold Temporal-CV predictions:
    - t_high = KS-optimal threshold maximizing TPR - FPR
    - t_medium = highest probability <= t_high capturing >= target_cv_recall of CV positives."""
    targets = np.asarray(oof_targets, dtype=int)
    probs = np.asarray(oof_probs, dtype=float)

    if len(np.unique(targets)) < 2:
        return 0.25, 0.50

    fpr, tpr, thresholds = metrics.roc_curve(targets, probs)
    finite_mask = np.isfinite(thresholds)
    if np.any(finite_mask):
        finite_indices = np.where(finite_mask)[0]
        best_local = int(np.argmax(tpr[finite_indices] - fpr[finite_indices]))
        t_high = float(thresholds[finite_indices[best_local]])
    else:
        t_high = 0.50

    pos_probs = np.sort(probs[targets == 1])
    idx = max(0, int(np.floor((1.0 - target_cv_recall) * len(pos_probs))))
    candidate_med = float(pos_probs[idx])
    t_medium = min(candidate_med, t_high * 0.95)
    return t_medium, t_high


def classify_risk_band(
    probability: float,
    t_medium: float,
    t_high: float,
) -> RiskBand:
    if probability >= t_high:
        return "HIGH"
    if probability >= t_medium:
        return "MEDIUM"
    return "LOW"


def build_main_reason_pt(
    snapshot: ChurnFeatureSnapshot,
    band: RiskBand,
    driver_scores: dict[str, float] | None = None,
) -> str:
    """Translate the customer's dominant adverse behavioral signal into plain Portuguese (RN-20)."""
    days = int(snapshot.days_since_last_order or 0)
    overdue = int(snapshot.overdue_receivables)
    orders = int(snapshot.orders_last_3m)
    prev_rev = int(snapshot.revenue_prev_3m_cents)
    last_rev = int(snapshot.revenue_last_3m_cents)

    drop_pct = 0
    if prev_rev > 0 and last_rev < prev_rev:
        drop_pct = int(round((1.0 - (last_rev / prev_rev)) * 100))

    if band == "LOW" and drop_pct < 20 and overdue == 0 and days < 45:
        return "Compras regulares e sem sinais recentes de queda"

    scores = dict(driver_scores or {})
    candidates: list[tuple[float, str]] = []

    if drop_pct >= MIN_SIGNIFICANT_REVENUE_DROP_PCT:
        score = scores.get("rev_change_ratio", drop_pct / 50.0)
        candidates.append((score, f"Comprou {drop_pct}% menos nos últimos 3 meses"))

    if overdue >= 1:
        score = scores.get("overdue_receivables", 0.8 * overdue)
        label = (
            "Possui 1 título vencido em aberto"
            if overdue == 1
            else f"Possui {overdue} títulos vencidos em aberto"
        )
        candidates.append((score, label))

    if days >= MIN_RECENCY_REASON_DAYS:
        score = scores.get("days_since_last_order", days / 35.0)
        candidates.append((score, f"Está há {days} dias sem realizar pedidos"))

    if orders <= LOW_FREQUENCY_MAX_ORDERS_3M:
        score = scores.get("orders_last_3m", (3 - orders) * 0.5)
        label = (
            f"Apenas {orders} pedido faturado nos últimos 3 meses"
            if orders == 1
            else f"Apenas {orders} pedidos faturados nos últimos 3 meses"
        )
        candidates.append((score, label))

    if candidates:
        candidates.sort(key=lambda item: item[0], reverse=True)
        return candidates[0][1]

    if days > 0:
        return f"Está há {days} dias sem realizar pedidos"
    return "Compras regulares e sem sinais recentes de queda"


def _compute_validation_metrics(
    val_df: pd.DataFrame,
    scores_or_probs: np.ndarray,
    threshold: float,
) -> ValidationMetrics:
    if val_df.empty:
        return ValidationMetrics(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0)

    y_true = val_df["churned_90d"].astype(int).to_numpy()
    probs = np.asarray(scores_or_probs, dtype=float)
    preds = (probs >= threshold).astype(int)

    p0 = probs[y_true == 0]
    p1 = probs[y_true == 1]
    ks_val = float(ks_2samp(p0, p1).statistic) if (len(p0) > 0 and len(p1) > 0) else 0.0
    auc_val = float(metrics.roc_auc_score(y_true, probs)) if len(np.unique(y_true)) > 1 else 0.0

    early_mask = (val_df["days_since_last_order"] <= 60).to_numpy()
    if np.any(early_mask) and y_true[early_mask].sum() > 0:
        adv_recall = float(metrics.recall_score(y_true[early_mask], preds[early_mask], zero_division=0))
    else:
        adv_recall = 0.0

    pos_cust = set(val_df.loc[y_true == 1, "customer_code"])
    caught_cust = set(val_df.loc[(y_true == 1) & (preds == 1), "customer_code"])
    uniq_recall = len(caught_cust) / max(len(pos_cust), 1)

    return ValidationMetrics(
        overall_recall=float(metrics.recall_score(y_true, preds, zero_division=0)),
        overall_precision=float(metrics.precision_score(y_true, preds, zero_division=0)),
        advance_30d_recall=adv_recall,
        unique_customer_recall=uniq_recall,
        ks_stat=ks_val,
        roc_auc=auc_val,
        flagged_count=int(preds.sum()),
    )


def _compute_oof_predictions(train_df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    oof_y: list[np.ndarray] = []
    oof_p: list[np.ndarray] = []

    for train_end, val_months in DEFAULT_CV_FOLDS:
        tr = train_df[train_df["month"] <= train_end]
        va = train_df[train_df["month"].isin(val_months)]
        if tr.empty or va.empty or tr["churned_90d"].nunique() < 2:
            continue
        pipe = _build_champion_pipeline()
        pipe.fit(tr[NUM_COLS + CAT_COLS], tr["churned_90d"].astype(int).to_numpy())
        oof_y.append(va["churned_90d"].astype(int).to_numpy())
        oof_p.append(pipe.predict_proba(va[NUM_COLS + CAT_COLS])[:, 1])

    if oof_y:
        return np.concatenate(oof_y), np.concatenate(oof_p)

    # Fallback for compact synthetic panels with fewer calendar months: chronological 70/30 split
    split_idx = max(1, int(len(train_df) * 0.7))
    tr = train_df.iloc[:split_idx]
    va = train_df.iloc[split_idx:]
    pipe = _build_champion_pipeline()
    pipe.fit(tr[NUM_COLS + CAT_COLS], tr["churned_90d"].astype(int).to_numpy())
    return (
        va["churned_90d"].astype(int).to_numpy(),
        pipe.predict_proba(va[NUM_COLS + CAT_COLS])[:, 1],
    )


def _extract_customer_driver_scores(
    fitted_pipe: Pipeline,
    healthy_ref_scaled: np.ndarray,
    customer_row_df: pd.DataFrame,
    snap: ChurnFeatureSnapshot,
) -> dict[str, float]:
    prep: ColumnTransformer = fitted_pipe.named_steps["prep"]
    clf: LogisticRegression = fitted_pipe.named_steps["clf"]
    x_scaled = prep.transform(customer_row_df[NUM_COLS + CAT_COLS])[0]
    coefs = clf.coef_[0]

    contribs = coefs[: len(NUM_COLS)] * (x_scaled[: len(NUM_COLS)] - healthy_ref_scaled[: len(NUM_COLS)])
    by_col = {col: float(contribs[idx]) for idx, col in enumerate(NUM_COLS)}

    drop_ratio = 0.0
    if snap.revenue_prev_3m_cents > 0 and snap.revenue_last_3m_cents < snap.revenue_prev_3m_cents:
        drop_ratio = (snap.revenue_prev_3m_cents - snap.revenue_last_3m_cents) / snap.revenue_prev_3m_cents

    rev_contrib = max(0.0, by_col.get("revenue_last_3m_cents", 0.0) + by_col.get("revenue_prev_3m_cents", 0.0))
    days_val = int(snap.days_since_last_order or 0)
    drop_multiplier = 3.2 if days_val <= ADVANCE_WARNING_MAX_DAYS else 1.5
    return {
        "rev_change_ratio": rev_contrib + drop_ratio * drop_multiplier,
        "days_since_last_order": max(0.0, by_col.get("days_since_last_order", 0.0)),
        "overdue_receivables": max(0.0, by_col.get("overdue_receivables", 0.0)),
        "orders_last_3m": max(0.0, by_col.get("orders_last_3m", 0.0)),
    }


def run_churn_model_pipeline(
    snapshots: Sequence[ChurnFeatureSnapshot],
    store: ChurnRiskStore,
    train_cutoff_month: str = "2026-03",
    calculated_at: datetime | None = None,
) -> PipelineRunResult:
    """Train the out-of-time churn model, calibrate Strategy B thresholds on Temporal CV,
    validate against the >60d heuristic, score each active customer's latest snapshot,
    and persist idempotently without duplicating rows."""
    calc_ts = calculated_at or datetime.now(timezone.utc)
    train_df, val_df = split_active_temporal_datasets(snapshots, train_cutoff_month=train_cutoff_month)

    oof_y, oof_p = _compute_oof_predictions(train_df)
    t_medium, t_high = calibrate_strategy_b_thresholds(oof_y, oof_p, target_cv_recall=0.90)

    model = _build_champion_pipeline()
    model.fit(train_df[NUM_COLS + CAT_COLS], train_df["churned_90d"].astype(int).to_numpy())

    healthy_train = train_df.loc[~train_df["churned_90d"], NUM_COLS + CAT_COLS]
    healthy_scaled_matrix = model.named_steps["prep"].transform(healthy_train)
    healthy_ref_scaled = np.median(healthy_scaled_matrix, axis=0)

    if not val_df.empty:
        baseline_flags = (val_df["days_since_last_order"] > 60).astype(float).to_numpy()
        baseline_metrics = _compute_validation_metrics(val_df, baseline_flags, threshold=0.50)
        val_probs = model.predict_proba(val_df[NUM_COLS + CAT_COLS])[:, 1]
        model_metrics = _compute_validation_metrics(val_df, val_probs, threshold=t_high)
    else:
        baseline_metrics = ValidationMetrics(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0)
        model_metrics = ValidationMetrics(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0)

    # Latest snapshot per customer -> keep strictly active buyers (days_since_last_order < 90)
    latest_by_customer: dict[str, ChurnFeatureSnapshot] = {}
    for snap in snapshots:
        prev = latest_by_customer.get(snap.customer_code)
        if prev is None or snap.month >= prev.month:
            latest_by_customer[snap.customer_code] = snap

    active_latest = [
        snap
        for _, snap in sorted(latest_by_customer.items())
        if snap.days_since_last_order is not None and snap.days_since_last_order < 90
    ]

    scored_records: list[ChurnRiskRecord] = []
    if active_latest:
        scoring_df = _snapshots_to_dataframe(active_latest)
        scoring_df["days_since_last_order"] = scoring_df["days_since_last_order"].astype(int)
        probs = model.predict_proba(scoring_df[NUM_COLS + CAT_COLS])[:, 1]

        for idx, snap in enumerate(active_latest):
            prob = float(probs[idx])
            band = classify_risk_band(prob, t_medium=t_medium, t_high=t_high)
            driver_scores = _extract_customer_driver_scores(
                fitted_pipe=model,
                healthy_ref_scaled=healthy_ref_scaled,
                customer_row_df=scoring_df.iloc[[idx]],
                snap=snap,
            )
            reason = build_main_reason_pt(snap, band=band, driver_scores=driver_scores)
            scored_records.append(
                ChurnRiskRecord(
                    customer_code=snap.customer_code,
                    band=band,
                    probability=prob,
                    main_reason=reason,
                    snapshot_month=snap.month,
                    calculated_at=calc_ts,
                )
            )

    store.upsert_active_and_prune(scored_records)

    return PipelineRunResult(
        train_rows=len(train_df),
        validation_rows=len(val_df),
        t_medium=t_medium,
        t_high=t_high,
        baseline_metrics=baseline_metrics,
        model_metrics=model_metrics,
        scored_records=scored_records,
    )


class PostgresChurnRiskStore:
    """PostgreSQL reader for churn_features and transactional writer for churn_risks."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url.split("?", 1)[0]

    def load_snapshots(self) -> list[ChurnFeatureSnapshot]:
        import psycopg

        with psycopg.connect(self._database_url) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT
                        customer_code,
                        month,
                        orders_last_3m,
                        revenue_last_3m_cents,
                        revenue_prev_3m_cents,
                        days_since_last_order,
                        overdue_receivables,
                        segment,
                        churned_90d
                    FROM churn_features
                    ORDER BY month, customer_code
                    """
                )
                return [
                    ChurnFeatureSnapshot(
                        customer_code=str(r[0]),
                        month=str(r[1]),
                        orders_last_3m=int(r[2]),
                        revenue_last_3m_cents=int(r[3]),
                        revenue_prev_3m_cents=int(r[4]),
                        days_since_last_order=int(r[5]) if r[5] is not None else None,
                        overdue_receivables=int(r[6]),
                        segment=str(r[7]),
                        churned_90d=bool(r[8]) if r[8] is not None else None,
                    )
                    for r in cur.fetchall()
                ]

    def upsert_active_and_prune(self, records: Sequence[ChurnRiskRecord]) -> None:
        import psycopg

        upsert_sql = """
            INSERT INTO churn_risks (
                id,
                customer_code,
                band,
                probability,
                main_reason,
                snapshot_month,
                calculated_at,
                created_at,
                updated_at
            )
            VALUES (%s, %s, %s::"ChurnRiskBand", %s, %s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT (customer_code) DO UPDATE SET
                band = EXCLUDED.band,
                probability = EXCLUDED.probability,
                main_reason = EXCLUDED.main_reason,
                snapshot_month = EXCLUDED.snapshot_month,
                calculated_at = EXCLUDED.calculated_at,
                updated_at = CURRENT_TIMESTAMP
        """

        with psycopg.connect(self._database_url) as conn:
            with conn.cursor() as cur:
                if not records:
                    cur.execute("DELETE FROM churn_risks")
                else:
                    active_codes = [r.customer_code for r in records]
                    cur.execute(
                        "DELETE FROM churn_risks WHERE NOT (customer_code = ANY(%s))",
                        (active_codes,),
                    )
                    params = [
                        (
                            str(uuid.uuid4()),
                            r.customer_code,
                            r.band,
                            r.probability,
                            r.main_reason,
                            r.snapshot_month,
                            # The column has no time zone and Prisma reads it as UTC.
                            r.calculated_at.astimezone(timezone.utc).replace(tzinfo=None),
                        )
                        for r in records
                    ]
                    cur.executemany(upsert_sql, params)
            conn.commit()


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Train churn risk model, validate against baseline, and persist active ChurnRisk bands (S2-05).",
    )
    parser.add_argument(
        "--database-url",
        default=os.environ.get("DATABASE_URL"),
        help="PostgreSQL connection string (defaults to DATABASE_URL env var).",
    )
    parser.add_argument(
        "--train-cutoff-month",
        default="2026-03",
        help="Last training month in YYYY-MM format (default: 2026-03).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Train, validate, and score in memory without writing to churn_risks.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    if not args.database_url:
        print(
            "Error: --database-url or DATABASE_URL environment variable is required.",
            file=sys.stderr,
        )
        return 2

    pg_store = PostgresChurnRiskStore(args.database_url)
    snapshots = pg_store.load_snapshots()
    target_store: ChurnRiskStore = InMemoryChurnRiskStore() if args.dry_run else pg_store

    result = run_churn_model_pipeline(
        snapshots=snapshots,
        store=target_store,
        train_cutoff_month=args.train_cutoff_month,
    )

    band_counts = {"HIGH": 0, "MEDIUM": 0, "LOW": 0}
    for rec in result.scored_records:
        band_counts[rec.band] += 1

    mode = "DRY-RUN" if args.dry_run else "PERSISTED"
    print(
        f"[{mode}] train_rows={result.train_rows} | valid_rows={result.validation_rows} | "
        f"t_medium={result.t_medium:.3f} | t_high={result.t_high:.3f} | "
        f"baseline_advance_30d={result.baseline_metrics.advance_30d_recall:.1%} | "
        f"model_advance_30d={result.model_metrics.advance_30d_recall:.1%} | "
        f"model_recall={result.model_metrics.overall_recall:.1%} | "
        f"active_scored={len(result.scored_records)} "
        f"(HIGH={band_counts['HIGH']}, MEDIUM={band_counts['MEDIUM']}, LOW={band_counts['LOW']})"
    )

    high_samples = sorted(
        (r for r in result.scored_records if r.band == "HIGH"),
        key=lambda r: r.probability,
        reverse=True,
    )[:5]
    for sample in high_samples:
        print(
            f"  [HIGH SAMPLE] customer={sample.customer_code} | "
            f"month={sample.snapshot_month} | prob={sample.probability:.3f} | "
            f"reason={sample.main_reason}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
