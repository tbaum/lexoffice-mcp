import importlib.util, pathlib, tempfile, unittest

spec = importlib.util.spec_from_file_location("cc", pathlib.Path(__file__).parents[1] / "cc-import-csv.py")
cc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cc)


def row(day, betrag, zweck):
    return {"Buchungstag": day, "Valutadatum": day, "Verwendungszweck": zweck, "Betrag": betrag, "Name Zahlungsbeteiligter": ""}


def config_file(text):
    f = tempfile.NamedTemporaryFile("w", suffix=".conf", delete=False)
    f.write(text)
    f.close()
    return pathlib.Path(f.name)


class MissingRows(unittest.TestCase):
    def test_keeps_only_rows_the_mirror_lacks_sorted_by_date(self):
        mirror = {cc.key("2026-11-03", -12.5, "AMAZON MKTPL 123")}
        rows = [row("05.11.2026", "-1.234,00", "HOTEL X"), row("03.11.2026", "-12,50", "AMAZON   MKTPL 123"), row("01.11.2026", "-3,00", "BAHN")]
        self.assertEqual([r["Verwendungszweck"] for r in cc.missing_rows(rows, mirror)], ["BAHN", "HOTEL X"])

    def test_matches_on_the_first_25_characters_with_spacing_collapsed(self):
        mirror = {cc.key("2026-11-03", -9.99, "SPOTIFY  P12345678 STOCKHOLM ABC")}
        rows = [row("03.11.2026", "-9,99", "SPOTIFY P12345678 STOCKHOLM ABC CARD HOLDER")]
        self.assertEqual(cc.missing_rows(rows, mirror), [])

    def test_parses_german_amounts(self):
        self.assertEqual(cc.amount("-1.234,56"), -1234.56)


class Merchant(unittest.TestCase):
    def test_settlement_rows_have_no_merchant(self):
        self.assertEqual(cc.merchant("Abrechnung vom 30.11.2026"), "")

    def test_strips_reference_suffixes(self):
        self.assertEqual(cc.merchant("ADOBE -1234567REF  more"), "ADOBE")
        self.assertEqual(cc.merchant("SPOTIFY P12345678  x"), "SPOTIFY")
        self.assertEqual(cc.merchant("GOOGLE CLOUD AB12CD  x"), "GOOGLE CLOUD")


class ImportFile(unittest.TestCase):
    def test_keeps_the_export_columns_with_bom_semicolon_and_crlf(self):
        rows = [row("01.11.2026", "-3,00", "BAHN")]
        with tempfile.TemporaryDirectory() as d:
            out = cc.write_import(rows, rows, d)
            self.assertEqual(out.name, "Umsaetze_Kreditkarte_Import_2026-11-01_bis_2026-11-01.csv")
            raw = out.read_bytes()
        self.assertTrue(raw.startswith(b"\xef\xbb\xbfBuchungstag;Valutadatum;"))
        self.assertIn(b"\r\n", raw)


class Config(unittest.TestCase):
    def test_names_missing_keys_but_never_values(self):
        with self.assertRaises(SystemExit) as e:
            cc.load_config(config_file("CC_ACCOUNT=Karte\nMIRROR_PASSWORD=geheim\n"))
        self.assertIn("MIRROR_CONTAINER", str(e.exception))
        self.assertNotIn("geheim", str(e.exception))

    def test_reads_a_complete_file(self):
        cfg = cc.load_config(config_file("# Kommentar\nCC_ACCOUNT=Karte\nMIRROR_CONTAINER=c\nMIRROR_USER=u\nMIRROR_PASSWORD=p=w\n"))
        self.assertEqual(cfg["MIRROR_PASSWORD"], "p=w")


if __name__ == "__main__":
    unittest.main()
