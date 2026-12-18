# lexoffice-mcp

> Inoffizielles Werkzeug, nicht von Lexware. „lexoffice“ und „Lexware Office“ sind Marken ihrer Inhaber.

Lokaler MCP-Server für die Lexware-Office-API (lexoffice). Läuft als Docker-Container über
stdio — Claude Code oder Claude Desktop startet ihn selbst, es gibt keinen Port und keinen Login.

**Eine Instanz je Firma.** Jede Instanz kennt nur den API-Key ihrer Firma und startet nicht,
wenn der Key zu einer anderen Firma gehört (`EXPECTED_COMPANY_NAME` wird beim Start gegen
`GET /v1/profile` geprüft). Die Tools heißen `lexoffice_<MANDANT>_*`, jede Antwort beginnt mit
`Mandant: <Firma> (<MANDANT>)`.

## Was der Server kann

- **Lesen:** Profil, Kontakte, Belege, Rechnungen/Angebote/Gutschriften, Belegliste, PDFs, …
- **Schreiben nur zweistufig:** `prepare_*` zeigt eine Vorschau und gibt ein einmaliges Token
  (10 min gültig, nur im Speicher); erst `commit` führt genau diesen Vorgang aus. Vor dem Ausführen
  fragt der Server selbst nach (MCP-Elicitation, Dialog „Jetzt in lexoffice ausführen“) — ohne Ja
  wird nichts geschrieben. Ein Client ohne Elicitation kann nicht schreiben.
- **Gibt es nicht:** Festschreiben (finalize), Löschen, Webhooks, Datei-Uploads.
- **Protokoll:** jeder `commit` schreibt eine JSON-Zeile nach stderr (Firma, Vorgang, Status,
  Id) — nie Inhalte oder Keys. Claude Code legt stderr im MCP-Log ab.

## Einrichten

1. **API-Key anlegen:** eingeloggt in Lexware Office https://app.lexware.de/addons/public-api öffnen. Der Key hat die Rechte des Nutzers, der ihn anlegt.

2. **Env-Datei je Firma**, nur für dich lesbar, nicht in ein Repo:

   ```bash
   mkdir -p ~/.config/lexoffice-mcp && chmod 700 ~/.config/lexoffice-mcp
   umask 077
   cat > ~/.config/lexoffice-mcp/meinefirma.env <<'EOF'
   MANDANT=meinefirma
   EXPECTED_COMPANY_NAME=Meine Firma GmbH
   LEXOFFICE_API_KEY=<key>
   EOF
   ```

   | Variable | Pflicht | Bedeutung |
   |---|---|---|
   | `MANDANT` | ja | Kurzname, `a-z 0-9`, max. 24 Zeichen, beginnt mit Buchstabe, kein `_` — landet im Tool-Namen `lexoffice_<MANDANT>_*` |
   | `EXPECTED_COMPANY_NAME` | ja | Firmenname exakt so, wie die API ihn meldet (`companyName` aus `/v1/profile`); bei Abweichung startet der Server nicht und nennt den gefundenen Namen |
   | `LEXOFFICE_API_KEY` | ja | der Key aus Schritt 1 |
   | `DEBUG` | nein | `true` loggt API-Aufrufe (ohne Key) nach stderr |

3. **Image bauen** (Tests laufen beim Bauen mit):

   ```bash
   docker build -t lexoffice-mcp:latest .
   ```

4. **In Claude Code eintragen** (für alle Projekte):

   ```bash
   claude mcp add lexoffice-meinefirma --scope user -- \
     docker run -i --rm --env-file "$HOME/.config/lexoffice-mcp/meinefirma.env" lexoffice-mcp:latest
   ```

   **Zusätzlich im Chat der Claude-Desktop-App** (der Code-Tab nutzt schon die Einträge oben):
   `~/Library/Application Support/Claude/claude_desktop_config.json`, App vorher schließen.
   Pfade ausschreiben — `~` und `$HOME` werden dort nicht ersetzt, und die App kennt nicht den
   `PATH` der Shell, daher `docker` mit vollem Pfad (`which docker`):

   ```json
   {
     "mcpServers": {
       "lexoffice-meinefirma": {
         "command": "/usr/local/bin/docker",
         "args": ["run", "-i", "--rm", "--env-file", "/Users/<du>/.config/lexoffice-mcp/meinefirma.env", "lexoffice-mcp:latest"]
       }
     }
   }
   ```

   **Im Chat greift das Plugin nicht** (Schritt 6 wirkt nur in Claude Code):
   - keine Mandanten-Sperre je Unterhaltung — bei mehreren Firmen selbst darauf achten, die Zeile
     `Mandant: …` jeder Antwort zeigt, welche Firma gemeint ist;
   - die Nachfrage vor `commit` stellt der Server selbst (Elicitation) — sie greift auch bei
     „immer erlauben“; kann die App keine Elicitation, verweigert `commit` das Schreiben.

5. **Prüfen:** `claude mcp list` zeigt `lexoffice-meinefirma … ✓ Connected`. In Claude:
   „Zeig mir das lexoffice-Profil“ → Antwort beginnt mit `Mandant: Meine Firma GmbH (meinefirma)`.

Mehrere Firmen: Schritte 2 und 4 je Firma wiederholen, mit eigenem `MANDANT` und eigener Datei.

6. **Plugin installieren** (Skill + Schutz-Hooks), in Claude Code:

   ```
   /plugin marketplace add git@github.com:tbaum/lexoffice-mcp.git
   /plugin install lexoffice@lexoffice-mcp
   ```

   - Skill `lexoffice`: Mandant nie raten, nur das Gefragte lesen, Schreiben nur über Vorschau → OK → `commit`.
   - Hook: die erste lexoffice-Abfrage einer Sitzung legt den Mandanten fest, Aufrufe an einen anderen
     Mandanten werden abgelehnt (Wechsel = neue Sitzung); jeder `commit` fragt nach. Braucht `jq`.
   - Optional `lexoffice-cc-import@lexoffice-mcp`: Kreditkarten-CSV nur mit den fehlenden Umsätzen
     für den Lexware-Import bauen — braucht einen lexoffice-sync-Spiegel, Einrichtung im Skill.
   - Updates: `/plugin marketplace update lexoffice-mcp`. Das Repo ist privat — Zugriff per SSH-Key
     oder `gh auth login`; automatische Updates im Hintergrund nur mit `GITHUB_TOKEN`.

## Fehlersuche

- `Invalid configuration: … is missing` — Variable fehlt oder ist leer in der Env-Datei.
- `API key belongs to "X", expected "Y"` — falscher Key oder `EXPECTED_COMPANY_NAME` weicht ab.
- Läuft nicht in claude.ai im Browser, in der Mobil-App oder in Cloud-Aufgaben — nur lokal.

## Entwicklung

```bash
npm ci && npm test && npm run build
```

Teile von `src/lexware/` und `src/tools/schemas.ts` stammen aus
[marselsel/lexware-mcp](https://github.com/marselsel/lexware-mcp) (MIT, siehe `NOTICE`).
