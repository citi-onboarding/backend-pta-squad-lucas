"""PostgreSQL integration tests for the S2-05 churn risk store (churn_risks)."""

from __future__ import annotations

import os
import subprocess
import time
import uuid
from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path

import psycopg
import pytest

from data.pipeline.churn_model import ChurnRiskRecord, PostgresChurnRiskStore

REPO_ROOT = Path(__file__).resolve().parents[2]


def _wait_for_postgres(dsn: str, timeout_seconds: float = 30.0) -> None:
    deadline = time.monotonic() + timeout_seconds
    last_err: Exception | None = None
    while time.monotonic() < deadline:
        try:
            with psycopg.connect(dsn) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
                    return
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(0.5)
    raise RuntimeError(f"PostgreSQL container did not become ready: {last_err}")


@pytest.fixture(scope="module")
def migrated_postgres_dsn() -> Iterator[str]:
    """Start an ephemeral PostgreSQL 17 container and apply Prisma migrations."""
    container_name = f"s2-05-pg-test-{uuid.uuid4().hex[:8]}"
    subprocess.run(
        [
            "docker",
            "run",
            "-d",
            "--rm",
            "--name",
            container_name,
            "-e",
            "POSTGRES_USER=postgres",
            "-e",
            "POSTGRES_PASSWORD=postgres",
            "-e",
            "POSTGRES_DB=churn_integration",
            "-P",
            "postgres:17-alpine",
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    try:
        port_proc = subprocess.run(
            ["docker", "port", container_name, "5432/tcp"],
            check=True,
            capture_output=True,
            text=True,
        )
        host_port = port_proc.stdout.strip().splitlines()[0].rsplit(":", maxsplit=1)[1]
        dsn = f"postgresql://postgres:postgres@127.0.0.1:{host_port}/churn_integration"
        _wait_for_postgres(dsn)
        env = {**os.environ, "DATABASE_URL": dsn}
        subprocess.run(
            ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"],
            cwd=str(REPO_ROOT),
            env=env,
            check=True,
            capture_output=True,
            text=True,
        )
        yield dsn
    finally:
        subprocess.run(
            ["docker", "rm", "-f", container_name],
            check=False,
            capture_output=True,
            text=True,
        )


FIRST_RUN = datetime(2026, 10, 5, 6, 0, tzinfo=timezone.utc)
SECOND_RUN = datetime(2026, 10, 12, 6, 0, tzinfo=timezone.utc)


def _as_stored(moment: datetime) -> datetime:
    # Prisma reads a TIMESTAMP(3) column as a UTC wall-clock time.
    return moment.astimezone(timezone.utc).replace(tzinfo=None)


def _record(
    code: str,
    band: str,
    probability: float,
    reason: str,
    calculated_at: datetime,
) -> ChurnRiskRecord:
    return ChurnRiskRecord(
        customer_code=code,
        band=band,  # type: ignore[arg-type]
        probability=probability,
        main_reason=reason,
        snapshot_month="2026-10",
        calculated_at=calculated_at,
    )


def _stored_rows(dsn: str) -> list[tuple[str, str, float, str, str, datetime]]:
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT customer_code, band::text, probability, main_reason,
                       snapshot_month, calculated_at
                FROM churn_risks
                ORDER BY customer_code
                """
            )
            return list(cur.fetchall())


def test_repeated_recalculation_updates_rows_in_place_and_removes_customers_no_longer_active(
    migrated_postgres_dsn: str,
) -> None:
    store = PostgresChurnRiskStore(migrated_postgres_dsn)

    store.upsert_active_and_prune(
        [
            _record("C0001", "LOW", 0.05, "Compras regulares e sem sinais recentes de queda", FIRST_RUN),
            _record("C0002", "MEDIUM", 0.14, "Está há 48 dias sem realizar pedidos", FIRST_RUN),
            _record("C0003", "HIGH", 0.31, "Comprou 75% menos nos últimos 3 meses", FIRST_RUN),
        ]
    )
    first = _stored_rows(migrated_postgres_dsn)
    assert [row[0] for row in first] == ["C0001", "C0002", "C0003"]
    assert first[1][1:5] == (
        "MEDIUM",
        pytest.approx(0.14),
        "Está há 48 dias sem realizar pedidos",
        "2026-10",
    )
    assert [row[5] for row in first] == [_as_stored(FIRST_RUN)] * 3

    # C0003 crossed 90 days without ordering and is no longer scored.
    store.upsert_active_and_prune(
        [
            _record("C0001", "LOW", 0.05, "Compras regulares e sem sinais recentes de queda", SECOND_RUN),
            _record("C0002", "HIGH", 0.62, "Possui 2 títulos vencidos em aberto", SECOND_RUN),
        ]
    )
    second = _stored_rows(migrated_postgres_dsn)
    assert [row[0] for row in second] == ["C0001", "C0002"]
    assert second[1][1:4] == ("HIGH", pytest.approx(0.62), "Possui 2 títulos vencidos em aberto")
    assert [row[5] for row in second] == [_as_stored(SECOND_RUN)] * 2


def test_stores_calculated_at_in_utc_when_the_database_uses_another_time_zone(
    migrated_postgres_dsn: str,
) -> None:
    with psycopg.connect(migrated_postgres_dsn, autocommit=True) as conn:
        conn.execute("ALTER DATABASE churn_integration SET timezone TO 'America/Recife'")
    try:
        PostgresChurnRiskStore(migrated_postgres_dsn).upsert_active_and_prune(
            [_record("C0004", "LOW", 0.05, "Compras regulares e sem sinais recentes de queda", FIRST_RUN)]
        )
    finally:
        with psycopg.connect(migrated_postgres_dsn, autocommit=True) as conn:
            conn.execute("ALTER DATABASE churn_integration RESET timezone")

    assert [row[5] for row in _stored_rows(migrated_postgres_dsn)] == [_as_stored(FIRST_RUN)]
