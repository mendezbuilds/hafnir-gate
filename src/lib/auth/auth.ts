import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { emailOTP } from "better-auth/plugins";
import { getDb, schema } from "@/lib/db";
import { sendTransactionalEmail } from "@/lib/email/resend";
import {
  buildOtpEmail,
  buildVerificationEmail,
} from "@/lib/email/templates";
import { resolveTrustedOrigins } from "./origins";
import { recordOtpDeliveryError } from "./otp-delivery";
import { hafnirWalletPlugin } from "./wallet-plugin";

export { resolveTrustedOrigins };

function createAuthInstance() {
  const baseUrl =
    process.env.BETTER_AUTH_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://localhost:3000";

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

  const rateLimitWindow = Number(
    process.env.AUTH_RATE_LIMIT_WINDOW_SECONDS ?? "60",
  );
  const rateLimitMax = Number(
    process.env.AUTH_RATE_LIMIT_MAX_ATTEMPTS ?? "20",
  );

  return betterAuth({
    appName: "HAFNIR",
    baseURL: baseUrl,
    trustedOrigins: (request) =>
      resolveTrustedOrigins(baseUrl, request?.headers.get("origin")),
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema,
    }),
    user: {
      additionalFields: {
        username: {
          type: "string",
          required: false,
        },
        usernameNormalized: {
          type: "string",
          required: false,
        },
        onboardingCompleted: {
          type: "boolean",
          required: false,
          defaultValue: true,
        },
        preferredMarketChain: {
          type: "string",
          required: false,
          defaultValue: "all",
        },
        accountStatus: {
          type: "string",
          required: false,
          defaultValue: "active",
          input: false,
        },
        platformRole: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: false,
        },
        canTrade: {
          type: "boolean",
          required: false,
          defaultValue: true,
          input: false,
        },
        canCreateTokens: {
          type: "boolean",
          required: false,
          defaultValue: true,
          input: false,
        },
        bio: {
          type: "string",
          required: false,
          input: false,
        },
        websiteUrl: {
          type: "string",
          required: false,
          input: false,
        },
        xHandle: {
          type: "string",
          required: false,
          input: false,
        },
        isPublicProfile: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    // Password-based auth disabled in favor of passwordless Email OTP, Google OAuth, and Wallet Auth.
    // Existing user/account records remain intact and can sign in seamlessly via Email OTP.
    emailAndPassword: {
      enabled: false,
    },
    emailVerification: {
      sendOnSignUp: false,
      sendOnSignIn: false,
      autoSignInAfterVerification: true,
      expiresIn: 3600,
      async sendVerificationEmail({ user, url }) {
        try {
          await sendTransactionalEmail({
            to: user.email,
            content: buildVerificationEmail({
              name: user.name,
              verificationUrl: url,
            }),
          });
        } catch (err) {
          console.error("[HAFNIR Auth] Failed to send verification email:", err);
          recordOtpDeliveryError(err);
          throw err;
        }
      },
    },
    socialProviders:
      googleClientId && googleClientSecret
        ? {
            google: {
              clientId: googleClientId,
              clientSecret: googleClientSecret,
              prompt: "select_account",
            },
          }
        : undefined,
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5,
      },
    },
    rateLimit: {
      enabled: true,
      window: Number.isFinite(rateLimitWindow) ? rateLimitWindow : 60,
      max: Number.isFinite(rateLimitMax) ? rateLimitMax : 20,
      storage: "database",
      customRules: {
        "/email-otp/send-verification-otp": { window: 60, max: 5 },
        "/sign-in/email-otp": { window: 60, max: 10 },
        "/send-verification-email": { window: 60, max: 5 },
        "/wallet/nonce": { window: 60, max: 15 },
        "/wallet/verify": { window: 60, max: 12 },
      },
    },
    advanced: {
      useSecureCookies: process.env.NODE_ENV === "production",
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      },
    },
    plugins: [
      nextCookies(),
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 5,
        storeOTP: "hashed",
        disableSignUp: false,
        async sendVerificationOTP({ email, otp, type }) {
          try {
            await sendTransactionalEmail({
              to: email,
              content: buildOtpEmail({ email, otp, type }),
            });
          } catch (err) {
            console.error("[HAFNIR Auth] Failed to send OTP email:", err);
            recordOtpDeliveryError(err);
            throw err;
          }
        },
      }),
      hafnirWalletPlugin(),
    ],
  });
}

type AuthInstance = ReturnType<typeof createAuthInstance>;

let cachedAuth: AuthInstance | null = null;

/**
 * Lazily returns the singleton Better Auth server instance.
 */
export function getAuth(): AuthInstance {
  if (!cachedAuth) {
    cachedAuth = createAuthInstance();
  }
  return cachedAuth;
}
