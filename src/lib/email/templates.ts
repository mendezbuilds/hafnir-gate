export interface BrandedEmailContent {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderHafnirEmailShell(params: {
  eyebrow: string;
  heading: string;
  greeting: string;
  body: string;
  ctaLabel?: string;
  ctaUrl?: string;
  expiryNote?: string;
  securityNote: string;
}): string {
  const safeUrl = params.ctaUrl ? escapeHtml(params.ctaUrl) : undefined;
  const ctaBlock =
    params.ctaLabel && safeUrl
      ? `
      <tr>
        <td align="left" style="padding: 24px 0 20px 0;">
          <a href="${safeUrl}"
             target="_blank"
             rel="noopener noreferrer"
             style="display:inline-block;padding:13px 26px;border-radius:12px;background-color:#19e6a2;color:#03140e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;font-weight:700;text-decoration:none;letter-spacing:0.01em;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </td>
      </tr>
      <tr>
        <td style="padding: 0 0 18px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;line-height:1.6;color:#7e93a0;word-break:break-all;">
          If the button does not work, copy and paste this secure link into your browser:<br />
          <a href="${safeUrl}" style="color:#6ff7cb;text-decoration:underline;">${safeUrl}</a>
        </td>
      </tr>`
      : "";

  const expiryBlock = params.expiryNote
    ? `<p style="margin:0 0 12px 0;font-size:12px;line-height:1.6;color:#96aab6;">${escapeHtml(params.expiryNote)}</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#030507;color:#f3f7f9;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#030507;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#090f14;border:1px solid #1d2b34;border-radius:20px;overflow:hidden;">
          <!-- Top Emerald-Ice Accent Bar -->
          <tr>
            <td style="height:3px;background:linear-gradient(90deg,#19e6a2 0%,#84fbe0 55%,#4f6470 100%);font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <!-- Header -->
          <tr>
            <td style="padding:28px 32px 16px 32px;border-bottom:1px solid #152129;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:16px;font-weight:700;letter-spacing:0.24em;color:#f3f7f9;">
                    <span style="color:#19e6a2;">H</span> HAFNIR
                  </td>
                  <td align="right" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#6ff7cb;">
                    ${escapeHtml(params.eyebrow)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Main Content -->
          <tr>
            <td style="padding:28px 32px 24px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
              <h1 style="margin:0 0 14px 0;font-size:22px;line-height:1.3;font-weight:600;color:#f3f7f9;">
                ${escapeHtml(params.heading)}
              </h1>
              <p style="margin:0 0 14px 0;font-size:14px;line-height:1.65;color:#cfdce3;">
                ${escapeHtml(params.greeting)}
              </p>
              <p style="margin:0 0 6px 0;font-size:14px;line-height:1.65;color:#96aab6;">
                ${escapeHtml(params.body)}
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                ${ctaBlock}
              </table>
              ${expiryBlock}
              <div style="margin-top:20px;padding:14px 16px;background-color:#05090c;border:1px solid #17232b;border-radius:12px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#7e93a0;">
                  ${escapeHtml(params.securityNote)}
                </p>
              </div>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:18px 32px 24px 32px;border-top:1px solid #152129;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;line-height:1.6;color:#5e727e;">
              HAFNIR Digital Finance Ecosystem · Non-custodial by design.<br />
              Trade · Launch · Build
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildVerificationEmail(params: {
  name: string;
  verificationUrl: string;
}): BrandedEmailContent {
  const displayName = params.name.trim() || "Trader";
  const subject = "Verify your HAFNIR email address";

  const html = renderHafnirEmailShell({
    eyebrow: "Email Verification",
    heading: "Confirm your HAFNIR account",
    greeting: `Hello ${displayName},`,
    body: "Verify your email address to secure your HAFNIR account and unlock full account recovery and security notifications.",
    ctaLabel: "Verify Email Address",
    ctaUrl: params.verificationUrl,
    expiryNote: "This verification link expires in 1 hour and can only be used once.",
    securityNote:
      "If you did not create a HAFNIR account, you can safely ignore this email. No external wallet or funds are affected.",
  });

  const text = [
    `HAFNIR — Verify your email address`,
    ``,
    `Hello ${displayName},`,
    ``,
    `Confirm your HAFNIR account by opening the secure link below:`,
    params.verificationUrl,
    ``,
    `This link expires in 1 hour and can only be used once.`,
    `If you did not create a HAFNIR account, you can safely ignore this message.`,
  ].join("\n");

  return { subject, html, text };
}

export function buildPasswordResetEmail(params: {
  name: string;
  resetUrl: string;
}): BrandedEmailContent {
  const displayName = params.name.trim() || "Trader";
  const subject = "Reset your HAFNIR password";

  const html = renderHafnirEmailShell({
    eyebrow: "Password Recovery",
    heading: "Reset your HAFNIR password",
    greeting: `Hello ${displayName},`,
    body: "We received a request to reset the password for your HAFNIR account. Use the button below to choose a new password.",
    ctaLabel: "Reset Password",
    ctaUrl: params.resetUrl,
    expiryNote: "This password reset link expires in 1 hour and invalidates active sessions once completed.",
    securityNote:
      "If you did not request a password reset, ignore this message—your current password remains unchanged.",
  });

  const text = [
    `HAFNIR — Reset your password`,
    ``,
    `Hello ${displayName},`,
    ``,
    `Open the link below to set a new password for your HAFNIR account:`,
    params.resetUrl,
    ``,
    `This link expires in 1 hour. If you did not request this, you can safely ignore this email.`,
  ].join("\n");

  return { subject, html, text };
}

export function buildPasswordChangedEmail(params: {
  name: string;
}): BrandedEmailContent {
  const displayName = params.name.trim() || "Trader";
  const subject = "Your HAFNIR password was updated";

  const html = renderHafnirEmailShell({
    eyebrow: "Security Notice",
    heading: "Password successfully updated",
    greeting: `Hello ${displayName},`,
    body: "Your HAFNIR account password was just changed, and all previous sessions have been revoked for your security.",
    securityNote:
      "If you did not authorize this change, reset your password immediately and review your account security settings.",
  });

  const text = [
    `HAFNIR — Security Notice`,
    ``,
    `Hello ${displayName},`,
    ``,
    `Your HAFNIR account password was updated and previous sessions were revoked.`,
    `If you did not make this change, reset your password immediately.`,
  ].join("\n");

  return { subject, html, text };
}

export function buildOtpEmail(params: {
  email: string;
  otp: string;
  type: "sign-in" | "email-verification" | "forget-password" | "change-email";
}): BrandedEmailContent {
  const safeOtp = escapeHtml(params.otp);
  const subject = `${params.otp} is your HAFNIR verification code`;

  const actionText =
    params.type === "email-verification"
      ? "Use the 6-digit verification code below to confirm your email address on HAFNIR."
      : "Use the 6-digit verification code below to sign in to your HAFNIR account. No password is required.";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#030507;color:#f3f7f9;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#030507;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#090f14;border:1px solid #1d2b34;border-radius:20px;overflow:hidden;">
          <tr>
            <td style="height:3px;background:linear-gradient(90deg,#19e6a2 0%,#84fbe0 55%,#4f6470 100%);font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:28px 32px 16px 32px;border-bottom:1px solid #152129;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:16px;font-weight:700;letter-spacing:0.24em;color:#f3f7f9;">
                    <span style="color:#19e6a2;">H</span> HAFNIR
                  </td>
                  <td align="right" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#6ff7cb;">
                    One-Time Code
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 24px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
              <h1 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;font-weight:600;color:#f3f7f9;">
                Your HAFNIR verification code
              </h1>
              <p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#96aab6;">
                ${escapeHtml(actionText)}
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="center" style="padding:20px 16px;background-color:#05090c;border:1px solid #19e6a2;border-radius:16px;">
                    <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:700;letter-spacing:0.32em;color:#84fbe0;">
                      ${safeOtp}
                    </span>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 12px 0;font-size:12px;line-height:1.6;color:#cfdce3;">
                This code expires in <strong>5 minutes</strong> and can only be used once.
              </p>
              <div style="margin-top:16px;padding:14px 16px;background-color:#05090c;border:1px solid #17232b;border-radius:12px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#7e93a0;">
                  Security notice: Never share this code with anyone, including HAFNIR support. If you did not request this code, you can safely ignore this email.
                </p>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px 24px 32px;border-top:1px solid #152129;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;line-height:1.6;color:#5e727e;">
              HAFNIR Digital Finance Ecosystem · Non-custodial by design.<br />
              Trade · Launch · Build
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `HAFNIR — Verification Code`,
    ``,
    actionText,
    ``,
    `Code: ${params.otp}`,
    ``,
    `This code expires in 5 minutes and can only be used once.`,
    `Security notice: Never share this code with anyone. If you did not request it, ignore this email.`,
  ].join("\n");

  return { subject, html, text };
}

function getAppBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.BETTER_AUTH_URL?.trim() ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");
}

/**
 * Sent once per eligibility cycle when a user's confirmed available rewards reach >= $5.00.
 * Offers two clear choices: request a payout or continue accumulating rewards.
 */
export function buildPayoutEligibilityEmail(params: {
  name: string;
  availableBalanceUsd: string;
}): BrandedEmailContent {
  const baseUrl = getAppBaseUrl();
  const requestUrl = `${baseUrl}/rewards?action=payout`;
  const accumulateUrl = `${baseUrl}/rewards`;
  const subject = `Your HAFNIR rewards ($${params.availableBalanceUsd}) are eligible for payout`;

  const html = renderHafnirEmailShell({
    eyebrow: "Rewards Eligible",
    heading: "You are eligible for a HAFNIR reward payout",
    greeting: `Hello ${params.name},`,
    body: `Your confirmed available rewards balance has reached $${params.availableBalanceUsd} (minimum $5.00 combined across Trader Rewards, Creator Rewards, and Referral Rewards). Payouts are settled in USDC on Solana within 8 hours of approval with 0% HAFNIR platform fees. You can request a payout now or continue accumulating rewards at ${accumulateUrl}.`,
    ctaLabel: "Request Payout",
    ctaUrl: requestUrl,
    securityNote:
      "You will not receive repeated eligibility alerts for subsequent reward credits while your balance remains above $5.00. Only confirmed rewards count toward payout eligibility.",
  });

  const text = [
    `HAFNIR — Rewards Eligible for Payout`,
    ``,
    `Hello ${params.name},`,
    `Your confirmed available rewards balance has reached $${params.availableBalanceUsd} (minimum $5.00 combined across Trader Rewards, Creator Rewards, and Referral Rewards).`,
    `Payouts are settled in USDC on Solana within 8 hours of approval (0% HAFNIR platform fees).`,
    ``,
    `Option 1 — Request Payout: ${requestUrl}`,
    `Option 2 — Continue Accumulating: ${accumulateUrl}`,
  ].join("\n");

  return { subject, html, text };
}

export function buildPayoutRequestedEmail(params: {
  name: string;
  referenceId: string;
  amountUsd: string;
  network: "solana" | "robinhood";
  destinationAddress: string;
}): BrandedEmailContent {
  const baseUrl = getAppBaseUrl();
  const rewardsUrl = `${baseUrl}/rewards`;
  const networkLabel = params.network === "solana" ? "Solana" : "Robinhood Chain";
  const subject = `Payout request received (${params.referenceId}) — $${params.amountUsd}`;

  const html = renderHafnirEmailShell({
    eyebrow: "Payout Requested",
    heading: "Your HAFNIR payout request has been recorded",
    greeting: `Hello ${params.name},`,
    body: `We have received your payout request ${params.referenceId} for $${params.amountUsd} on ${networkLabel} to ${params.destinationAddress}. Target settlement time: within 8 hours. HAFNIR platform fee: $0.00 (0%). Standard blockchain network fees remain separate from HAFNIR platform fees.`,
    ctaLabel: "Track Payout Status",
    ctaUrl: rewardsUrl,
    securityNote:
      "Your requested balance is reserved while your payout is queued. A payout is only marked Paid after independent on-chain settlement verification.",
  });

  const text = [
    `HAFNIR — Payout Request Received (${params.referenceId})`,
    ``,
    `Amount: $${params.amountUsd} (0% HAFNIR platform fee)`,
    `Network: ${networkLabel}`,
    `Destination: ${params.destinationAddress}`,
    `Track status: ${rewardsUrl}`,
  ].join("\n");

  return { subject, html, text };
}

export function buildPayoutProcessingEmail(params: {
  name: string;
  referenceId: string;
  amountUsd: string;
  network: "solana" | "robinhood";
}): BrandedEmailContent {
  const baseUrl = getAppBaseUrl();
  const rewardsUrl = `${baseUrl}/rewards`;
  const networkLabel = params.network === "solana" ? "Solana" : "Robinhood Chain";
  const subject = `Payout processing (${params.referenceId}) — $${params.amountUsd}`;

  const html = renderHafnirEmailShell({
    eyebrow: "Payout Processing",
    heading: "Your HAFNIR payout is being processed",
    greeting: `Hello ${params.name},`,
    body: `Payout ${params.referenceId} for $${params.amountUsd} on ${networkLabel} is currently processing. Once on-chain settlement is independently verified, your official HAFNIR payout certificate will be issued.`,
    ctaLabel: "View Rewards & Payouts",
    ctaUrl: rewardsUrl,
    securityNote:
      "No action is required. You will receive another confirmation email with your payout certificate once settlement is verified.",
  });

  const text = [
    `HAFNIR — Payout Processing (${params.referenceId})`,
    ``,
    `Amount: $${params.amountUsd} on ${networkLabel}`,
    `Track status: ${rewardsUrl}`,
  ].join("\n");

  return { subject, html, text };
}

export function buildPayoutSuccessEmail(params: {
  name: string;
  referenceId: string;
  amountUsd: string;
  network: "solana" | "robinhood";
  txSignature: string;
  verificationCode: string;
}): BrandedEmailContent {
  const baseUrl = getAppBaseUrl();
  const certUrl = `${baseUrl}/rewards/certificates/${encodeURIComponent(params.referenceId)}`;
  const networkLabel = params.network === "solana" ? "Solana" : "Robinhood Chain";
  const subject = `Payout settled (${params.referenceId}) — $${params.amountUsd} paid`;

  const html = renderHafnirEmailShell({
    eyebrow: "Payout Settled",
    heading: "Your HAFNIR payout has been settled",
    greeting: `Hello ${params.name},`,
    body: `Your payout ${params.referenceId} for $${params.amountUsd} (0% HAFNIR platform fee) has been verified and settled on ${networkLabel}. Transaction reference: ${params.txSignature}. Certificate verification code: ${params.verificationCode}.`,
    ctaLabel: "View Payout Certificate",
    ctaUrl: certUrl,
    securityNote:
      "Your official HAFNIR Payout Certificate is now available to view, download, and verify using the link above.",
  });

  const text = [
    `HAFNIR — Payout Settled (${params.referenceId})`,
    ``,
    `Amount Paid: $${params.amountUsd} (0% HAFNIR platform fee)`,
    `Network: ${networkLabel}`,
    `Transaction Reference: ${params.txSignature}`,
    `Verification Code: ${params.verificationCode}`,
    `View Certificate: ${certUrl}`,
  ].join("\n");

  return { subject, html, text };
}

export function buildPayoutFailedEmail(params: {
  name: string;
  referenceId: string;
  amountUsd: string;
  reason: string;
}): BrandedEmailContent {
  const baseUrl = getAppBaseUrl();
  const rewardsUrl = `${baseUrl}/rewards`;
  const subject = `Payout failed (${params.referenceId}) — $${params.amountUsd}`;

  const html = renderHafnirEmailShell({
    eyebrow: "Payout Failed",
    heading: "Your HAFNIR payout could not be completed",
    greeting: `Hello ${params.name},`,
    body: `Payout ${params.referenceId} for $${params.amountUsd} did not complete (${params.reason}). Your reserved reward balance has been released back to your confirmed available balance.`,
    ctaLabel: "Return to Rewards",
    ctaUrl: rewardsUrl,
    securityNote:
      "Your confirmed rewards remain intact. Review your destination address and submit a new payout request when ready.",
  });

  const text = [
    `HAFNIR — Payout Failed (${params.referenceId})`,
    ``,
    `Amount: $${params.amountUsd}`,
    `Reason: ${params.reason}`,
    `Your reserved balance has been released back to your available rewards: ${rewardsUrl}`,
  ].join("\n");

  return { subject, html, text };
}
