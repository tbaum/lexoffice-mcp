#!/bin/bash
# PreToolUse guard for lexoffice MCP tools (lexoffice_<mandant>_<tool>).
# The first lexoffice call of a session pins its Mandant; calls to any other Mandant are denied,
# switching needs a new session. Every commit asks the user, whatever the permission settings say.
# The Mandant is read from the TOOL name, not the server name, because users name servers freely.
# Fails CLOSED for lexoffice tools: no jq, no HOME, unwritable state -> deny.
input=$(cat)

decide() {
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"%s","permissionDecisionReason":"%s"}}\n' "$1" "$2"
  exit 0
}
deny() { decide deny "$1"; }
is_lexoffice() { printf '%s' "$input" | grep -Eq '"tool_name"[[:space:]]*:[[:space:]]*"mcp__[^"]*__lexoffice_[a-z]'; }

if ! command -v jq >/dev/null 2>&1; then
  is_lexoffice && deny "lexoffice-mandant-pin: jq fehlt - Aufruf abgelehnt."
  exit 0
fi
tool=$(printf '%s' "$input" | jq -r '.tool_name // ""' 2>/dev/null) || { is_lexoffice && deny "lexoffice-mandant-pin: Eingabe unlesbar - Aufruf abgelehnt."; exit 0; }
session=$(printf '%s' "$input" | jq -r '.session_id // ""' 2>/dev/null)

[[ "$tool" =~ ^mcp__.+__lexoffice_([a-z][a-z0-9]*)_([a-z_]+)$ ]] || exit 0
mandant="${BASH_REMATCH[1]}"
action="${BASH_REMATCH[2]}"

[[ "$session" =~ ^[A-Za-z0-9_-]+$ ]] || deny "lexoffice-mandant-pin: ungueltige session_id - Aufruf abgelehnt."
[ -n "${HOME:-}" ] || deny "lexoffice-mandant-pin: HOME fehlt - Aufruf abgelehnt."

dir="$HOME/.claude/state/lexoffice-pin"
mkdir -p "$dir" 2>/dev/null && [ -d "$dir" ] && [ -w "$dir" ] || deny "lexoffice-mandant-pin: Pin-Verzeichnis nicht beschreibbar - Aufruf abgelehnt."
pin_file="$dir/$session"

(set -o noclobber; printf '%s' "$mandant" > "$pin_file") 2>/dev/null
pin=$(cat "$pin_file" 2>/dev/null) || deny "lexoffice-mandant-pin: Pin nicht lesbar - Aufruf abgelehnt."
touch "$pin_file" 2>/dev/null
find "$dir" -type f -mtime +14 -delete 2>/dev/null
[ "$pin" = "$mandant" ] || deny "Mandant gesperrt auf $pin - Wechsel nur in neuer Sitzung. Nicht umgehen; den Nutzer fragen, ob er eine neue Sitzung fuer $mandant starten will."
[ "$action" = "commit" ] && decide ask "lexoffice-Schreibvorgang fuer $mandant - Vorschau pruefen, dann bestaetigen."
exit 0
