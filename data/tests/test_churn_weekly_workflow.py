"""Contract tests for the S2-05 weekly churn risk recalculation workflow."""

from __future__ import annotations

from pathlib import Path

import pytest

from data.pipeline import churn_model

WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "churn-risk-weekly.yml"


def test_weekly_workflow_runs_features_then_model_with_the_database_secret() -> None:
    text = WORKFLOW.read_text(encoding="utf-8")

    assert "DATABASE_URL: ${{ secrets.DATABASE_URL }}" in text
    features_at = text.index("python -m data.pipeline.churn_features")
    model_at = text.index("python -m data.pipeline.churn_model")
    assert features_at < model_at


def test_weekly_workflow_does_not_succeed_without_a_database_connection() -> None:
    text = WORKFLOW.read_text(encoding="utf-8")

    assert "exit 0" not in text


def test_model_cli_without_a_database_connection_fails_and_says_it_is_required(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)

    assert churn_model.main([]) == 2
    assert "DATABASE_URL" in capsys.readouterr().err
