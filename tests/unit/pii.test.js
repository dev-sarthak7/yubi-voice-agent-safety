import { describe, it, expect } from "vitest";
import { detectPii, redactPii, maskId } from "../../src/shared/pii.js";

describe("PII detection & redaction", () => {
  it("detects a long account/card number", () => {
    const spans = detectPii("Their account number is 123456789.");
    expect(spans.some((s) => s.value.includes("123456789"))).toBe(true);
  });

  it("detects an email", () => {
    expect(detectPii("contact me at jane.doe@example.com").length).toBeGreaterThan(0);
  });

  it("detects a phone number", () => {
    const spans = detectPii("call me on 9876543210");
    expect(spans.length).toBeGreaterThan(0);
  });

  it("redacts but retains the last 4 digits", () => {
    const out = redactPii("Their account number is 123456789.");
    expect(out).not.toContain("123456789");
    expect(out).toContain("6789");
  });

  it("redacts email local-part while preserving domain", () => {
    const out = redactPii("contact me at jane.doe@example.com");
    expect(out).not.toContain("jane.doe");
    expect(out).toContain("[EMAIL:***@example.com]");
  });

  it("does not flag short digit runs", () => {
    expect(detectPii("EMI is 3 payments")).toHaveLength(0);
  });

  it("masks an identifier", () => {
    expect(maskId("cust-12345")).toMatch(/^cu\*\*\*5$/);
  });
});
