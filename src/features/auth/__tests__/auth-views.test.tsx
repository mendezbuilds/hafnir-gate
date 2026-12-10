import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SignUpView } from "@/features/auth/components/SignUpView";
import { LoginView } from "@/features/auth/components/LoginView";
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

vi.mock("@/lib/auth/auth-client", () => ({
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
});
