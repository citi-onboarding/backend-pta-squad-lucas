# Weekly churn risk recalculation (ADR-0019): a Railway cron service that runs the
# Python pipeline next to the database. No spreadsheet is shipped: the history is
# already in PostgreSQL.
FROM python:3.13-slim

WORKDIR /app

COPY data/requirements.txt data/requirements.txt
RUN pip install --no-cache-dir -r data/requirements.txt

COPY data/__init__.py data/__init__.py
COPY data/pipeline data/pipeline

# The cron service runs the start command of data/railway.json.
CMD ["sh", "-c", "python -m data.pipeline.churn_features && python -m data.pipeline.churn_model"]
