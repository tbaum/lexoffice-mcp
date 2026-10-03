// Adapted from marselsel/lexware-mcp (MIT, Copyright (c) 2026 marselsel) — see NOTICE.
import { describe, expect, it } from "vitest";
import { encodeSearchFilter } from "../src/lexware/search.js";

describe("encodeSearchFilter", () => {
  it("HTML-encodes exactly the three characters Lexware asks for", () => {
    expect(encodeSearchFilter("johnson & partner")).toBe("johnson &amp; partner");
    expect(encodeSearchFilter("a < b")).toBe("a &lt; b");
    expect(encodeSearchFilter("a > b")).toBe("a &gt; b");
  });

  it("does not re-encode its own output", () => {
    // Sequential `replace` calls would turn "&" into "&amp;" and then into
    // "&amp;amp;", because the replacement text itself contains an ampersand.
    expect(encodeSearchFilter("&")).toBe("&amp;");
    expect(encodeSearchFilter("<&>")).toBe("&lt;&amp;&gt;");
    expect(encodeSearchFilter("&amp;")).toBe("&amp;amp;"); // already-encoded input is data, not markup
  });

  it("leaves everything else alone", () => {
    for (const value of ["Müller GmbH", "100%", "a_b", "O'Brien", "", "ä ö ü ß", "a+b", "x/y"]) {
      expect(encodeSearchFilter(value)).toBe(value);
    }
  });

  it("passes undefined through, so it can wrap an optional param", () => {
    expect(encodeSearchFilter(undefined)).toBeUndefined();
  });
});

