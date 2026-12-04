import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword, passwordProblem } from "../../src/worker/lib/password";

describe("passwords", () => {
  it("hashes with a random salt and verifies", async () => {
    const a = await hashPassword("Doha-4821-Kite");
    const b = await hashPassword("Doha-4821-Kite");
    expect(a).toMatch(/^pbkdf2\$50000\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword("Doha-4821-Kite", a)).toBe(true);
    expect(await verifyPassword("doha-4821-kite", a)).toBe(false);
    expect(await verifyPassword("anything", null)).toBe(false);
    expect(await verifyPassword("anything", "garbage")).toBe(false);
  });
  it("enforces simple rules", () => {
    expect(passwordProblem("short1")).toMatch(/8 characters/);
    expect(passwordProblem("longpassword")).toMatch(/letter and one number/);
    expect(passwordProblem("12345678")).toMatch(/letter and one number/);
    expect(passwordProblem("Pearl-2026")).toBeNull();
  });
});
