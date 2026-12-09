## ADDED Requirements

### Requirement: ERP-invoiced orders come from the issued ERP titles

The system SHALL treat the titles synchronized from the ERP as the record of the
orders invoiced in the ERP: all titles of one ERP order SHALL count as one invoiced
order, dated at the earliest issue date of its titles and worth the sum of their
amounts in cents. An order number present in the historical spreadsheets and in the
ERP titles SHALL count once, with the ERP values.

#### Scenario: A purchase invoiced in the ERP after the spreadsheets resets the recency

- **WHEN** a customer's last spreadsheet order is on 2026-09-20 and an ERP title of another order was issued on 2026-11-10
- **THEN** on 2026-12-09 the customer's `daysSinceLastOrder` is 29, and the ERP order counts in `ordersLast3m` and `revenueLast3mCents`

#### Scenario: The installments of one ERP order are one purchase

- **WHEN** two ERP titles of the same order were issued on 2026-11-10 and 2026-11-12 with 40,000 cents each
- **THEN** November counts one order of 80,000 cents, dated 2026-11-10

#### Scenario: An order in both sources counts once with the ERP values

- **WHEN** order 7100 is in the spreadsheets with 99,000 cents and in an ERP title with 80,000 cents
- **THEN** it counts as one order of 80,000 cents
