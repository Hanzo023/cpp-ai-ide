import nodemailer from 'nodemailer';
import { redactSecrets, syncDotEnvFromDisk } from '../config';
import { sanitizeSecurityHeaderField } from './securityAlertService';

// =============================================================================
// Security Alert Email Transport (Gmail SMTP via App Password OR Resend API)
// =============================================================================
// Never logs credentials, tokens, or recipient addresses.

export type EmailProviderKind = 'smtp' | 'resend' | 'none';

export interface EmailTransportStatus {
  configured: boolean;
  provider: EmailProviderKind;
}

export interface NewDeviceAlertEmailParams {
  toEmail: string;
  deviceLabel: string;
  platform: string;
  userAgentSummary: string;
  ipMasked?: string;
  signedInAtMs: number;
  revokeUrl: string;
  approveUrl: string;
  accountUrl: string;
}

export interface SendAlertEmailResult {
  sent: boolean;
  provider: EmailProviderKind;
  reason?: string;
}

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

interface ResendConfig {
  apiKey: string;
  from: string;
}

function readSmtpConfig(): SmtpConfig | null {
  syncDotEnvFromDisk();
  const user = (process.env.SMTP_USER || process.env.GMAIL_SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || process.env.GMAIL_SMTP_APP_PASSWORD || '').trim();
  if (!user || !pass) return null;

  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const portRaw = Number.parseInt((process.env.SMTP_PORT || '465').trim(), 10);
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 465;
  const secure = port === 465;
  const from = (process.env.SMTP_FROM || `C++ AI Studio Security <${user}>`).trim();
  return { host, port, secure, user, pass, from };
}

function readResendConfig(): ResendConfig | null {
  syncDotEnvFromDisk();
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) return null;
  const from = (
    process.env.SECURITY_ALERT_FROM_EMAIL ||
    'C++ AI Studio Security <onboarding@resend.dev>'
  ).trim();
  return { apiKey, from };
}

