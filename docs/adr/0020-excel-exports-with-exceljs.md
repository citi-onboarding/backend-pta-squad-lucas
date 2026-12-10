---
title: ADR-0020
status: proposed
date: 2026-12-09
owners: [Benja]
tags: [export, xlsx, dependency, security, s3-12]
supersedes: null
superseded_by: null
---

# 0020: List exports are Excel files written with `exceljs` behind one shared function

## Context

Task S3-12 lets users download the customer list and "My orders". It first shipped as CSV, and the author of the idea then asked for a real Excel `.xlsx` file, so that amounts and dates arrive as numbers and dates and the file opens formatted (pending confirmation by the squad manager). Writing `.xlsx` needs a library or our own Office Open XML writer. The repository asks for a review of every new runtime dependency, and no candidate was at once maintained, light, and able to read its own files back for the tests.

## Decision

- List exports are written with `exceljs`, pinned at `4.4.0`, as a runtime dependency only.
- Only `src/shared/spreadsheet/spreadsheet.ts` imports `exceljs`. Modules describe columns and rows and call `buildSpreadsheet`, which returns the file bytes; styling is added there.
- Text cells are always written as plain strings, never as formulas, and keep the leading `'` guard for texts starting with `=`, `+`, `-` or `@`.
- `pnpm-workspace.yaml` pins `unzipper` 0.12.4 and `uuid` 11.1.1 through `overrides`, removing GHSA-2756-j7rr-9464 and GHSA-w5hq-g745-h8pq that `exceljs` 4.4.0 brings. An override is removed once `exceljs` asks for a patched release itself.

## Consequences

### Positive

- Amounts, dates and numbers keep their type in the spreadsheet, with Portuguese formats.
- The tests read the generated file back with the same library, including fonts, formats and widths.
- The visual finish of a later round (colors, logo) fits in one function; `exceljs` supports images.
- Replacing the library changes one file.

### Negative

- `exceljs` has had no stable release since 2023-10 and brings a large transitive tree (about 21.8 MB unpacked).
- The two overrides run `unzipper` and `uuid` one major release past what `exceljs` asks for; an upgrade of `exceljs` must recheck them.
- `pnpm audit` still lists `exceljs` paths under the moderate `glob` advisory that other tools already bring.

## Alternatives considered

### `write-excel-file`

Light and very active, but it only writes; reading back needs `read-excel-file`, which does not expose styles. Not selected.

### Our own `.xlsx` writer over `fflate`

No library of its own, full control, but the file format would be maintained here and the tests would still need a reader. Not selected.

### SheetJS `xlsx`

The npm release is stale with known advisories; newer releases are published only on the vendor's CDN, and styles need the paid edition. Not selected.

### `xlsx-populate`

No release since 2020. Not selected.

### Accept the advisories in `auditConfig.ignoreGhsas`

Neither advisory is reachable from this use (the streaming reader and `uuid` buffers are not used), but the vulnerable code would stay installed. Kept as the fallback; not needed.

## References

- OpenSpec change: `openspec/changes/s3-12-csv-export/` (design D9 and D10)
- Change summary: `docs/changes/s3-12-csv-export.md`
- ADR-0007 (calendar days in America/Recife)
