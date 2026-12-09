"""Contract tests for the weekly churn risk recalculation as a Railway cron service."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CRON_CONFIG = ROOT / "data" / "railway.json"
DOCKERFILE = ROOT / "data" / "Dockerfile"
WORKFLOW = ROOT / ".github" / "workflows" / "churn-risk-weekly.yml"


def cron_config() -> dict:
    return json.loads(CRON_CONFIG.read_text(encoding="utf-8"))


def test_cron_runs_every_monday_at_06_utc() -> None:
    assert cron_config()["deploy"]["cronSchedule"] == "0 6 * * 1"


def test_cron_builds_the_pipeline_image_and_never_restarts_a_finished_run() -> None:
    config = cron_config()

    assert config["build"] == {"builder": "DOCKERFILE", "dockerfilePath": "data/Dockerfile"}
    assert config["deploy"]["restartPolicyType"] == "NEVER"


def test_cron_runs_features_then_model_and_stops_at_the_first_failure() -> None:
    command = cron_config()["deploy"]["startCommand"]

    features_at = command.index("python -m data.pipeline.churn_features")
    model_at = command.index("python -m data.pipeline.churn_model")
    assert features_at < model_at
    assert "&&" in command[features_at:model_at]


def test_pipeline_image_installs_the_pinned_requirements_and_ships_no_spreadsheet() -> None:
    text = DOCKERFILE.read_text(encoding="utf-8")

    assert "pip install --no-cache-dir -r data/requirements.txt" in text
    assert "COPY data/pipeline" in text
    assert "data/raw" not in text


def test_github_workflow_is_manual_only_once_the_cron_owns_the_schedule() -> None:
    text = WORKFLOW.read_text(encoding="utf-8")

    assert "schedule:" not in text
    assert "workflow_dispatch:" in text