export function getEmailTransportStatus(): EmailTransportStatus {
  if (readSmtpConfig()) {
    return { configured: true, provider: 'smtp' };
  }
  if (readResendConfig()) {
    return { configured: true, provider: 'resend' };
  }
  return { configured: false, provider: 'none' };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatUtcTimestamp(ms: number): string {
  try {
    return new Date(ms).toUTCString();
  } catch {
    return new Date().toUTCString();
  }
}

export function buildNewDeviceAlertEmail(params: NewDeviceAlertEmailParams): {
  subject: string;
  text: string;
  html: string;
} {
  const safeDevice = sanitizeSecurityHeaderField(params.deviceLabel, 128, 'New Device');
  const safePlatform = sanitizeSecurityHeaderField(params.platform, 64, 'Unknown Platform');
  const safeAgent = sanitizeSecurityHeaderField(params.userAgentSummary, 256, safePlatform);
  const safeToEmail = sanitizeSecurityHeaderField(params.toEmail, 254, '');
  const timeStr = formatUtcTimestamp(params.signedInAtMs);
  const ipLine = params.ipMasked
    ? sanitizeSecurityHeaderField(params.ipMasked, 64, 'Unavailable')
    : 'Unavailable';

  const subject = sanitizeSecurityHeaderField(
    `Security alert: New sign-in on ${safeDevice} (${safePlatform}) — C++ AI Studio`,
    256,
    'Security alert: New sign-in — C++ AI Studio'
  );

  const text = [
    'C++ AI Studio — New Device Sign-In Alert',
    '',
    `A new device just signed in to your account (${safeToEmail}).`,
    '',
    `Device: ${safeDevice}`,
    `Platform: ${safePlatform}`,
    `Client: ${safeAgent}`,
    `Network: ${ipLine}`,
    `Time: ${timeStr}`,
    '',
    'Was this you?',
    `- Log this device out immediately: ${params.revokeUrl}`,
    `- Yes, keep this device signed in: ${params.approveUrl}`,
    '',
    `Manage all active devices anytime in Settings -> Account: ${params.accountUrl}`,
    'These links expire in 24 hours.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px;background-color:#09090b;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background-color:#111113;border:1px solid #27272a;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="padding:20px 24px;border-bottom:1px solid #27272a;background-color:#18181b;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#38bdf8;font-family:monospace;">C++ AI STUDIO · ACCOUNT SECURITY</div>
        <h1 style="margin:8px 0 0;font-size:20px;line-height:1.3;color:#f4f4f5;">New device signed in to your account</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#a1a1aa;">
          Your account <strong style="color:#f4f4f5;">${escapeHtml(safeToEmail)}</strong> was just accessed from another device while your account already had an active device registered.
        </p>

        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 20px;background-color:#09090b;border:1px solid #27272a;border-radius:8px;">
          <tr>
            <td style="padding:12px 14px;border-bottom:1px solid #27272a;font-size:12px;color:#71717a;width:110px;">Device</td>
            <td style="padding:12px 14px;border-bottom:1px solid #27272a;font-size:13px;font-weight:600;color:#f4f4f5;">${escapeHtml(safeDevice)} (${escapeHtml(safePlatform)})</td>
          </tr>
          <tr>
            <td style="padding:12px 14px;border-bottom:1px solid #27272a;font-size:12px;color:#71717a;">Client</td>
            <td style="padding:12px 14px;border-bottom:1px solid #27272a;font-size:13px;color:#e4e4e7;">${escapeHtml(safeAgent)}</td>
          </tr>
          <tr>
            <td style="padding:12px 14px;border-bottom:1px solid #27272a;font-size:12px;color:#71717a;">Network</td>
            <td style="padding:12px 14px;border-bottom:1px solid #27272a;font-size:13px;font-family:monospace;color:#e4e4e7;">${escapeHtml(ipLine)}</td>
          </tr>
          <tr>
            <td style="padding:12px 14px;font-size:12px;color:#71717a;">Signed in</td>
            <td style="padding:12px 14px;font-size:13px;font-family:monospace;color:#e4e4e7;">${escapeHtml(timeStr)}</td>
          </tr>
        </table>

        <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#d4d4d8;">
          If you don&apos;t recognize this sign-in, log that device out right away.
        </p>

        <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 20px;">
          <tr>
            <td style="padding-right:10px;padding-bottom:8px;">
              <a href="${escapeHtml(params.revokeUrl)}" style="display:inline-block;padding:11px 18px;background-color:#dc2626;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;border-radius:8px;">Log This Device Out</a>
            </td>
            <td style="padding-bottom:8px;">
              <a href="${escapeHtml(params.approveUrl)}" style="display:inline-block;padding:11px 18px;background-color:#27272a;border:1px solid #3f3f46;color:#f4f4f5;text-decoration:none;font-size:13px;font-weight:600;border-radius:8px;">Yes, Keep Signed In</a>
            </td>
          </tr>
        </table>

        <p style="margin:0;font-size:12px;line-height:1.5;color:#71717a;">
          These action links expire in 24 hours. You can also inspect or revoke any device anytime in
          <a href="${escapeHtml(params.accountUrl)}" style="color:#38bdf8;text-decoration:underline;">Settings &rarr; Account</a>.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

export async function sendNewDeviceAlertEmail(
  params: NewDeviceAlertEmailParams,
  options?: { fetchImpl?: typeof fetch }
): Promise<SendAlertEmailResult> {
  const { subject, text, html } = buildNewDeviceAlertEmail(params);
  const safeRecipient = sanitizeSecurityHeaderField(params.toEmail, 254, '');

  const smtp = readSmtpConfig();
  if (smtp) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 12_000,
      });
      await transporter.sendMail({
        from: smtp.from,
        to: safeRecipient,
        subject,
        text,
        html,
      });
      return { sent: true, provider: 'smtp' };
    } catch (err) {
      const rawReason = err instanceof Error ? err.message : 'SMTP delivery failed.';
      const reason = redactSecrets(rawReason, [smtp.pass, smtp.user]);
      return { sent: false, provider: 'smtp', reason };
    }
  }

  const resend = readResendConfig();
  if (resend) {
    try {
      const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
      const response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resend.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: resend.from,
          to: [safeRecipient],
          subject,
          text,
          html,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        return {
          sent: false,
          provider: 'resend',
          reason: `Resend returned HTTP ${response.status}.`,
        };
      }
      return { sent: true, provider: 'resend' };
    } catch (err) {
      const rawReason = err instanceof Error ? err.message : 'Resend delivery failed.';
      const reason = redactSecrets(rawReason, [resend.apiKey]);
      return { sent: false, provider: 'resend', reason };
    }
  }

  return {
    sent: false,
    provider: 'none',
    reason: 'Outbound email transport is not configured (set SMTP_USER/SMTP_PASS or RESEND_API_KEY).',
  };
}
