import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  recordOtpDeliveryError,
  runWithOtpDeliveryTracking,
} from "@/lib/auth/otp-delivery";

const mockSendEmail = vi.fn();

vi.mock("resend", () => ({
  Resend: class MockResend {
    emails = {
      send: (...args: unknown[]) => mockSendEmail(...args),
    };
  },
}));

vi.mock("@/lib/auth/auth", () => ({
  getAuth: () => ({}),
}));

const mockBetterAuthPost = vi.fn();
vi.mock("better-auth/next-js", () => ({
  toNextJsHandler: () => ({
    GET: vi.fn(),
    POST: (...args: unknown[]) => mockBetterAuthPost(...args),
  }),
}));

describe("OTP email delivery tracking and route error surfacing", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/hafnir";
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("records delivery errors per request without leaking across concurrent scopes", async () => {
    const [first, second] = await Promise.all([
      runWithOtpDeliveryTracking(async () => {
        recordOtpDeliveryError(new Error("Resend API error"));
        return "ok-1";
      }),
      runWithOtpDeliveryTracking(async () => {
        return "ok-2";
      }),
    ]);

    expect(first.result).toBe("ok-1");
    expect(first.deliveryError?.message).toBe("Resend API error");
    expect(second.result).toBe("ok-2");
    expect(second.deliveryError).toBeNull();
  });

  it("converts a swallowed Better Auth 200 into 502 EMAIL_DELIVERY_FAILED when OTP email delivery fails", async () => {
    mockBetterAuthPost.mockImplementationOnce(async () => {
      recordOtpDeliveryError(new Error("Resend 403 invalid domain"));
      return NextResponse.json({ success: true }, { status: 200 });
    });

    const { POST } = await import("@/app/api/auth/[...all]/route");
    const req = new NextRequest(
      "http://localhost:3000/api/auth/email-otp/send-verification-otp",
      {
        method: "POST",
        body: JSON.stringify({ email: "trader@hafnir.io", type: "sign-in" }),
      },
    );

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body).toEqual({
      code: "EMAIL_DELIVERY_FAILED",
      message: "Unable to send verification email right now. Please try again.",
    });
  });

  it("passes through 200 when OTP email delivery succeeds", async () => {
    mockBetterAuthPost.mockResolvedValueOnce(
      NextResponse.json({ success: true }, { status: 200 }),
    );

    const { POST } = await import("@/app/api/auth/[...all]/route");
    const req = new NextRequest(
      "http://localhost:3000/api/auth/email-otp/send-verification-otp",
      {
        method: "POST",
        body: JSON.stringify({ email: "trader@hafnir.io", type: "sign-in" }),
      },
    );

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ success: true });
  });

  it("trims RESEND_API_KEY and RESEND_FROM_EMAIL and throws when Resend returns an error", async () => {
    vi.resetModules();
    process.env.RESEND_API_KEY = "  re_test_123  ";
    process.env.RESEND_FROM_EMAIL = "  hello@hafnir.systems  ";

    mockSendEmail.mockResolvedValueOnce({ data: { id: "email_1" }, error: null });

    const { sendTransactionalEmail } = await import("@/lib/email/resend");
    await sendTransactionalEmail({
      to: "trader@hafnir.io",
      content: {
        subject: "123456 is your HAFNIR verification code",
        html: "<p>123456</p>",
        text: "123456",
      },
    });

    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "hello@hafnir.systems",
        to: "trader@hafnir.io",
      }),
    );

    mockSendEmail.mockResolvedValueOnce({
      data: null,
      error: { message: "Domain not verified" },
    });

    await expect(
      sendTransactionalEmail({
        to: "trader@hafnir.io",
        content: {
          subject: "123456 is your HAFNIR verification code",
          html: "<p>123456</p>",
          text: "123456",
        },
      }),
    ).rejects.toThrow("Failed to send email via Resend: Domain not verified");
  });
});
