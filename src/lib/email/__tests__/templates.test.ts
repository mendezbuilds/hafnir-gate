import { describe, expect, it } from "vitest";
import {
  buildOtpEmail,
  buildPasswordChangedEmail,
  buildPasswordResetEmail,
  buildVerificationEmail,
} from "@/lib/email/templates";

describe("HAFNIR branded email templates", () => {
  it("renders verification email with escaped name, CTA link, and text fallback", () => {
    const email = buildVerificationEmail({
      name: "Alex <script>",
      verificationUrl: "https://app.hafnir.io/verify-email?token=abc123",
    });

    expect(email.subject).toContain("Verify your HAFNIR email");
    expect(email.html).toContain("HAFNIR");
    expect(email.html).toContain("Alex &lt;script&gt;");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("https://app.hafnir.io/verify-email?token=abc123");
    expect(email.text).toContain("https://app.hafnir.io/verify-email?token=abc123");
  });

  it("renders password reset and security notice emails", () => {
    const reset = buildPasswordResetEmail({
      name: "Trader",
      resetUrl: "https://app.hafnir.io/reset-password?token=xyz",
    });
    expect(reset.subject).toContain("Reset your HAFNIR password");
    expect(reset.html).toContain("expires in 1 hour");
    expect(reset.text).toContain("https://app.hafnir.io/reset-password?token=xyz");

    const notice = buildPasswordChangedEmail({ name: "Trader" });
    expect(notice.subject).toContain("password was updated");
    expect(notice.html).toContain("previous sessions have been revoked");
  });

  it("renders 6-digit HAFNIR OTP email with 5-minute expiry and security notice", () => {
    const otpEmail = buildOtpEmail({
      email: "trader@hafnir.io",
      otp: "739204",
      type: "sign-in",
    });

    expect(otpEmail.subject).toContain("739204");
    expect(otpEmail.html).toContain("739204");
    expect(otpEmail.html).toContain("5 minutes");
    expect(otpEmail.html).toContain("Never share this code");
    expect(otpEmail.text).toContain("Code: 739204");
  });
});
