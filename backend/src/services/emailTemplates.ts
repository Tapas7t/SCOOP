// Transactional email bodies. Links carry the token in the URL fragment (#token=...), which
// browsers never send to servers or in Referer headers, so it can't end up in access logs.
import type { MailMessage } from './mailer.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function layout(paragraphs: string[], link: string, linkText: string): string {
  const body = paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n');
  return `<!doctype html><html><body style="font-family:sans-serif;line-height:1.5">
${body}
<p><a href="${escapeHtml(link)}">${escapeHtml(linkText)}</a></p>
<p style="color:#666;font-size:12px">If the button doesn't work, copy this link: ${escapeHtml(link)}</p>
</body></html>`;
}

export function inviteEmail(input: {
  to: string;
  inviteeName: string;
  tenantName: string;
  link: string;
  expiresInHours: number;
}): MailMessage {
  const lines = [
    `Hi ${input.inviteeName},`,
    `You've been invited to join ${input.tenantName} on Scoop.`,
    `Set your password with the link below. It expires in ${String(input.expiresInHours)} hours.`,
  ];
  return {
    to: input.to,
    subject: `You're invited to ${input.tenantName} on Scoop`,
    text: `${lines.join('\n\n')}\n\n${input.link}\n`,
    html: layout(lines, input.link, 'Accept invite'),
  };
}

export function passwordResetEmail(input: {
  to: string;
  name: string;
  link: string;
  expiresInMinutes: number;
}): MailMessage {
  const lines = [
    `Hi ${input.name},`,
    'Someone asked to reset the password for your Scoop account.',
    `Use the link below within ${String(input.expiresInMinutes)} minutes. It works once.`,
    "If this wasn't you, ignore this email: your password stays the same.",
  ];
  return {
    to: input.to,
    subject: 'Reset your Scoop password',
    text: `${lines.join('\n\n')}\n\n${input.link}\n`,
    html: layout(lines, input.link, 'Reset password'),
  };
}
