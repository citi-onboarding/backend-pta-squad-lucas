"""PostgreSQL integration tests for S1-07 historical load store and ERP catalog reader."""

from __future__ import annotations

import json
import os
import subprocess
import time
import uuid
from collections.abc import Iterator
from datetime import date
from pathlib import Path

import pandas as pd
import psycopg
import pytest

from data.pipeline import load_history
from data.pipeline.load_history import (
    CLIENTES_FILE,
    PEDIDOS_FILE,
    TITULOS_FILE,
    ErpCatalog,
    HistoricalOrderItemRecord,
    HistoricalReceivableRecord,
    LoadIssueRecord,
    PostgresHistoryStore,
    load_erp_catalog_from_postgres,
    run_pipeline,
)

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
    container_name = f"s1-07-pg-test-{uuid.uuid4().hex[:8]}"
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
            "POSTGRES_DB=history_integration",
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
        dsn = f"postgresql://postgres:postgres@127.0.0.1:{host_port}/history_integration"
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


def test_load_erp_catalog_and_idempotent_postgres_store(
    migrated_postgres_dsn: str,
) -> None:
    """Verify PostgresHistoryStore and ERP catalog SQL match migrated snake_case schema."""
    with psycopg.connect(migrated_postgres_dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO customers (
                    id, erp_id, name, cnpj, city, state, segment, status,
                    credit_limit_cents, erp_seller_name, updated_at
                )
                VALUES (
                    %s, 'C0028', 'Servicos Eletricos Belo Jardim ME', '12345678000195',
                    'Belo Jardim', 'PE', 'Varejo', 'ACTIVE', 5000000, 'Marcos Viana',
                    CURRENT_TIMESTAMP
                )
                """,
                (str(uuid.uuid4()),),
            )
            cur.execute(
                """
                INSERT INTO products (
                    id, erp_id, description, category, unit, list_price_cents,
                    active, updated_at
                )
                VALUES (
                    %s, 'P00010', 'Cabo Flexivel 35mm² Preto', 'Cabos', 'MT',
                    2500, true, CURRENT_TIMESTAMP
                )
                """,
                (str(uuid.uuid4()),),
            )
        conn.commit()

        catalog = load_erp_catalog_from_postgres(conn)
        assert "C0028" in catalog.customers_by_id
        assert "P00010" in catalog.products_by_id

        store = PostgresHistoryStore(conn)
        order_item = HistoricalOrderItemRecord(
            order_number="40480",
            order_date=date(2025, 1, 10),
            customer_erp_id="C0028",
            seller_name="Marcos Viana",
            product_erp_id="P00010",
            description="Cabo Flexivel 35mm² Preto",
            quantity=10,
            unit="MT",
            unit_price_cents=2500,
            total_cents=25000,
            status="INVOICED",
            corrections=["resolved_customer_by_name"],
        )
        receivable = HistoricalReceivableRecord(
            title_number="893951",
            customer_erp_id="C0028",
            order_number="40480",
            installment="1/1",
            amount_cents=25000,
            issue_date=date(2025, 1, 10),
            due_date=date(2025, 2, 10),
            payment_date=None,
            status="REVERSED",
            corrections=["reconciled_with_reversal_entry"],
        )
        issue = LoadIssueRecord(
            source_file="Clientes - Comercial.xlsx",
            row_number=8,
            raw_key="Iluminar Comercio Ltda",
            reason="prospect_not_in_erp",
            raw_payload={"Razão Social": "Iluminar Comercio Ltda"},
        )

        discard = LoadIssueRecord(
            source_file="titulos.csv",
            row_number=12,
            raw_key="893951",
            reason="discarded_reversal_offset_row",
            raw_payload={"id_titulo": "893951"},
            outcome="discarded",
        )

        # Upsert twice to verify idempotency against real PostgreSQL unique constraints
        for _ in range(2):
            store.upsert_order_item(order_item)
            store.upsert_receivable(receivable)
            store.upsert_issue(issue)
            store.upsert_issue(discard)
        conn.commit()

        with conn.cursor() as cur:
            # Filter by this test's keys so other tests in the module can run first.
            cur.execute(
                """
                SELECT COUNT(*), total_cents, status::text FROM historical_order_items
                WHERE order_number = 40480
                GROUP BY total_cents, status
                """
            )
            oi_row = cur.fetchone()
            assert oi_row == (1, 25000, "INVOICED")

            cur.execute(
                """
                SELECT COUNT(*), amount_cents, status::text FROM historical_receivables
                WHERE title_id = 893951
                GROUP BY amount_cents, status
                """
            )
            hr_row = cur.fetchone()
            assert hr_row == (1, 25000, "REVERSED")

            cur.execute(
                """
                SELECT problem_type, resolution FROM load_issues
                WHERE raw_value IN ('Iluminar Comercio Ltda', '893951')
                ORDER BY problem_type
                """
            )
            rows = cur.fetchall()
            assert [row[0] for row in rows] == [
                "discarded_reversal_offset_row",
                "prospect_not_in_erp",
            ]
            # The outcome tells a recorded discard apart from a pending issue.
            assert json.loads(rows[0][1]).get("outcome") == "discarded"
            assert "outcome" not in json.loads(rows[1][1])


def _catalog() -> ErpCatalog:
    return ErpCatalog.from_records(
        customers=[
            {
                "erp_id": "C0028",
                "name": "Construtora Maracatu Ltda",
                "cnpj": "85320070000180",
                "credit_limit_cents": 80000000,
                "status": "BLOCKED",
                "seller_name": "Patrícia Lins",
            },
            {
                "erp_id": "C0067",
                "name": "Serviços Elétricos Belo Jardim ME",
                "cnpj": "43568149000184",
                "credit_limit_cents": 5000000,
                "status": "ACTIVE",
                "seller_name": "Marcos Viana",
            },
        ],
        products=[
            {"erp_id": "P00018", "description": "Disjuntor DIN tripolar 63A"},
            {"erp_id": "P00050", "description": "Interruptor paralelo"},
        ],
    )


def _frames() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Three small files with loaded, corrected, discarded and pending rows."""
    customer = {
        "Cód.": "C0067",
        "Razão Social": "Serviços Elétricos Belo Jardim ME",
        "CNPJ": "43.568.149/0001-84",
        "Cidade/UF": "Recife/PE",
        "Segmento": "Instaladora",
        "Vendedor": "Marcos",
        "Limite": "50.000",
        "Situação": "Ativo",
        "Contato": "Ana",
        "Telefone": "(81) 99999-0000",
        "Últ. atualização": "01/05/2026",
    }
    df_customers = pd.DataFrame(
        [
            customer,
            # ERP prevails on credit limit and status.
            {
                **customer,
                "Cód.": "C0028",
                "Razão Social": "Construtora Maracatu Ltda",
                "CNPJ": "85.320.070/0001-80",
                "Vendedor": "Paty",
                "Limite": "R$ 375.000,00",
            },
            {key: float("nan") for key in customer},
        ]
    )
    order = {
        "Nº Pedido": 40481,
        "Data": "02/01/2025",
        "Cliente": "C0067",
        "Vendedor": "Marcos",
        "Produto": "P00018",
        "Descrição": "Disjuntor DIN tripolar 63A",
        "Qtd": 2,
        "Un": "UN",
        "Preço Unit.": 100.00,
        "Total": float("nan"),
        "Status": "Faturado",
    }
    df_orders = pd.DataFrame(
        [
            order,
            {
                **order,
                "Nº Pedido": 40482,
                "Produto": float("nan"),
                "Descrição": "interruptor paralelo",
            },
            {
                **order,
                "Nº Pedido": 40483,
                "Produto": float("nan"),
                "Descrição": "Produto Fantasma",
            },
        ]
    )
    receivable = {
        "id_titulo": "900401",
        "id_cliente": "C0067",
        "num_pedido": "40481",
        "parcela": "1/1",
        "valor": "200,00",
        "data_emissao": "02/01/2025",
        "data_vencimento": "01/02/2025",
        "data_pagamento": "01/02/2025",
        "status": "Pago",
    }
    df_receivables = pd.DataFrame(
        [
            receivable,
            {
                **receivable,
                "id_titulo": "900402",
                "id_cliente": "Serviços Elétricos Belo Jardim ME",
                "status": "Em aberto",
            },
            {**receivable, "id_titulo": "900403", "id_cliente": float("nan")},
        ]
    )
    return df_customers, df_orders, df_receivables


def _summaries(conn: psycopg.Connection, run_id: str) -> dict[str, tuple]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT source_file, read_count, loaded_count, corrected_count,
                   discarded_count, pending_count, corrections_by_type
            FROM load_file_summaries
            WHERE run_id = %s
            """,
            (run_id,),
        )
        return {row[0]: tuple(row[1:]) for row in cur.fetchall()}


def _account_counts(accounts: list) -> dict[str, tuple]:
    return {
        acc.source_file: (
            acc.read_count,
            acc.loaded_count,
            acc.corrected_count,
            acc.discarded_count,
            acc.pending_count,
            acc.corrections_by_type,
        )
        for acc in accounts
    }


def _summary_total(conn: psycopg.Connection) -> int:
    with conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) FROM load_file_summaries")
        return int(cur.fetchone()[0])


def test_a_run_records_one_summary_per_file(migrated_postgres_dsn: str) -> None:
    run_id = str(uuid.uuid4())
    with psycopg.connect(migrated_postgres_dsn) as conn:
        summary = run_pipeline(
            *_frames(), _catalog(), PostgresHistoryStore(conn, run_id=run_id)
        )
        conn.commit()

        recorded = _summaries(conn, run_id)

    assert set(recorded) == {CLIENTES_FILE, PEDIDOS_FILE, TITULOS_FILE}
    assert recorded == _account_counts(summary.accounts)
    assert recorded[PEDIDOS_FILE] == (3, 2, 1, 0, 1, {"product_resolved_by_description": 1})
    assert recorded[CLIENTES_FILE][2] == 1
    assert recorded[CLIENTES_FILE][5] == {
        "erp_override_credit_limit": 1,
        "erp_override_status": 1,
    }
    for read, loaded, _corrected, discarded, pending, _types in recorded.values():
        assert read == loaded + discarded + pending


def test_running_again_does_not_double_the_numbers(migrated_postgres_dsn: str) -> None:
    first_run, second_run = str(uuid.uuid4()), str(uuid.uuid4())
    with psycopg.connect(migrated_postgres_dsn) as conn:
        run_pipeline(*_frames(), _catalog(), PostgresHistoryStore(conn, run_id=first_run))
        conn.commit()
        run_pipeline(*_frames(), _catalog(), PostgresHistoryStore(conn, run_id=second_run))
        conn.commit()

        first = _summaries(conn, first_run)
        second = _summaries(conn, second_run)
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT run_id FROM load_file_summaries
                WHERE run_id IN (%s, %s)
                ORDER BY created_at DESC, run_id DESC
                LIMIT 1
                """,
                (first_run, second_run),
            )
            latest = cur.fetchone()

    assert len(first) == 3
    assert second == first
    assert latest == (second_run,)


