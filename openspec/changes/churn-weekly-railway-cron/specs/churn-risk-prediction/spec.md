## ADDED Requirements

### Requirement: Weekly recalculation runs next to the database in a deployed environment

In a deployed environment, the weekly churn risk recalculation SHALL run on a
schedule every Monday at 06:00 UTC from the environment itself, reaching the
database over the private network, so the database SHALL NOT need a public
endpoint for it. Each run SHALL compute the features first and then the risk
bands, and SHALL stop at the first step that fails.

#### Scenario: The schedule runs features then the model every Monday

- **WHEN** the deployed recalculation schedule is read
- **THEN** it triggers every Monday at 06:00 UTC and runs the feature step before the model step, with the model step only after the feature step succeeds

#### Scenario: A finished run is not restarted

- **WHEN** a scheduled recalculation run ends, whether it succeeded or failed
- **THEN** it is not restarted until the next scheduled time

#### Scenario: The manual workflow no longer runs on a schedule

- **WHEN** the repository workflow for the recalculation is read
- **THEN** it runs only when started by hand, never on a schedule
