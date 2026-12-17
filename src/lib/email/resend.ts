import { Resend } from "resend";
import type { BrandedEmailContent } from "./templates";

let cachedResend: Resend | null = null;

function getResendClient(): Resend {
  if (cachedResend) {
    return cachedResend;
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "RESEND_API_KEY is not configured. Set it in .env.local to send transactional emails.",
    );
  }

  cachedResend = new Resend(apiKey);
  return cachedResend;
}

/**
 * Sends a branded HAFNIR transactional email using the configured Resend sender identity.
 */
export async function sendTransactionalEmail(params: {
  to: string;
  content: BrandedEmailContent;
}): Promise<void> {
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  if (!from) {
    throw new Error(
      "RESEND_FROM_EMAIL is not configured. Set a verified Resend sender address in .env.local.",
    );
  }

  const resend = getResendClient();
  const { error } = await resend.emails.send({
    from,
    to: params.to,
    subject: params.content.subject,
    html: params.content.html,
    text: params.content.text,
  });

  if (error) {
    throw new Error(`Failed to send email via Resend: ${error.message}`);
  }
}
