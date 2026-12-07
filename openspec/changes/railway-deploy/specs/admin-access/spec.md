## ADDED Requirements

### Requirement: First administrator bootstrap

Before a deployment starts serving, the system SHALL create one administrator
from the deployment settings (name, e-mail and initial password) when no user
has that e-mail. It MUST NOT change an existing user, MUST store the password
only as a hash, and MUST do nothing when no administrator e-mail is configured.

#### Scenario: Empty deployment

- **WHEN** the bootstrap runs with a name, an e-mail and an initial password of at least 8 characters, and no user has that e-mail
- **THEN** a user with role `ADMIN`, the trimmed name and the lower-cased e-mail is created, and the initial password signs in

#### Scenario: Administrator already exists

- **WHEN** the bootstrap runs and a user already has the configured e-mail
- **THEN** no user is created or changed

#### Scenario: Bootstrap not configured

- **WHEN** the bootstrap runs without an administrator e-mail
- **THEN** it does nothing

#### Scenario: Weak initial password

- **WHEN** the configured initial password has fewer than 8 characters
- **THEN** the bootstrap fails and the deployment does not start
