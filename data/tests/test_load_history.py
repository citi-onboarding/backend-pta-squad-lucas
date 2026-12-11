from dataclasses import replace
from datetime import date, datetime

import pandas as pd
import pytest

from data.pipeline.load_history import (
    CLIENTES_FILE,
    PEDIDOS_FILE,
    TITULOS_FILE,
    LoadIssueRecord,
    ErpCatalog,
    InMemoryHistoryStore,
    PostgresHistoryStore,
    UnbalancedLoadError,
    audit_customers_sheet,
    calculate_net_sales_cents,
    print_report,
    process_orders_sheet,
    process_receivables_csv,
    run_pipeline,
)


def _pending(issues: list[LoadIssueRecord]) -> list[LoadIssueRecord]:
    return [issue for issue in issues if issue.outcome == "pending"]


def _recorded(issues: list[LoadIssueRecord], outcome: str) -> list[tuple[int, str]]:
    return sorted(
        (issue.row_number, issue.reason) for issue in issues if issue.outcome == outcome
    )


def _sample_catalog() -> ErpCatalog:
    return ErpCatalog.from_records(
        customers=[
            {
                "erp_id": "C0028",
                "name": "Construtora Maracatu Ltda",
                "cnpj": "85320070000180",
                "credit_limit_cents": 80000000,  # R$ 800.000,00 no ERP (diverge da planilha)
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
            {
                "erp_id": "C0010",
                "name": "Comercial Duplicada Ltda",
                "cnpj": "11111111000101",
                "credit_limit_cents": 1000000,
                "status": "ACTIVE",
                "seller_name": "Juliana Freitas",
            },
            {
                "erp_id": "C0011",
                "name": "Comercial Duplicada LTDA",
                "cnpj": "22222222000102",
                "credit_limit_cents": 2000000,
                "status": "ACTIVE",
                "seller_name": "Juliana Freitas",
            },
        ],
        products=[
            {"erp_id": "P00018", "description": "Disjuntor DIN tripolar 63A"},
            {"erp_id": "P00050", "description": "Interruptor paralelo"},
        ],
    )


class TestOrderPipelineAndDeduplication:
    def test_deduplicates_after_cleaning_different_formats(self):
        df = pd.DataFrame(
            [
                {
                    "Nº Pedido": 40541,
                    "Data": datetime(2025, 1, 10),
                    "Cliente": "C0067",
                    "Vendedor": "Marcos",
                    "Produto": "P00018",
                    "Descrição": "Disjuntor DIN tripolar 63A",
                    "Qtd": 9,
                    "Un": "UN",
                    "Preço Unit.": 52.13,
                    "Total": float("nan"),
                    "Status": "Faturado",
                },
                {
                    "Nº Pedido": 40541,
                    "Data": "10.01.2025",
                    "Cliente": "c0067",
                    "Vendedor": "Marcos V.",
                    "Produto": "P00018",
                    "Descrição": "Disjuntor DIN tripolar 63A",
                    "Qtd": "9 un",
                    "Un": "UN",
                    "Preço Unit.": 52.13,
                    "Total": float("nan"),
                    "Status": "FATURADO",
                },
            ]
        )

        items, issues, account = process_orders_sheet(df, _sample_catalog())

        assert len(items) == 1
        assert items[0].total_cents == 9 * 5213
        assert _pending(issues) == []
        # RN-16: the discarded copy is recorded with its reason.
        assert _recorded(issues, "discarded") == [(2, "discarded_duplicate_after_cleaning")]
        assert account.read_count == 2
        assert account.loaded_count == 1
        assert account.discarded_count == 1
        assert account.pending_count == 0
        assert account.is_balanced

    def test_resolves_unique_customer_name_and_null_product_and_flags_unresolved(self):
        df = pd.DataFrame(
            [
                # Cliente por nome (match único -> C0067) e Produto nulo (match único -> P00018)
                {
                    "Nº Pedido": 40481,
                    "Data": "02/01/2025",
                    "Cliente": "Serviços Elétricos Belo Jardim ME",
                    "Vendedor": "Marcos V.",
                    "Produto": float("nan"),
                    "Descrição": "disjuntor din tripolar 63a",
                    "Qtd": 2,
                    "Un": "UN",
                    "Preço Unit.": 100.00,
                    "Total": float("nan"),
                    "Status": "Faturado",
                },
                # Cliente ambíguo (C0010 e C0011) -> pendência
                {
                    "Nº Pedido": 40482,
                    "Data": "02/01/2025",
                    "Cliente": "Comercial Duplicada Ltda",
                    "Vendedor": "Juliana",
                    "Produto": "P00050",
                    "Descrição": "Interruptor paralelo",
                    "Qtd": 5,
                    "Un": "UN",
                    "Preço Unit.": 10.00,
                    "Total": float("nan"),
                    "Status": "Faturado",
                },
                # Produto inexistente -> pendência
                {
                    "Nº Pedido": 40483,
                    "Data": "02/01/2025",
                    "Cliente": "C0067",
                    "Vendedor": "Marcos",
                    "Produto": float("nan"),
                    "Descrição": "Produto Fantasma XYZ",
                    "Qtd": 1,
                    "Un": "UN",
                    "Preço Unit.": 50.00,
                    "Total": float("nan"),
                    "Status": "Faturado",
                },
            ]
        )

        items, issues, account = process_orders_sheet(df, _sample_catalog())

        assert len(items) == 1
        assert items[0].customer_erp_id == "C0067"
        assert items[0].product_erp_id == "P00018"
        assert "customer_resolved_by_name" in items[0].corrections
        assert "product_resolved_by_description" in items[0].corrections

        reasons = {issue.reason for issue in issues}
        assert reasons == {"customer_ambiguous_match", "product_no_match"}
        assert account.read_count == 3
        assert account.loaded_count == 1
        assert account.pending_count == 2
        assert account.is_balanced

    def test_cancelled_orders_are_marked_and_excluded_from_net_sales(self):
        df = pd.DataFrame(
            [
                {
                    "Nº Pedido": 50001,
                    "Data": "2025-05-01",
                    "Cliente": "C0067",
                    "Vendedor": "Marcos",
                    "Produto": "P00050",
                    "Descrição": "Interruptor paralelo",
                    "Qtd": 10,
                    "Un": "UN",
                    "Preço Unit.": 10.00,
                    "Total": float("nan"),
                    "Status": "Faturado",
                },
                {
                    "Nº Pedido": 50002,
                    "Data": "2025-05-02",
                    "Cliente": "C0067",
                    "Vendedor": "Marcos",
                    "Produto": "P00018",
                    "Descrição": "Disjuntor DIN tripolar 63A",
                    "Qtd": 5,
                    "Un": "UN",
                    "Preço Unit.": 100.00,
                    "Total": float("nan"),
                    "Status": "cancelado ",
                },
            ]
        )

        items, issues, account = process_orders_sheet(df, _sample_catalog())

        assert len(items) == 2
        assert len(issues) == 0
        assert {item.status for item in items} == {"INVOICED", "CANCELLED"}
        # Apenas o faturado (10 * R$ 10,00 = 10000 centavos) conta nas vendas
        assert calculate_net_sales_cents(items) == 10000
        assert account.is_balanced


class TestReceivablesReconciliation:
    def test_reconciles_reversals_flags_conflicts_and_deduplicates_exact_copies(self):
        df = pd.DataFrame(
            [
                # Par idêntico após limpeza -> 1 carregada + 1 descartada
                {
                    "id_titulo": "900001",
                    "id_cliente": "C0067",
                    "num_pedido": "40481",
                    "parcela": "01/02",
                    "valor": "1.000,00",
                    "data_emissao": "02/01/2025",
                    "data_vencimento": "01/02/2025",
                    "data_pagamento": "01/02/2025",
                    "status": "Pago",
                },
                {
                    "id_titulo": "900001",
                    "id_cliente": "c0067",
                    "num_pedido": "40481",
                    "parcela": "1 de 2",
                    "valor": "1000.00",
                    "data_emissao": "2025-01-02",
                    "data_vencimento": "2025-02-01",
                    "data_pagamento": "2025-02-01",
                    "status": "PAGO",
                },
                # Par de estorno (positivo Pago + negativo Estornado) -> 1 REVERSED + 1 descartada
                {
                    "id_titulo": "893993",
                    "id_cliente": "C0067",
                    "num_pedido": "40504",
                    "parcela": "2/3",
                    "valor": "5.542,18",
                    "data_emissao": "07/01/2025",
                    "data_vencimento": "08/03/2025",
                    "data_pagamento": "08/03/2025",
                    "status": "pago",
                },
                {
                    "id_titulo": "893993",
                    "id_cliente": "C0067",
                    "num_pedido": "40504",
                    "parcela": "2/3",
                    "valor": "-5542,18",
                    "data_emissao": "07/01/2025",
                    "data_vencimento": "08/03/2025",
                    "data_pagamento": float("nan"),
                    "status": "Estornado",
                },
                # Conflito real de valor no mesmo id_titulo -> 2 pendências
                {
                    "id_titulo": "895947",
                    "id_cliente": "C0067",
                    "num_pedido": "41735",
                    "parcela": "1/3",
                    "valor": "3173,35",
                    "data_emissao": "28/06/2025",
                    "data_vencimento": "28/07/2025",
                    "data_pagamento": "28/07/2025",
                    "status": "Pago",
                },
                {
                    "id_titulo": "895947",
                    "id_cliente": "C0067",
                    "num_pedido": "41735",
                    "parcela": "1/3",
                    "valor": "3490,68",
                    "data_emissao": "28/06/2025",
                    "data_vencimento": "28/07/2025",
                    "data_pagamento": "28/07/2025",
                    "status": "Pago",
                },
                # Cliente nulo -> pendência
                {
                    "id_titulo": "894362",
                    "id_cliente": float("nan"),
                    "num_pedido": "40718",
                    "parcela": "1/1",
                    "valor": "7017,28",
                    "data_emissao": "10/02/2025",
                    "data_vencimento": "10/03/2025",
                    "data_pagamento": "10/03/2025",
                    "status": "Pago",
                },
            ]
        )

        receivables, issues, account = process_receivables_csv(df, _sample_catalog())

        by_id = {r.title_number: r for r in receivables}
        assert set(by_id.keys()) == {"900001", "893993"}
        assert by_id["900001"].status == "PAID"
        assert by_id["893993"].status == "REVERSED"
        assert by_id["893993"].amount_cents == 554218
        assert "reconciled_with_reversal_entry" in by_id["893993"].corrections

        issue_reasons = [i.reason for i in issues]
        assert issue_reasons.count("conflicting_duplicate_title") == 2
        assert issue_reasons.count("missing_customer_id") == 1
        assert len(_pending(issues)) == 3
        # RN-16: the exact copy and the offsetting reversal row are recorded.
        assert _recorded(issues, "discarded") == [
            (2, "discarded_duplicate_after_cleaning"),
            (4, "discarded_reversal_offset_row"),
        ]

        assert account.read_count == 7
        assert account.loaded_count == 2
        assert account.discarded_count == 2
        assert account.pending_count == 3
        assert account.is_balanced


class TestCustomerAuditAndRn09:
    def test_erp_wins_on_divergence_and_noise_rows_are_discarded(self):
        df = pd.DataFrame(
            [
                # Diverge do ERP em limite (375 mil vs 800 mil) e status (Ativo vs BLOCKED)
                {
                    "Cód.": "C0028",
                    "Razão Social": "Construtora Maracatu Ltda",
                    "CNPJ": "85.320.070/0001-80",
                    "Cidade/UF": "recife",
                    "Segmento": "Construtora",
                    "Vendedor": "Paty",
                    "Limite": "R$ 375.000,00",
                    "Situação": "Ativo",
                    "Contato": "Cláudia",
                    "Telefone": "(81) 98111-2544",
                    "Últ. atualização": datetime(2026, 3, 2),
                },
                # Linha 100% vazia -> descartada
                {
                    "Cód.": float("nan"),
                    "Razão Social": float("nan"),
                    "CNPJ": float("nan"),
                    "Cidade/UF": float("nan"),
                    "Segmento": float("nan"),
                    "Vendedor": float("nan"),
                    "Limite": float("nan"),
                    "Situação": float("nan"),
                    "Contato": float("nan"),
                    "Telefone": float("nan"),
                    "Últ. atualização": float("nan"),
                },
                # Rodapé TOTAL -> descartada
                {
                    "Cód.": "TOTAL",
                    "Razão Social": float("nan"),
                    "CNPJ": float("nan"),
                    "Cidade/UF": float("nan"),
                    "Segmento": float("nan"),
                    "Vendedor": float("nan"),
                    "Limite": float("nan"),
                    "Situação": float("nan"),
                    "Contato": float("nan"),
                    "Telefone": float("nan"),
                    "Últ. atualização": float("nan"),
                },
                # Prospect sem código nem CNPJ -> pendência
                {
                    "Cód.": float("nan"),
                    "Razão Social": "Elétrica Cabo Branco Ltda",
                    "CNPJ": float("nan"),
                    "Cidade/UF": "João Pessoa/PB",
                    "Segmento": "Revenda",
                    "Vendedor": "Rodrigo",
                    "Limite": float("nan"),
                    "Situação": "Prospect",
                    "Contato": "Edson",
                    "Telefone": float("nan"),
                    "Últ. atualização": datetime(2026, 8, 12),
                },
            ]
        )

        reconciled, issues, account = audit_customers_sheet(df, _sample_catalog())

        assert len(reconciled) == 1
        # RN-09: prevalecem os valores do ERP
        assert reconciled[0]["credit_limit_cents"] == 80000000
        assert reconciled[0]["status"] == "BLOCKED"
        assert "erp_override_credit_limit" in reconciled[0]["divergences"]
        assert "erp_override_status" in reconciled[0]["divergences"]

        pending = _pending(issues)
        assert len(pending) == 1
        assert pending[0].reason == "prospect_not_in_erp"
        # RN-16: empty and footer rows are recorded as discarded.
        assert _recorded(issues, "discarded") == [
            (2, "discarded_noise_row"),
            (3, "discarded_noise_row"),
        ]
        # RN-09: each divergence is recorded with the spreadsheet value.
        divergences = {
            issue.reason: issue.raw_key for issue in issues if issue.outcome == "erp_prevailed"
        }
        assert divergences == {
            "erp_override_credit_limit": "R$ 375.000,00",
            "erp_override_status": "Ativo",
        }
        assert all(issue.row_number == 1 for issue in issues if issue.outcome == "erp_prevailed")

        assert account.read_count == 4
        assert account.loaded_count == 1
        assert account.discarded_count == 2
        assert account.pending_count == 1
        assert account.is_balanced


class TestPipelineIdempotency:
    def test_running_pipeline_twice_does_not_duplicate_records_or_issues(self):
        catalog = _sample_catalog()
        store = InMemoryHistoryStore()

        df_customers = pd.DataFrame(
            [
                {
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
                    "Últ. atualização": datetime(2026, 5, 1),
                }
            ]
        )
        df_orders = pd.DataFrame(
            [
                {
                    "Nº Pedido": 40481,
                    "Data": date(2025, 1, 2),
                    "Cliente": "C0067",
                    "Vendedor": "Marcos",
                    "Produto": "P00050",
                    "Descrição": "Interruptor paralelo",
                    "Qtd": 3,
                    "Un": "UN",
                    "Preço Unit.": 10.50,
                    "Total": float("nan"),
                    "Status": "Faturado",
                }
            ]
        )
        df_receivables = pd.DataFrame(
            [
                {
                    "id_titulo": "893950",
                    "id_cliente": "C0067",
                    "num_pedido": "40481",
                    "parcela": "1/1",
                    "valor": "31,50",
                    "data_emissao": "02/01/2025",
                    "data_vencimento": "01/02/2025",
                    "data_pagamento": "01/02/2025",
                    "status": "Pago",
                },
                {
                    "id_titulo": "894362",
                    "id_cliente": float("nan"),
                    "num_pedido": "40718",
                    "parcela": "1/1",
                    "valor": "500,00",
                    "data_emissao": "02/01/2025",
                    "data_vencimento": "01/02/2025",
                    "data_pagamento": "01/02/2025",
                    "status": "Pago",
                },
            ]
        )

        first_summary = run_pipeline(df_customers, df_orders, df_receivables, catalog, store)
        counts_after_first = store.counts()

        second_summary = run_pipeline(df_customers, df_orders, df_receivables, catalog, store)
        counts_after_second = store.counts()

        assert counts_after_first == {"order_items": 1, "receivables": 1, "issues": 1}
        assert counts_after_second == counts_after_first
        assert all(acc.is_balanced for acc in first_summary.accounts)
        assert all(acc.is_balanced for acc in second_summary.accounts)

    def test_recorded_discards_are_not_duplicated_by_a_second_run(self):
        catalog = _sample_catalog()
        store = InMemoryHistoryStore()
        order = {
            "Nº Pedido": 40481,
            "Data": date(2025, 1, 2),
            "Cliente": "C0067",
            "Vendedor": "Marcos",
            "Produto": "P00050",
            "Descrição": "Interruptor paralelo",
            "Qtd": 3,
            "Un": "UN",
            "Preço Unit.": 10.50,
            "Total": float("nan"),
            "Status": "Faturado",
        }
        df_orders = pd.DataFrame([order, {**order, "Status": "FATURADO"}])
        empty = pd.DataFrame(columns=["Cód."])
        empty_receivables = pd.DataFrame(columns=["id_titulo"])

        run_pipeline(empty, df_orders, empty_receivables, catalog, store)
        first = store.counts()
        run_pipeline(empty, df_orders, empty_receivables, catalog, store)

        assert first == {"order_items": 1, "receivables": 0, "issues": 1}
        assert store.counts() == first


class TestReceivableOrderNumber:
    def test_receivable_without_numeric_order_number_is_pending(self):
        base = {
            "id_cliente": "C0067",
            "parcela": "1/1",
            "valor": "100,00",
            "data_emissao": "02/01/2025",
            "data_vencimento": "01/02/2025",
            "data_pagamento": "01/02/2025",
            "status": "Pago",
        }
        df = pd.DataFrame(
            [
                {**base, "id_titulo": "900101", "num_pedido": "40481"},
                {**base, "id_titulo": "900102", "num_pedido": float("nan")},
                {**base, "id_titulo": "900103", "num_pedido": "PED-41"},
            ]
        )

        receivables, issues, account = process_receivables_csv(df, _sample_catalog())

        assert [r.title_number for r in receivables] == ["900101"]
        assert sorted((i.row_number, i.reason) for i in _pending(issues)) == [
            (2, "missing_order_number"),
            (3, "invalid_order_number"),
        ]
        assert account.loaded_count == 1
        assert account.pending_count == 2
        assert account.is_balanced


def _order_row(**overrides: object) -> dict[str, object]:
    return {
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
        **overrides,
    }


def _customer_row(**overrides: object) -> dict[str, object]:
    return {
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
        "Últ. atualização": datetime(2026, 5, 1),
        **overrides,
    }


def _receivable_row(**overrides: object) -> dict[str, object]:
    return {
        "id_titulo": "900001",
        "id_cliente": "C0067",
        "num_pedido": "40481",
        "parcela": "1/1",
        "valor": "100,00",
        "data_emissao": "02/01/2025",
        "data_vencimento": "01/02/2025",
        "data_pagamento": "01/02/2025",
        "status": "Pago",
        **overrides,
    }


class TestCorrectedRowsAreCounted:
    def test_order_item_resolved_by_description_counts_as_loaded_and_corrected(self):
        df = pd.DataFrame(
            [
                _order_row(
                    **{
                        "Nº Pedido": 40481,
                        "Produto": float("nan"),
                        "Descrição": "interruptor paralelo",
                    }
                ),
                _order_row(**{"Nº Pedido": 40482}),
            ]
        )

        items, _, account = process_orders_sheet(df, _sample_catalog())

        assert [item.corrections for item in items] == [["product_resolved_by_description"], []]
        assert account.loaded_count == 2
        assert account.corrected_count == 1
        assert account.corrections_by_type == {"product_resolved_by_description": 1}
        assert account.is_balanced

    def test_row_loaded_without_corrections_is_not_corrected(self):
        df = pd.DataFrame([_order_row()])

        items, _, account = process_orders_sheet(df, _sample_catalog())

        assert len(items) == 1
        assert account.loaded_count == 1
        assert account.corrected_count == 0
        assert account.corrections_by_type == {}
        assert account.is_balanced

    def test_customer_with_divergences_is_corrected_once_and_counted_once_per_type(self):
        df = pd.DataFrame(
            [
                # Diverges on credit limit and status: one corrected row, two types.
                _customer_row(
                    **{
                        "Cód.": "C0028",
                        "Razão Social": "Construtora Maracatu Ltda",
                        "CNPJ": "85.320.070/0001-80",
                        "Vendedor": "Paty",
                        "Limite": "R$ 375.000,00",
                        "Situação": "Ativo",
                        "Últ. atualização": datetime(2026, 3, 2),
                    }
                ),
                # Older copy of C0028 with the same divergences: discarded, not counted.
                _customer_row(
                    **{
                        "Cód.": "C0028",
                        "Razão Social": "Construtora Maracatu Ltda",
                        "CNPJ": "85.320.070/0001-80",
                        "Vendedor": "Paty",
                        "Limite": "R$ 375.000,00",
                        "Situação": "Ativo",
                        "Últ. atualização": datetime(2025, 3, 2),
                    }
                ),
                # Diverges only on credit limit.
                _customer_row(
                    **{
                        "Cód.": "C0010",
                        "Razão Social": "Comercial Duplicada Ltda",
                        "CNPJ": "11.111.111/0001-01",
                        "Vendedor": float("nan"),
                        "Limite": "R$ 12.000,00",
                        "Situação": "Ativo",
                    }
                ),
                # Matches the ERP: loaded, not corrected.
                _customer_row(),
            ]
        )

        reconciled, _, account = audit_customers_sheet(df, _sample_catalog())

        assert {entry["erp_id"]: entry["divergences"] for entry in reconciled} == {
            "C0028": ["erp_override_credit_limit", "erp_override_status"],
            "C0010": ["erp_override_credit_limit"],
            "C0067": [],
        }
        assert account.loaded_count == 3
        assert account.discarded_count == 1
        assert account.corrected_count == 2
        assert account.corrections_by_type == {
            "erp_override_credit_limit": 2,
            "erp_override_status": 1,
        }
        assert account.is_balanced

    def test_receivable_corrections_are_counted_by_type(self):
        by_name = "Serviços Elétricos Belo Jardim ME"
        df = pd.DataFrame(
            [
                _receivable_row(id_titulo="900201", id_cliente=by_name),
                _receivable_row(id_titulo="900202", id_cliente=by_name),
                # Open with a payment date: status reconciled to PAID.
                _receivable_row(id_titulo="900203", id_cliente=by_name, status="Em aberto"),
            ]
        )

        receivables, _, account = process_receivables_csv(df, _sample_catalog())

        assert [r.corrections for r in receivables] == [
            ["customer_resolved_by_name"],
            ["customer_resolved_by_name"],
            ["customer_resolved_by_name", "status_reconciled_from_payment_date"],
        ]
        assert account.loaded_count == 3
        assert account.corrected_count == 3
        assert account.corrections_by_type == {
            "customer_resolved_by_name": 3,
            "status_reconciled_from_payment_date": 1,
        }
        assert account.is_balanced

    def test_reconciled_reversal_counts_one_corrected_row_and_ignores_the_offset_row(self):
        by_name = "Serviços Elétricos Belo Jardim ME"
        df = pd.DataFrame(
            [
                _receivable_row(id_titulo="893993", id_cliente=by_name, valor="5.542,18"),
                _receivable_row(
                    id_titulo="893993",
                    id_cliente=by_name,
                    valor="-5542,18",
                    data_pagamento=float("nan"),
                    status="Estornado",
                ),
            ]
        )

        receivables, _, account = process_receivables_csv(df, _sample_catalog())

        assert [r.corrections for r in receivables] == [
            ["customer_resolved_by_name", "reconciled_with_reversal_entry"]
        ]
        assert account.loaded_count == 1
        assert account.discarded_count == 1
        assert account.corrected_count == 1
        assert account.corrections_by_type == {
            "customer_resolved_by_name": 1,
            "reconciled_with_reversal_entry": 1,
        }
        assert account.is_balanced


def _corrected_pipeline_frames() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    df_customers = pd.DataFrame(
        [
            _customer_row(),
            _customer_row(
                **{
                    "Cód.": "C0010",
                    "Razão Social": "Comercial Duplicada Ltda",
                    "CNPJ": "11.111.111/0001-01",
                    "Vendedor": float("nan"),
                    "Limite": "R$ 12.000,00",
                }
            ),
        ]
    )
    df_orders = pd.DataFrame(
        [_order_row(Produto=float("nan"), **{"Descrição": "interruptor paralelo"})]
    )
    df_receivables = pd.DataFrame(
        [
            _receivable_row(id_titulo="900301"),
            _receivable_row(id_titulo="900302", id_cliente=float("nan")),
        ]
    )
    return df_customers, df_orders, df_receivables


class TestFileSummaryReachesTheStoreAndTheTerminal:
    def test_in_memory_store_keeps_one_summary_per_file_equal_to_the_accounts(self):
        store = InMemoryHistoryStore()

        summary = run_pipeline(*_corrected_pipeline_frames(), _sample_catalog(), store)

        assert set(store.summaries) == {CLIENTES_FILE, PEDIDOS_FILE, TITULOS_FILE}
        assert store.summaries == {acc.source_file: acc for acc in summary.accounts}
        assert store.summaries[PEDIDOS_FILE].corrected_count == 1
        assert store.summaries[CLIENTES_FILE].corrections_by_type == {
            "erp_override_credit_limit": 1
        }
        assert all(acc.is_balanced for acc in store.summaries.values())

    def test_a_second_run_replaces_the_summaries_instead_of_adding_to_them(self):
        store = InMemoryHistoryStore()
        frames = _corrected_pipeline_frames()

        run_pipeline(*frames, _sample_catalog(), store)
        second = run_pipeline(*frames, _sample_catalog(), store)

        assert len(store.summaries) == 3
        assert store.summaries == {acc.source_file: acc for acc in second.accounts}

    def test_terminal_line_prints_corrected_between_loaded_and_discarded(self, capsys):
        summary = run_pipeline(
            *_corrected_pipeline_frames(), _sample_catalog(), InMemoryHistoryStore()
        )

        print_report(summary)

        lines = capsys.readouterr().out.splitlines()
        assert (
            f"- {CLIENTES_FILE}: lidas=2 | carregadas=2 | corrigidas=1 | "
            "descartadas=0 | pendentes=0 [OK]"
        ) in lines
        assert (
            f"- {PEDIDOS_FILE}: lidas=1 | carregadas=1 | corrigidas=1 | "
            "descartadas=0 | pendentes=0 [OK]"
        ) in lines
        assert (
            f"- {TITULOS_FILE}: lidas=2 | carregadas=1 | corrigidas=0 | "
            "descartadas=0 | pendentes=1 [OK]"
        ) in lines


class TestOnlyBalancedRunsAreRecorded:
    """Spec "Per-file summary of each run": read = loaded + discarded + pending."""

    def test_an_unbalanced_account_stops_the_run_before_anything_is_written(
        self, monkeypatch
    ):
        def unbalanced_receivables(df, erp_catalog):
            records, issues, account = process_receivables_csv(df, erp_catalog)
            return records, issues, replace(account, read_count=account.read_count + 1)

        monkeypatch.setattr(
            "data.pipeline.load_history.process_receivables_csv", unbalanced_receivables
        )
        store = InMemoryHistoryStore()

        with pytest.raises(UnbalancedLoadError, match=TITULOS_FILE):
            run_pipeline(*_corrected_pipeline_frames(), _sample_catalog(), store)

        assert store.summaries == {}
        assert store.counts() == {"order_items": 0, "receivables": 0, "issues": 0}

    def test_a_balanced_account_is_recorded(self):
        store = InMemoryHistoryStore()

        run_pipeline(*_corrected_pipeline_frames(), _sample_catalog(), store)

        assert len(store.summaries) == 3


class TestTheRunIdIsAUuid:
    """ADR-0022: the report reads run ids as UUIDs, so a run id is always one."""

    @pytest.mark.parametrize("run_id", ["run-1", "", "  "])
    def test_a_run_id_that_is_not_a_uuid_is_refused(self, run_id):
        with pytest.raises(ValueError, match="UUID"):
            PostgresHistoryStore(conn=None, run_id=run_id)

    def test_a_uuid_run_id_is_kept(self):
        run_id = "7d2f4c1e-9a3b-4e8d-b6c5-1f0a2e3d4c5b"

        store = PostgresHistoryStore(conn=None, run_id=run_id)

        assert store.run_id == run_id

    def test_without_a_run_id_a_new_uuid_is_drawn(self):
        first = PostgresHistoryStore(conn=None)
        second = PostgresHistoryStore(conn=None)

        assert first.run_id != second.run_id
