# Change Documentation

This directory holds the living documentation for each shipped feature or
change in this project.

Each file describes the current state of a change — not a changelog of what
happened over time, but a snapshot of what exists and how it works, kept up
to date as the change evolves.

## How to create a new change doc

1. Copy `docs/templates/change.md` into this directory.
2. Rename it to match the OpenSpec `change-id` for this change (same
   identifier used in `openspec/changes/`).
3. Fill in the front matter and all required sections (`Objective`,
   `Change made`, `Resulting behavior`, `Impact`, `Validations executed`,
   `Related artifacts`). `Usage` and `Implementation notes` are optional.
4. The doc is created or updated within the same branch/PR as the change
   itself, finalized during Consolidation — after tests pass and
   `openspec validate --strict` succeeds — not written after the fact in a
   separate PR.
5. If this change also produced an architectural decision that meets the ADR
   trigger criteria (see `docs/adr/README.md`), open a corresponding
   `docs/adr/NNNN-*.md` and reference it via `related_adrs` in this doc's
   front matter. Most changes won't need one — that's expected, not a gap.
6. Open a Pull Request for team review.
7. After merge, update the table below.

## Index

| Change ID                                 | Title                                                     | Status      | Related ADRs                                               |
| ----------------------------------------- | --------------------------------------------------------- | ----------- | ---------------------------------------------------------- |
| s3-10-history-load-report                 | Historical load report for administrators                 | in-progress | ADR-0022, ADR-0006                                         |
| s3-08-orders-for-all-sellers              | Orders tracking across all sellers (RN-08)                | in-progress | ADR-0004, ADR-0008, ADR-0009, ADR-0010                     |
| s3-11-monthly-revenue                     | Monthly commercial revenue endpoints                      | in-progress | ADR-0004, ADR-0006, ADR-0007, ADR-0008                     |
| s3-09-customer-refresh                    | Refresh one customer from the ERP on demand               | in-progress | ADR-0020, ADR-0002, ADR-0003, ADR-0008                     |
| fix-churn-snapshot-and-partial-month      | Churn features: spreadsheet snapshot and partial month    | in-progress | ADR-0014, ADR-0006                                         |
| fix-churn-erp-invoiced-orders             | Count ERP-invoiced orders in churn features               | in-progress | ADR-0014, ADR-0006                                         |
| churn-weekly-railway-cron                 | Weekly churn recalculation as a Railway cron              | in-progress | ADR-0019, ADR-0014                                         |
| s3-05-agent-run-log                       | Record every run of the document triage agent             | in-progress | ADR-0018, ADR-0012                                         |
| s3-03-app-home-numbers                    | Manager home summary endpoint                             | in-progress | ADR-0001, ADR-0004, ADR-0006, ADR-0007                     |
| s3-01-churn-risk-list                     | Churn risk list, outreach contacts, and card              | in-progress | ADR-0001, ADR-0004, ADR-0007, ADR-0008, ADR-0014           |
| s2-02-search-by-prefix                    | Customer search by the start of code and CNPJ             | in-progress | —                                                          |
| s2-02-customer-search                     | Customer search and customer card                         | in-progress | ADR-0001, ADR-0007, ADR-0008                               |
| s2-07-revenue-dashboard                   | Weekly commercial revenue dashboard endpoint              | in-progress | ADR-0001, ADR-0002, ADR-0004, ADR-0006, ADR-0007, ADR-0008 |
| s2-06-fix-order-send-outcomes             | Require HTTP 201 for ERP order acceptance                 | in-progress | ADR-0013                                                   |
| s2-06-fix-review-findings                 | Uncertain ambiguous sends and send rate limit             | in-progress | ADR-0013                                                   |
| s2-05-churn-model                         | Churn risk prediction model and weekly run                | in-progress | ADR-0001, ADR-0006, ADR-0014                               |
| s2-06-order-send                          | Send order drafts to the ERP                              | in-progress | ADR-0013                                                   |
| s2-04-credit-check-on-send                | Check the credit of a draft on request                    | in-progress | ADR-0011                                                   |
| s2-04-order-credit-block                  | Block order drafts by customer credit                     | in-progress | ADR-0009, ADR-0010, ADR-0011                               |
| assign-manager-drafts-to-portfolio-seller | Assign manager drafts to the portfolio seller             | in-progress | ADR-0010                                                   |
| allow-manager-order-drafts                | Allow managers to build order drafts                      | in-progress | ADR-0009, ADR-0010                                         |
| bound-seller-registration-wait            | Bound the seller registration lock wait                   | in-progress | ADR-0008                                                   |
| link-customer-seller-portfolio            | Link synchronized customers to sellers                    | in-progress | ADR-0008                                                   |
| s2-01-order-builder                       | Build and persist order drafts                            | in-progress | ADR-0009                                                   |
| create-backend-foundation                 | Create the backend foundation                             | shipped     | —                                                          |
| s1-01-data-model                          | Sprint 1 data model                                       | shipped     | ADR-0001                                                   |
| s1-02-erp-client                          | ERP read client                                           | in-progress | ADR-0002                                                   |
| s1-03-erp-sync                            | ERP synchronization                                       | in-progress | ADR-0003                                                   |
| s1-04-user-authentication                 | User authentication (backend)                             | in-progress | ADR-0004                                                   |
| s1-04-role-authorization                  | Role authorization (sync routes)                          | in-progress | ADR-0003, ADR-0004                                         |
| s1-04-user-administration                 | User administration and invitations                       | in-progress | ADR-0005                                                   |
| s1-04-role-guard                          | Role guard for any set of roles                           | in-progress | ADR-0004                                                   |
| s1-07-history-load                        | Historical spreadsheet cleaning and load                  | in-progress | ADR-0006                                                   |
| s1-08-churn-features                      | Monthly customer churn feature computation                | in-progress | ADR-0001, ADR-0006                                         |
| add-contract-status-calculation           | Contract notice status calculation                        | shipped     | ADR-0007                                                   |
| add-contract-list                         | Contract list with notice deadline and status             | shipped     | ADR-0007                                                   |
| fix-contract-seed-customer-link           | Link seeded contracts to customers by CNPJ                | in-progress | —                                                          |
| add-document-triage-agent                 | Document triage agent                                     | in-progress | ADR-0012                                                   |
| s2-08-overdue-customers                   | List customers with overdue receivables                   | in-progress | ADR-0001, ADR-0004, ADR-0007, ADR-0008                     |
| s2-06-erp-outcomes                        | Retry, refusal and resend for ERP order sends             | in-progress | ADR-0013                                                   |
| s2-09-my-orders                           | Follow the orders a user created                          | in-progress | —                                                          |
| s3-02-triage-order-draft                  | Draft order proposal from the document triage             | in-progress | ADR-0012, ADR-0017                                         |
| s3-04-triage-contract-proposal            | Triage proposes a contract registration                   | in-progress | ADR-0007, ADR-0012, ADR-0016                               |
| Change ID                                 | Title                                                     | Status      | Related ADRs                                               |
| ----------------------------------------- | --------------------------------------------------------- | ----------- | ---------------------------------------------------------- |
| s3-12-csv-export                          | Export the customer list and "My orders" as an Excel file | in-progress | [ADR-0021](../adr/0021-excel-exports-with-exceljs.md)      |
| s3-08-orders-for-all-sellers              | Orders tracking across all sellers (RN-08)                | in-progress | ADR-0004, ADR-0008, ADR-0009, ADR-0010                     |
| s3-11-monthly-revenue                     | Monthly commercial revenue endpoints                      | in-progress | ADR-0004, ADR-0006, ADR-0007, ADR-0008                     |
| s3-09-customer-refresh                    | Refresh one customer from the ERP on demand               | in-progress | ADR-0020, ADR-0002, ADR-0003, ADR-0008                     |
| fix-churn-snapshot-and-partial-month      | Churn features: spreadsheet snapshot and partial month    | in-progress | ADR-0014, ADR-0006                                         |
| fix-churn-erp-invoiced-orders             | Count ERP-invoiced orders in churn features               | in-progress | ADR-0014, ADR-0006                                         |
| churn-weekly-railway-cron                 | Weekly churn recalculation as a Railway cron              | in-progress | ADR-0019, ADR-0014                                         |
| s3-05-agent-run-log                       | Record every run of the document triage agent             | in-progress | ADR-0018, ADR-0012                                         |
| s3-03-app-home-numbers                    | Manager home summary endpoint                             | in-progress | ADR-0001, ADR-0004, ADR-0006, ADR-0007                     |
| s3-01-churn-risk-list                     | Churn risk list, outreach contacts, and card              | in-progress | ADR-0001, ADR-0004, ADR-0007, ADR-0008, ADR-0014           |
| s2-02-search-by-prefix                    | Customer search by the start of code and CNPJ             | in-progress | —                                                          |
| s2-02-customer-search                     | Customer search and customer card                         | in-progress | ADR-0001, ADR-0007, ADR-0008                               |
| s2-07-revenue-dashboard                   | Weekly commercial revenue dashboard endpoint              | in-progress | ADR-0001, ADR-0002, ADR-0004, ADR-0006, ADR-0007, ADR-0008 |
| s2-06-fix-order-send-outcomes             | Require HTTP 201 for ERP order acceptance                 | in-progress | ADR-0013                                                   |
| s2-06-fix-review-findings                 | Uncertain ambiguous sends and send rate limit             | in-progress | ADR-0013                                                   |
| s2-05-churn-model                         | Churn risk prediction model and weekly run                | in-progress | ADR-0001, ADR-0006, ADR-0014                               |
| s2-06-order-send                          | Send order drafts to the ERP                              | in-progress | ADR-0013                                                   |
| s2-04-credit-check-on-send                | Check the credit of a draft on request                    | in-progress | ADR-0011                                                   |
| s2-04-order-credit-block                  | Block order drafts by customer credit                     | in-progress | ADR-0009, ADR-0010, ADR-0011                               |
| assign-manager-drafts-to-portfolio-seller | Assign manager drafts to the portfolio seller             | in-progress | ADR-0010                                                   |
| allow-manager-order-drafts                | Allow managers to build order drafts                      | in-progress | ADR-0009, ADR-0010                                         |
| bound-seller-registration-wait            | Bound the seller registration lock wait                   | in-progress | ADR-0008                                                   |
| link-customer-seller-portfolio            | Link synchronized customers to sellers                    | in-progress | ADR-0008                                                   |
| s2-01-order-builder                       | Build and persist order drafts                            | in-progress | ADR-0009                                                   |
| create-backend-foundation                 | Create the backend foundation                             | shipped     | —                                                          |
| s1-01-data-model                          | Sprint 1 data model                                       | shipped     | ADR-0001                                                   |
| s1-02-erp-client                          | ERP read client                                           | in-progress | ADR-0002                                                   |
| s1-03-erp-sync                            | ERP synchronization                                       | in-progress | ADR-0003                                                   |
| s1-04-user-authentication                 | User authentication (backend)                             | in-progress | ADR-0004                                                   |
| s1-04-role-authorization                  | Role authorization (sync routes)                          | in-progress | ADR-0003, ADR-0004                                         |
| s1-04-user-administration                 | User administration and invitations                       | in-progress | ADR-0005                                                   |
| s1-04-role-guard                          | Role guard for any set of roles                           | in-progress | ADR-0004                                                   |
| s1-07-history-load                        | Historical spreadsheet cleaning and load                  | in-progress | ADR-0006                                                   |
| s1-08-churn-features                      | Monthly customer churn feature computation                | in-progress | ADR-0001, ADR-0006                                         |
| add-contract-status-calculation           | Contract notice status calculation                        | shipped     | ADR-0007                                                   |
| add-contract-list                         | Contract list with notice deadline and status             | shipped     | ADR-0007                                                   |
| fix-contract-seed-customer-link           | Link seeded contracts to customers by CNPJ                | in-progress | —                                                          |
| add-document-triage-agent                 | Document triage agent                                     | in-progress | ADR-0012                                                   |
| s2-08-overdue-customers                   | List customers with overdue receivables                   | in-progress | ADR-0001, ADR-0004, ADR-0007, ADR-0008                     |
| s2-06-erp-outcomes                        | Retry, refusal and resend for ERP order sends             | in-progress | ADR-0013                                                   |
| s2-09-my-orders                           | Follow the orders a user created                          | in-progress | —                                                          |
| s3-02-triage-order-draft                  | Draft order proposal from the document triage             | in-progress | ADR-0012, ADR-0017                                         |
| s3-04-triage-contract-proposal            | Triage proposes a contract registration                   | in-progress | ADR-0007, ADR-0012, ADR-0016                               |

<!--
Add one row per change doc.
Possible status values: in-progress · shipped · deprecated
Leave "Related ADRs" as — when the change didn't meet the ADR trigger criteria.
-->
