#!/usr/bin/env python3
"""cc-import-csv.py <Kartenexport.csv> [--out DIR] [--config FILE]
cc-import-csv.py --verify <von YYYY-MM-DD> [--config FILE]   Anzahl und Summe im Spiegel ab <von>
Vergleicht den Bank-Export eines Kreditkartenkontos mit dem lexoffice-sync-Spiegel und schreibt eine
Import-CSV (gleiche Spalten wie der Export) nur mit den Umsätzen, die Lexware noch nicht hat;
`Name Zahlungsbeteiligter` wird mit dem Händler aus dem Verwendungszweck gefüllt."""
import argparse, csv, json, pathlib, re, subprocess, sys

CONFIG = pathlib.Path.home() / ".config/lexoffice-mcp/cc-import.env"
REQUIRED = ("CC_ACCOUNT", "MIRROR_CONTAINER", "MIRROR_USER", "MIRROR_PASSWORD")
COLUMNS = {"Buchungstag", "Valutadatum", "Verwendungszweck", "Betrag", "Name Zahlungsbeteiligter"}


def load_config(path):
    if not path.is_file():
        sys.exit(f"Konfiguration fehlt: {path} (siehe SKILL.md)")
    pairs = (l.split("=", 1) for l in path.read_text().splitlines() if "=" in l and not l.lstrip().startswith("#"))
    cfg = {k.strip(): v.strip() for k, v in pairs}
    missing = [k for k in REQUIRED if not cfg.get(k)]
    if missing:
        sys.exit(f"{path}: fehlt {', '.join(missing)}")
    return cfg


def norm(s):
    return re.sub(r"\s+", " ", s or "").strip()


def key(date, amount, purpose):
    return (date, round(amount, 2), norm(purpose)[:25])


def iso(d):
    return "-".join(reversed(d.split(".")))


def amount(s):
    return float(s.replace(".", "").replace(",", "."))


def merchant(purpose):
    if purpose.startswith("Abrechnung vom"):
        return ""
    first = re.split(r"\s{2,}", purpose.strip())[0]
    first = re.sub(r"\s-?\d{6,}REF$", "", first)
    first = re.sub(r"\sP\d{8,}$", "", first)
    if first.startswith("GOOGLE"):
        first = re.sub(r"\s[A-Z0-9]{6}$", "", first)
    return first.strip()


def missing_rows(rows, mirror):
    out = [r for r in rows if key(iso(r["Buchungstag"]), amount(r["Betrag"]), r["Verwendungszweck"]) not in mirror]
    return sorted(out, key=lambda r: iso(r["Buchungstag"]))


def cypher(cfg, match, returns):
    account = cfg["CC_ACCOUNT"].replace("'", "")
    query = f"MATCH (b:BankTransaction)-[:ON_ACCOUNT]->(a:BankAccount) WHERE a.name CONTAINS '{account}' {match} RETURN {returns}"
    r = subprocess.run(["docker", "exec", cfg["MIRROR_CONTAINER"], "cypher-shell", "-u", cfg["MIRROR_USER"],
                        "-p", cfg["MIRROR_PASSWORD"], "--format", "plain", query], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"cypher-shell: {r.stderr.strip()} — läuft der Spiegel (docker compose up -d)?")
    return [next(csv.reader([l], skipinitialspace=True)) for l in r.stdout.splitlines()[1:] if l.strip()]


def mirror_state(cfg):
    path = cfg.get("MIRROR_STATE")
    if not path:
        return "unbekannt (MIRROR_STATE fehlt)"
    try:
        return json.loads(pathlib.Path(path).expanduser().read_text())["lastRun"]["finishedAt"] + " UTC"
    except (OSError, KeyError, ValueError) as e:
        return f"unbekannt ({type(e).__name__})"


def read_mirror(cfg):
    account = cfg["CC_ACCOUNT"]
    rows = cypher(cfg, "", "toString(b.transactionDate), b.amount, b.purpose")
    mirror = {key(d, float(a), p) for d, a, p in rows}
    if not mirror:
        sys.exit(f"kein Konto mit '{account}' im Spiegel")
    return mirror


def write_import(rows, missing, out_dir):
    out = pathlib.Path(out_dir) / f"Umsaetze_Kreditkarte_Import_{iso(missing[0]['Buchungstag'])}_bis_{iso(missing[-1]['Buchungstag'])}.csv"
    with open(out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()), delimiter=";", lineterminator="\r\n")
        w.writeheader()
        w.writerows(missing)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("export", nargs="?")
    ap.add_argument("--out", default=str(pathlib.Path.home() / "Downloads"))
    ap.add_argument("--config", default=str(CONFIG))
    ap.add_argument("--verify", metavar="VON", help="Anzahl und Summe der Kartenumsätze im Spiegel ab VON (YYYY-MM-DD)")
    a = ap.parse_args()
    cfg = load_config(pathlib.Path(a.config))
    print(f"Spiegel Stand: {mirror_state(cfg)}")
    if a.verify:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", a.verify):
            sys.exit("--verify erwartet YYYY-MM-DD")
        (count, total), = cypher(cfg, f"AND b.transactionDate >= date('{a.verify}')", "count(*), round(sum(b.amount),2)")
        print(f"Spiegel ab {a.verify}: {count} Umsätze, Summe {total} EUR")
        return
    if not a.export:
        ap.error("Export-CSV fehlt")

    rows = list(csv.DictReader(open(a.export, encoding="utf-8-sig", newline=""), delimiter=";"))
    need = COLUMNS - set(rows[0])
    if need:
        sys.exit(f"Export ohne Spalten {need} — ist das der Umsatzexport des Kartenkontos?")
    missing = missing_rows(rows, read_mirror(cfg))

    print(f"Export {len(rows)} Zeilen, im Spiegel {len(rows) - len(missing)}, fehlen {len(missing)}")
    if not missing:
        return
    for r in missing:
        r["Name Zahlungsbeteiligter"] = merchant(r["Verwendungszweck"])
        print(f"{r['Buchungstag']}  {r['Betrag']:>9}  {r['Name Zahlungsbeteiligter'] or '(leer)'}")
    total = sum(amount(r["Betrag"]) for r in missing)
    print(f"Summe {total:.2f} EUR → {write_import(rows, missing, a.out)}")


if __name__ == "__main__":
    main()
