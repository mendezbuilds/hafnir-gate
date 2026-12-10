import { describe, expect, it } from "vitest";
import {
  emailOtpRequestSchema,
  emailOtpVerifySchema,
} from "@/lib/auth/validation";

describe("Passwordless Email OTP validation schemas", () => {
  it("normalizes valid email addresses for OTP requests", () => {
    const result = emailOtpRequestSchema.safeParse({
      email: "  Trader@Hafnir.io ",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.email).toBe("trader@hafnir.io");
    }

    expect(
      emailOtpRequestSchema.safeParse({ email: "not-an-email" }).success,
    ).toBe(false);
  });

  it("requires a 6-digit numeric code for OTP verification", () => {
    expect(
      emailOtpVerifySchema.safeParse({
        email: "trader@hafnir.io",
        otp: "482910",
      }).success,
    ).toBe(true);

    expect(
      emailOtpVerifySchema.safeParse({
        email: "trader@hafnir.io",
        otp: "12345",
      }).success,
    ).toBe(false);

    expect(
      emailOtpVerifySchema.safeParse({
        email: "trader@hafnir.io",
        otp: "abcdef",
      }).success,
    ).toBe(false);
  });
});
