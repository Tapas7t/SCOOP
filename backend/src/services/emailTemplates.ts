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

/** "Thu 18 Dec, 3:30 pm" in the business's time zone. */
export function formatLocal(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
}

/** FUP-3: sent 15 minutes before a follow-up is due. No phone numbers or emails in the body. */
export function followUpReminderEmail(input: {
  to: string;
  agentName: string;
  leadName: string;
  dueAt: Date;
  timeZone: string;
  note: string | null;
  link: string;
}): MailMessage {
  const when = formatLocal(input.dueAt, input.timeZone);
  const lines = [
    `Hi ${input.agentName},`,
    `Your follow-up with ${input.leadName} is due at ${when}.`,
    ...(input.note ? [`Note: ${input.note}`] : []),
    'You can turn these emails off in your Scoop profile.',
  ];
  return {
    to: input.to,
    subject: `Follow up with ${input.leadName} at ${when}`,
    text: `${lines.join('\n\n')}\n\n${input.link}\n`,
    html: layout(lines, input.link, 'Open the lead'),
  };
}

export interface DigestItem {
  name: string;
  /** e.g. "3:30 pm" or "Overdue since Tue 16 Dec" or "Stale". */
  detail: string;
}

/** FUP-4: the 9:00 summary per agent. */
export function dailyDigestEmail(input: {
  to: string;
  agentName: string;
  dateLabel: string;
  today: DigestItem[];
  overdue: DigestItem[];
  link: string;
}): MailMessage {
  const section = (title: string, items: DigestItem[]) =>
    items.length === 0 ? null : { title, items };
  const sections = [
    section(`Due today (${String(input.today.length)})`, input.today),
    section(`Overdue (${String(input.overdue.length)})`, input.overdue),
  ].filter((s): s is { title: string; items: DigestItem[] } => s !== null);

  const text = [
    `Hi ${input.agentName},`,
    `Here is your day in Scoop, ${input.dateLabel}.`,
    ...sections.map(
      (s) => `${s.title}\n${s.items.map((i) => `- ${i.name}: ${i.detail}`).join('\n')}`,
    ),
    'You can turn this email off in your Scoop profile.',
  ].join('\n\n');
  const html = `<!doctype html><html><body style="font-family:sans-serif;line-height:1.5">
<p>${escapeHtml(`Hi ${input.agentName},`)}</p>
<p>${escapeHtml(`Here is your day in Scoop, ${input.dateLabel}.`)}</p>
${sections
  .map(
    (s) =>
      `<h3 style="margin:16px 0 4px">${escapeHtml(s.title)}</h3><ul>${s.items
        .map((i) => `<li><strong>${escapeHtml(i.name)}</strong>: ${escapeHtml(i.detail)}</li>`)
        .join('')}</ul>`,
  )
  .join('\n')}
<p><a href="${escapeHtml(input.link)}">Open my leads</a></p>
<p style="color:#666;font-size:12px">You can turn this email off in your Scoop profile.</p>
</body></html>`;
  return {
    to: input.to,
    subject: `Your day in Scoop: ${String(input.today.length)} due today, ${String(input.overdue.length)} overdue`,
    text: `${text}\n\n${input.link}\n`,
    html,
  };
}
