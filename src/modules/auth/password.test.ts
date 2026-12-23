import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password.js";

describe("password hashing", () => {
  it("accepts the right password and rejects others", async () => {
    const hash = await hashPassword("correct horse");
    expect(await verifyPassword("correct horse", hash)).toBe(true);
    expect(await verifyPassword("correct horsf", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("salts every hash and does not contain the password", async () => {
    const [a, b] = await Promise.all([hashPassword("same"), hashPassword("same")]);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^scrypt\$32768\$8\$3\$/);
    expect(a).not.toContain("same");
  });

  it("verifies hashes made with other parameters", async () => {
    // scrypt("pw", "saltsaltsaltsalt", N=1024, r=8, p=1)
    const { scryptSync } = await import("node:crypto");
    const key = scryptSync("pw", "saltsaltsaltsalt", 32, { N: 1024, r: 8, p: 1 });
    const salt = Buffer.from("saltsaltsaltsalt").toString("base64url");
    const hash = `scrypt$1024$8$1$${salt}$${key.toString("base64url")}`;
    expect(await verifyPassword("pw", hash)).toBe(true);
    expect(await verifyPassword("no", hash)).toBe(false);
  });

  it("refuses an unknown format instead of comparing", async () => {
    await expect(verifyPassword("pw", "not-a-password")).rejects.toThrow("Unknown password hash");
  });
});
