import { z } from "zod";

const RESERVED_USERNAMES = new Set([
  "admin",
  "hafnir",
  "support",
  "system",
  "root",
  "moderator",
  "security",
]);

export const PRIVILEGE_PROFILE_FIELDS = [
  "accountStatus",
  "account_status",
  "platformRole",
  "platform_role",
  "canTrade",
  "can_trade",
  "canCreateTokens",
  "can_create_tokens",
  "id",
  "emailVerified",
  "email_verified",
  "createdAt",
  "created_at",
  "updatedAt",
  "updated_at",
] as const;

const PRIVILEGE_FIELD_SET = new Set<string>(PRIVILEGE_PROFILE_FIELDS);

export function findDisallowedProfileFields(
  payload: Record<string, unknown>,
): string[] {
  return Object.keys(payload).filter((key) => PRIVILEGE_FIELD_SET.has(key));
}

export const usernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be at least 3 characters")
  .max(24, "Username must be at most 24 characters")
  .regex(
    /^[a-zA-Z][a-zA-Z0-9_]*$/,
    "Start with a letter; use only letters, numbers, and underscores",
  )
  .refine(
    (val) => !RESERVED_USERNAMES.has(val.toLowerCase()),
    "This username is reserved",
  )
  .refine(
    (val) => !/^0x[a-fA-F0-9]{6,}$/.test(val),
    "Username cannot resemble a wallet address",
  );

export const bioSchema = z
  .string()
  .trim()
  .max(280, "Bio must be at most 280 characters")
  .refine(
    (val) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(val),
    "Bio contains invalid control characters",
  )
  .transform((val) => (val.length === 0 ? null : val))
  .nullable();

export const websiteUrlSchema = z
  .string()
  .trim()
  .max(255, "Website URL must be at most 255 characters")
  .transform((val) => (val.length === 0 ? null : val))
  .nullable()
  .superRefine((val, ctx) => {
    if (val === null) return;
    let parsed: URL;
    try {
      parsed = new URL(val);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Website URL must be a valid URL",
      });
      return;
    }
    if (parsed.protocol !== "https:") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Website URL must use HTTPS",
      });
      return;
    }
    if (parsed.username || parsed.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Website URL cannot include embedded credentials",
      });
      return;
    }
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Website URL must include a valid domain",
      });
    }
  })
  .transform((val) => (val === null ? null : new URL(val).toString()));

export const xHandleSchema = z
  .string()
  .trim()
  .transform((val) => {
    const stripped = val.replace(/^@+/, "").toLowerCase();
    return stripped.length === 0 ? null : stripped;
  })
  .nullable()
  .refine(
    (val) => val === null || /^[a-z0-9_]{1,15}$/.test(val),
    "X handle must be 1-15 characters using letters, numbers, or underscores",
  );

export const profileUpdateSchema = z.object({
  username: usernameSchema,
  name: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(80, "Full name is too long")
    .optional()
    .or(z.literal("")),
  email: z
    .string()
    .trim()
    .email("Enter a valid email address")
    .toLowerCase()
    .optional()
    .or(z.literal("")),
  image: z
    .string()
    .trim()
    .url("Profile image must be a valid URL")
    .refine(
      (url) => url.startsWith("https://"),
      "Profile image URL must use HTTPS",
    )
    .optional()
    .or(z.literal("")),
});

export const profilePatchSchema = z
  .object({
    username: usernameSchema.optional(),
    name: profileUpdateSchema.shape.name,
    email: profileUpdateSchema.shape.email,
    image: profileUpdateSchema.shape.image,
    bio: bioSchema.optional(),
    websiteUrl: websiteUrlSchema.optional(),
    xHandle: xHandleSchema.optional(),
    isPublicProfile: z.boolean().optional(),
  })
  .strict();

export function normalizeProfilePatchAliases(
  payload: Record<string, unknown>,
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  const normalized: Record<string, unknown> = { ...payload };
  const aliasPairs = [
    ["website_url", "websiteUrl"],
    ["x_handle", "xHandle"],
    ["is_public_profile", "isPublicProfile"],
  ] as const;

  for (const [snakeKey, camelKey] of aliasPairs) {
    if (snakeKey in normalized) {
      if (camelKey in normalized && normalized[camelKey] !== normalized[snakeKey]) {
        return {
          ok: false,
          error: `Conflicting values provided for ${camelKey} and ${snakeKey}`,
        };
      }
      if (!(camelKey in normalized)) {
        normalized[camelKey] = normalized[snakeKey];
      }
      delete normalized[snakeKey];
    }
  }

  return { ok: true, data: normalized };
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}
