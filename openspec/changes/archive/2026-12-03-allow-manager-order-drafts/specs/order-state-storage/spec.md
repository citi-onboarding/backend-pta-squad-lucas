## MODIFIED Requirements

### Requirement: Order ownership

The system SHALL tie every order to an existing customer. A manager-created draft SHALL be storable without an assigned seller. When an order has an assigned seller, that reference SHALL point to an existing user.

#### Scenario: Order for a missing customer is rejected

- **WHEN** an order is saved for a customer that does not exist
- **THEN** the save is rejected

#### Scenario: Order for a missing seller is rejected

- **WHEN** an order is explicitly assigned to a user that does not exist
- **THEN** the save is rejected

#### Scenario: Manager draft has no assigned seller

- **WHEN** an order created by a manager is saved for an existing customer without a seller assignment
- **THEN** the order is stored with an empty seller assignment, and existing orders retain their seller references