def test_dry_run_records_no_summary(
    migrated_postgres_dsn: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    df_customers, df_orders, df_receivables = _frames()
    df_customers.to_excel(tmp_path / CLIENTES_FILE, startrow=2, index=False)
    df_orders.to_excel(tmp_path / PEDIDOS_FILE, startrow=3, index=False)
    df_receivables.to_csv(tmp_path / TITULOS_FILE, sep=";", index=False, encoding="utf-8-sig")
    argv = ["load_history", "--raw-dir", str(tmp_path), "--database-url", migrated_postgres_dsn]

    with psycopg.connect(migrated_postgres_dsn) as conn:
        before = _summary_total(conn)
    monkeypatch.setattr("sys.argv", [*argv, "--dry-run"])
    load_history.main()
    with psycopg.connect(migrated_postgres_dsn) as conn:
        after_dry_run = _summary_total(conn)

    # Control: the same files without --dry-run do reach this database.
    monkeypatch.setattr("sys.argv", argv)
    load_history.main()
    with psycopg.connect(migrated_postgres_dsn) as conn:
        after_real_run = _summary_total(conn)
    capsys.readouterr()

    assert after_dry_run == before
    assert after_real_run == before + 3


def test_issue_outcome_and_original_row_are_written(migrated_postgres_dsn: str) -> None:
    pending = LoadIssueRecord(
        source_file=TITULOS_FILE,
        row_number=9415,
        raw_key="894362",
        reason="missing_customer_id",
        raw_payload={"id_titulo": "894362", "id_cliente": None, "valor": "7017,28"},
    )
    discarded = LoadIssueRecord(
        source_file=TITULOS_FILE,
        row_number=9416,
        raw_key="900001",
        reason="discarded_duplicate_after_cleaning",
        raw_payload={"id_titulo": "900001", "valor": "1000.00"},
        outcome="discarded",
    )
    prevailed = LoadIssueRecord(
        source_file=CLIENTES_FILE,
        row_number=9417,
        raw_key="R$ 375.000,00",
        reason="erp_override_credit_limit",
        raw_payload={"Cód.": "C0028", "Limite": "R$ 375.000,00"},
        outcome="erp_prevailed",
    )
    older_payload = {"id_titulo": "894362"}
    run_id = str(uuid.uuid4())

    with psycopg.connect(migrated_postgres_dsn) as conn:
        # A run before S3-10 recorded the pending issue without outcome and row;
        # this run finds it again and must fill both on conflict.
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO load_issues (
                    id, run_id, source_file, row_number, problem_type, raw_value, resolution
                )
                VALUES (%s, %s, %s, 9415, 'missing_customer_id', '894362', %s)
                """,
                (
                    str(uuid.uuid4()),
                    str(uuid.uuid4()),
                    TITULOS_FILE,
                    json.dumps(older_payload),
                ),
            )
        store = PostgresHistoryStore(conn, run_id=run_id)
        for issue in (pending, discarded, prevailed):
            store.upsert_issue(issue)
        conn.commit()

        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT row_number, run_id, outcome::text, row_payload, raw_value, resolution
                FROM load_issues
                WHERE row_number IN (9415, 9416, 9417)
                ORDER BY row_number
                """
            )
            rows = cur.fetchall()

    assert [(row[0], row[1], row[2], row[3]) for row in rows] == [
        (9415, run_id, "PENDING", pending.raw_payload),
        (9416, run_id, "DISCARDED", discarded.raw_payload),
        (9417, run_id, "ERP_PREVAILED", prevailed.raw_payload),
    ]
    # The original row keeps the column order of the spreadsheet.
    assert [list(row[3]) for row in rows] == [
        list(issue.raw_payload) for issue in (pending, discarded, prevailed)
    ]
    # raw_value and resolution keep today's shape.
    assert [row[4] for row in rows] == ["894362", "900001", "R$ 375.000,00"]
    assert [json.loads(row[5]) for row in rows] == [
        pending.raw_payload,
        {"outcome": "discarded", "row": discarded.raw_payload},
        {"outcome": "erp_prevailed", "row": prevailed.raw_payload},
    ]


def test_rolled_back_run_leaves_no_summary(migrated_postgres_dsn: str) -> None:
    run_id = str(uuid.uuid4())
    with psycopg.connect(migrated_postgres_dsn) as conn:
        run_pipeline(*_frames(), _catalog(), PostgresHistoryStore(conn, run_id=run_id))
        # Control: the summaries are part of this transaction before it ends.
        inside_transaction = len(_summaries(conn, run_id))
        conn.rollback()

    with psycopg.connect(migrated_postgres_dsn) as conn:
        after_rollback = _summaries(conn, run_id)

    assert inside_transaction == 3
    assert after_rollback == {}
