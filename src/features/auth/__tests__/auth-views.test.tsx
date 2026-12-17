import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SignUpView } from "@/features/auth/components/SignUpView";
import { LoginView } from "@/features/auth/components/LoginView";
import { ProfileSetupView } from "@/features/auth/components/ProfileSetupView";
import { VerifyEmailView } from "@/features/auth/components/VerifyEmailView";

const mockPush = vi.fn();
const mockRefresh = vi.fn();
const mockOpenWalletModal = vi.fn();
let mockSearchParams = new URLSearchParams();

vi.mock("@/features/wallet/components/WalletProviders", () => ({
  useWalletModal: () => ({
    openWalletModal: mockOpenWalletModal,
    closeWalletModal: vi.fn(),
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
  useSearchParams: () => mockSearchParams,
}));

const mockSendVerificationOtp = vi.fn();
const mockSignInEmailOtp = vi.fn();
const mockSignInSocial = vi.fn();
const mockVerifyEmail = vi.fn();
const mockSendVerificationEmail = vi.fn();
const mockClientGetSession = vi.fn();

vi.mock("@/lib/auth/auth-client", () => ({
  authClient: {
    getSession: (...args: unknown[]) => mockClientGetSession(...args),
  },
  emailOtp: {
    sendVerificationOtp: (...args: unknown[]) => mockSendVerificationOtp(...args),
  },
  signIn: {
    emailOtp: (...args: unknown[]) => mockSignInEmailOtp(...args),
    social: (...args: unknown[]) => mockSignInSocial(...args),
  },
  verifyEmail: (...args: unknown[]) => mockVerifyEmail(...args),
  sendVerificationEmail: (...args: unknown[]) => mockSendVerificationEmail(...args),
}));

describe("HAFNIR Passwordless Authentication Views", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
  });

  it("handles SignUpView 3 options and Email OTP registration flow", async () => {
    mockSendVerificationOtp.mockResolvedValueOnce({ data: { success: true } });
    mockSignInEmailOtp.mockResolvedValueOnce({
      error: { message: "Invalid OTP" },
    });

    render(<SignUpView googleEnabled />);
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue with Email" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connect Wallet" }));
    expect(mockOpenWalletModal).toHaveBeenCalledWith({ mode: "auth" });

    expect(screen.queryByLabelText("Email Address")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue with Email" }));

    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "alex@hafnir.io" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send 6-Digit Code" }));

    await waitFor(() => {
      expect(
        screen.getByLabelText("6-Digit Verification Code"),
      ).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: /Resend code in 60s/i })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("6-Digit Verification Code"), {
      target: { value: "111111" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Continue" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Invalid OTP");
    });

    mockSignInEmailOtp.mockResolvedValueOnce({
      data: { user: { id: "u1", username: null } },
    });
    fireEvent.change(screen.getByLabelText("6-Digit Verification Code"), {
      target: { value: "482910" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Continue" }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/onboarding/profile");
    });
  });

  it("routes returning Email OTP user with username directly to /dashboard", async () => {
    mockSendVerificationOtp.mockResolvedValueOnce({ data: { success: true } });
    mockSignInEmailOtp.mockResolvedValueOnce({
      data: { user: { id: "u2", username: "alex_hf" } },
    });

    render(<LoginView googleEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Email" }));
    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "alex@hafnir.io" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send 6-Digit Code" }));

    await waitFor(() => {
      expect(
        screen.getByLabelText("6-Digit Verification Code"),
      ).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("6-Digit Verification Code"), {
      target: { value: "482910" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Continue" }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/dashboard");
    });
  });

  it("handles LoginView Google, Wallet, and Email OTP with rate-limit error", async () => {
    mockSendVerificationOtp.mockResolvedValueOnce({
      error: { status: 429, message: "Too many requests" },
    });

    render(<LoginView googleEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Connect Wallet" }));
    expect(mockOpenWalletModal).toHaveBeenCalledWith({ mode: "auth" });

    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(mockSignInSocial).toHaveBeenCalledWith({
      provider: "google",
      callbackURL: "/dashboard",
      errorCallbackURL: "/login?error=oauth_failed",
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue with Email" }));
    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "alex@hafnir.io" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send 6-Digit Code" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Too many requests");
    });
  });

  it("verifies email token and supports expired token resend on VerifyEmailView", async () => {
    mockSearchParams = new URLSearchParams("token=expired_tok");
    mockVerifyEmail.mockResolvedValueOnce({
      error: { message: "Token expired" },
    });

    render(<VerifyEmailView />);

    await waitFor(() => {
      expect(screen.getByText("Verification Link Expired")).toBeInTheDocument();
    });

    mockSendVerificationEmail.mockResolvedValueOnce({ data: { status: true } });
    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "alex@hafnir.io" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Resend Verification Email" }),
    );

    await waitFor(() => {
      expect(mockSendVerificationEmail).toHaveBeenCalled();
    });
  });

  it("refreshes client session and routes to /dashboard after ProfileSetupView completion (Email/Google/Wallet)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/profile/username-available")) {
        return new Response(JSON.stringify({ available: true }), { status: 200 });
      }
      if (url.includes("/api/profile")) {
        return new Response(
          JSON.stringify({
            user: { username: "hafnir_pro", onboardingCompleted: true },
            verificationSent: false,
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });
    mockClientGetSession.mockResolvedValueOnce({
      data: { user: { username: "hafnir_pro", onboardingCompleted: true } },
    });

    render(
      <ProfileSetupView
        initialName="HAFNIR Trader"
        initialEmail="trader@hafnir.io"
        emailVerified
      />,
    );

    fireEvent.change(screen.getByLabelText("Username (Required)"), {
      target: { value: "hafnir_pro" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Continue to Dashboard" }),
    );

    await waitFor(() => {
      expect(mockClientGetSession).toHaveBeenCalledWith({
        query: { disableCookieCache: true },
      });
      expect(mockPush).toHaveBeenCalledWith("/dashboard");
      expect(mockRefresh).toHaveBeenCalled();
    });
  });

  it("preserves pending-verification redirect when wallet user adds an unverified email", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/profile/username-available")) {
        return new Response(JSON.stringify({ available: true }), { status: 200 });
      }
      if (url.includes("/api/profile")) {
        return new Response(
          JSON.stringify({
            user: { username: "wallet_pro", onboardingCompleted: true },
            verificationSent: true,
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });
    mockClientGetSession.mockResolvedValueOnce({
      data: { user: { username: "wallet_pro", onboardingCompleted: true } },
    });

    render(<ProfileSetupView initialName="HAFNIR Trader" emailVerified={false} />);

    fireEvent.change(screen.getByLabelText("Username (Required)"), {
      target: { value: "wallet_pro" },
    });
    fireEvent.change(screen.getByLabelText("Email Address (Optional)"), {
      target: { value: "wallet@hafnir.io" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Continue to Dashboard" }),
    );

    await waitFor(() => {
      expect(mockClientGetSession).toHaveBeenCalledWith({
        query: { disableCookieCache: true },
      });
      expect(mockPush).toHaveBeenCalledWith(
        "/verify-email?pending=1&email=wallet%40hafnir.io",
      );
      expect(mockRefresh).toHaveBeenCalled();
    });
  });

  it("resends OTP with visible confirmation and surfaces delivery failures in UI", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockSendVerificationOtp
        .mockResolvedValueOnce({ data: { success: true } })
        .mockResolvedValueOnce({ data: { success: true } })
        .mockResolvedValueOnce({
          error: {
            status: 502,
            message:
              "Unable to send verification email right now. Please try again.",
          },
        });

      render(<LoginView googleEnabled />);
      fireEvent.click(screen.getByRole("button", { name: "Continue with Email" }));
      fireEvent.change(screen.getByLabelText("Email Address"), {
        target: { value: "alex@hafnir.io" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Send 6-Digit Code" }));

      await waitFor(() => {
        expect(
          screen.getByText(
            "A 6-digit verification code has been sent. It expires in 5 minutes.",
          ),
        ).toBeInTheDocument();
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      const resendButton = screen.getByRole("button", { name: "Resend code" });
      expect(resendButton).toBeEnabled();
      fireEvent.click(resendButton);

      await waitFor(() => {
        expect(
          screen.getByText(
            "A new 6-digit verification code has been sent. It expires in 5 minutes.",
          ),
        ).toBeInTheDocument();
      });
      expect(mockSendVerificationOtp).toHaveBeenCalledTimes(2);
      expect(
        screen.getByRole("button", { name: /Resend code in 60s/i }),
      ).toBeDisabled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      fireEvent.click(screen.getByRole("button", { name: "Resend code" }));

      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Unable to send verification email right now. Please try again.",
        );
      });
      expect(screen.getByRole("button", { name: "Resend code" })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });
});
