import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { authenticateWithWallet, issueWalletNonce } from "@/lib/wallet/service";

const nonceBodySchema = z.object({
  chainFamily: z.enum(["evm", "solana"]),
  chainId: z.string().min(1),
  address: z.string().min(1),
  purpose: z.enum(["auth", "link"]).default("auth"),
});

const verifyBodySchema = z.object({
  nonce: z.string().min(16),
  chainFamily: z.enum(["evm", "solana"]),
  chainId: z.string().min(1),
  address: z.string().min(1),
  signature: z.string().min(1),
  walletProvider: z.string().min(1).max(40),
});

/**
 * Better Auth plugin that exposes /api/auth/wallet/nonce and /api/auth/wallet/verify
 * and issues standard Better Auth HTTP-only sessions upon cryptographic verification.
 */
export function hafnirWalletPlugin(): BetterAuthPlugin {
  return {
    id: "hafnir-wallet",
    endpoints: {
      walletNonce: createAuthEndpoint(
        "/wallet/nonce",
        {
          method: "POST",
          body: nonceBodySchema,
        },
        async (ctx) => {
          let requestedByUserId: string | undefined;
          if (ctx.body.purpose === "link") {
            const session = await getServerSession();
            if (!session) {
              throw new APIError("UNAUTHORIZED", {
                message: "Authentication required for wallet linking.",
              });
            }
            const authz = await requireNotSuspended(session.user.id);
            if (!authz.ok) {
              throw new APIError("FORBIDDEN", {
                message: authz.error,
              });
            }
            requestedByUserId = session.user.id;
          }

          try {
            const originHeader = ctx.headers?.get("origin") ?? undefined;
            const challenge = await issueWalletNonce({
              chainFamily: ctx.body.chainFamily,
              chainId: ctx.body.chainId,
              address: ctx.body.address,
              purpose: ctx.body.purpose,
              requestedByUserId,
              origin: originHeader,
            });
            return ctx.json(challenge);
          } catch (err) {
            throw new APIError("BAD_REQUEST", {
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to issue wallet challenge",
            });
          }
        },
      ),
      walletVerify: createAuthEndpoint(
        "/wallet/verify",
        {
          method: "POST",
          body: verifyBodySchema,
        },
        async (ctx) => {
          const authResult = await authenticateWithWallet({
            nonce: ctx.body.nonce,
            chainFamily: ctx.body.chainFamily,
            chainId: ctx.body.chainId,
            address: ctx.body.address,
            signature: ctx.body.signature,
            walletProvider: ctx.body.walletProvider,
          });

          if (!authResult.ok) {
            throw new APIError("UNAUTHORIZED", {
              message: authResult.error,
            });
          }

          const createdSession = await ctx.context.internalAdapter.createSession(
            authResult.user.id,
            false,
          );

          if (!createdSession) {
            throw new APIError("INTERNAL_SERVER_ERROR", {
              message: "Failed to create authenticated session",
            });
          }

          await setSessionCookie(ctx, {
            session: createdSession,
            user: {
              ...authResult.user,
              email: authResult.user.email ?? "",
            },
          });

          return ctx.json({
            user: {
              id: authResult.user.id,
              name: authResult.user.name,
              username: authResult.user.username,
              email: authResult.user.email,
              emailVerified: authResult.user.emailVerified,
              onboardingCompleted: authResult.user.onboardingCompleted,
            },
            isNewUser: authResult.isNewUser,
            needsOnboarding: authResult.needsOnboarding,
          });
        },
      ),
    },
  };
}
