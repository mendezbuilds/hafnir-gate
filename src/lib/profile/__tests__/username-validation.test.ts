import { describe, expect, it } from "vitest";
import { normalizeUsername, usernameSchema } from "@/lib/profile/validation";

describe("HAFNIR username validation and normalization", () => {
  it("accepts valid usernames and normalizes case-insensitively", () => {
    const parsed = usernameSchema.safeParse("  Hafnir_Trader01 ");
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(normalizeUsername(parsed.data)).toBe("hafnir_trader01");
    }
  });

  it("rejects wallet-address-like usernames, reserved names, and invalid characters", () => {
    expect(
      usernameSchema.safeParse("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266")
        .success,
    ).toBe(false);
    expect(usernameSchema.safeParse("admin").success).toBe(false);
    expect(usernameSchema.safeParse("ab").success).toBe(false);
    expect(usernameSchema.safeParse("bad-name!").success).toBe(false);
  });
});
