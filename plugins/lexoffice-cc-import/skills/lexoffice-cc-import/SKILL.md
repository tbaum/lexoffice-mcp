---
name: lexoffice-cc-import
description: Use when credit-card transactions from a bank CSV export (columns Buchungstag, Valutadatum, Verwendungszweck, Betrag, Name Zahlungsbeteiligter — e.g. a GLS "Umsaetze_<IBAN>_<datum>.csv") must get into Lexware Office, the user says "kartenumsätze importieren", "cc-import", or card bookings are missing in the Lexware bank view. Needs a lexoffice-sync mirror.
---

# Credit-card import into Lexware

Lexware has no bank feed for some card accounts; their transactions arrive by CSV import, roughly
monthly. Importing the raw export twice creates duplicates, so the file the user imports contains
only what the lexoffice-sync mirror does not know yet.

## Setup (once)

`~/.config/lexoffice-mcp/cc-import.env`, mode 0600, never in a repo:

| Key | Meaning |
|---|---|
| `CC_ACCOUNT` | part of the card account's name in Lexware, e.g. `Kredit-Karte` |
| `MIRROR_CONTAINER` | docker container of the mirror's Neo4j |
| `MIRROR_USER`, `MIRROR_PASSWORD` | its login |
| `MIRROR_STATE` | path of the mirror's `state.json` for the card's company |

## Steps

1. Mirror current? The script's first line `Spiegel Stand: <time> UTC` must be later than the
   export's date in its file name; otherwise stop, sync the mirror (skill `lexoffice-sync-run`) and
   run again. Never read the config file itself — it holds the mirror password.
2. Build the import file (reads the mirror, writes to `~/Downloads`):
   ```bash
   python3 "${CLAUDE_PLUGIN_ROOT}/skills/lexoffice-cc-import/cc-import-csv.py" ~/Downloads/Umsaetze_<…>.csv
   ```
   It prints the rows, the sum and the file name `Umsaetze_Kreditkarte_Import_<von>_bis_<bis>.csv`
   (same columns as the export, UTF-8 BOM, `;`, CRLF; `Name Zahlungsbeteiligter` filled with the
   merchant). Send that file to the user; show the row list and the sum. `fehlen 0` means Lexware
   already has every row: no file is written, report "bereits vollständig importiert" and stop —
   older `Umsaetze_Kreditkarte_Import_*.csv` files in `~/Downloads` are earlier deliveries, not
   something to resend.
3. The user imports in Lexware: Banking → the card account → Umsätze importieren → CSV. Field mapping:

   | Lexware field | CSV column |
   |---|---|
   | Buchungsdatum | `Buchungstag` |
   | Wertstellungsdatum | `Valutadatum` |
   | Verwendungszweck | `Verwendungszweck` |
   | Betrag | `Betrag` — never `Saldo nach Buchung` (a 09/2025 import did that: wrong amounts, 17 bookings ignored afterwards) |
   | Auftraggeber / Empfänger | `Name Zahlungsbeteiligter` (empty in the raw export; the script fills it) |

4. After the import (skip when nothing was missing): sync the mirror again, then verify
   (`<von>` = first Buchungstag of the file, YYYY-MM-DD)
   ```bash
   python3 "${CLAUDE_PLUGIN_ROOT}/skills/lexoffice-cc-import/cc-import-csv.py" --verify <von>
   ```
   Count and sum must equal the row count and sum of the file. Report how many Lexware already assigned.

## Matching rule
Buchungstag + Betrag + first 25 characters of the purpose with whitespace collapsed — the mirror
holds older rows with padded spacing and settlement rows without the card holder suffix.
Settlement credits (`Abrechnung vom …`) are card rows too and belong in the file when missing.

## Common mistakes
- Importing the whole export → duplicates in Lexware that must be hidden by hand (`AUSBLENDEN`).
- Mapping `Saldo nach Buchung` as Betrag.
- Reading the mirror before syncing → rows Lexware already has appear as missing.
