---
name: lexoffice
description: Use before any lexoffice/Lexware-Office MCP tool call (lexoffice_<mandant>_*) — reading Belege, Kontakte, Rechnungen, or preparing a write. Covers the Mandant pin, the prepare → OK → commit write flow, and known API limits.
---

# lexoffice MCP

One local MCP server per company (**Mandant**); its tools are named `lexoffice_<mandant>_*` and every
result starts with `Mandant: <Firma> (<mandant>)`. `claude mcp list` shows which ones are configured.

## Mandant

1. With more than one lexoffice server configured, the Mandant comes from the user, explicitly, in
   this session. When the company is not named or the wording leaves room (e.g. "die Rechnung von
   gestern"), ask which one — never infer it.
2. The first lexoffice call pins the session to that Mandant (hook `mandant-pin.sh` of this plugin).
   Work for another Mandant belongs in a new session — say so and stop. Do not work around the pin.
3. Read the `Mandant:` line of each result back against the Mandant the user named.

## Reading — answer what was asked, nothing more

Never guess and never construct search runs of your own. Answer exactly the question (one Beleg, one
Kontakt, one date); any widening — similar cases, suspicious Belege, patterns across uploads — is
offered first as a question and run only after a yes.
Why: which company or person a Beleg belongs to is often not in the data; a heuristic for it is a
guess and creates checking work for the user.

## Writing

Writes run in three steps, every time:

1. `prepare_*` — builds the request, writes nothing, returns a preview and a token (10 min, single use).
2. Show the user the preview (recipient, Positionen, Beträge) and wait for an explicit OK.
3. `commit` with that token — executes exactly the previewed request, once. The server itself
   asks the user in a dialog before writing; without a ticked "Jetzt in lexoffice ausführen" nothing is
   written.

Changed wishes after the preview → new `prepare_*`. "Status unklar" after commit → check in lexoffice
(list_vouchers / get_document) before anything else. A server restart drops prepared tokens —
prepare again.

## API limits

- A created **draft** cannot be changed or deleted via API — corrections happen in the lexoffice UI.
  Hence the full preview before every draft.
- Finalizing, deleting, webhooks and file uploads are not available here.
- Contacts with several business e-mail addresses reject updates via API (UI only).
- Purchase vouchers carry no line texts — the content is only in the file (`get_voucher_file`).
