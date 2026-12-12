// The fixed mail template (ported from Orenda's api/_lib/email.ts): heading, who sent it, app version,
// phone and browser, time in India, the message, the attachments, a footer. HTML and plain text.
// The sender's name and e-mail come from the verified sign-in token, never from the body.

import { docToHtml, docToText, escapeHtml } from './render';

/**
 * The app's name in the mail. A copy of APP_NAME: src/config/app.ts reads `import.meta.env`, which is
 * undefined once esbuild bundles this function for Node. email.test.ts fails if the two drift.
 */
export const MAIL_APP_NAME = 'Mal-E';

export interface EmailInput {
  subject: string;
  doc: unknown;
  /** The token's name claim, '' when it has none. */
  senderName: string;
  /** The token's email claim, '' when it has none. */
  email: string;
  /** False when Firebase says the account e-mail was never confirmed. */
  emailVerified: boolean;
  appVersion: string;
  userAgent: string;
  sentAtMs: number;
  attachmentNames: { name: string; bytes: number }[];
}

export interface EmailBody {
  subject: string;
  html: string;
  text: string;
}

export function indiaTime(ms: number): string {
  const s = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms));
  return `${s} IST`;
}

function size(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function buildEmail(i: EmailInput): EmailBody {
  const title = `${MAIL_APP_NAME} feedback`;
  const subjectLine = i.subject ? `${title}: ${i.subject}` : title;
  const rows: [string, string][] = [
    ['From', i.senderName || 'No name on the account'],
    [i.email && !i.emailVerified ? 'Account e-mail (not verified)' : 'Account e-mail', i.email || 'none on the account'],
    ['App version', i.appVersion || 'unknown'],
    ['Phone and browser', i.userAgent || 'unknown'],
    ['Sent', indiaTime(i.sentAtMs)],
  ];
  const files = i.attachmentNames.map((a) => `${a.name} (${size(a.bytes)})`);
  const footer = `Sent from the ${MAIL_APP_NAME} feedback page. Reply to this e-mail to answer the sender.`;

  const messageHtml = docToHtml(i.doc) || '<p style="margin:0 0 12px">(no text)</p>';
  const cell = 'padding:4px 12px 4px 0;vertical-align:top';
  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;background:#E6F6EA;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#17402C">` +
    `<div style="max-width:600px;margin:0 auto;background:#FFFFFF;border-radius:12px;padding:24px">` +
    `<h1 style="margin:0 0 16px;font-size:22px">${escapeHtml(title)}</h1>` +
    (i.subject ? `<p style="margin:0 0 16px;font-size:17px;font-weight:600">${escapeHtml(i.subject)}</p>` : '') +
    `<table style="border-collapse:collapse;font-size:14px;margin:0 0 20px">` +
    rows.map(([k, v]) => `<tr><td style="${cell};color:#4F6E5D">${escapeHtml(k)}</td><td style="${cell}">${escapeHtml(v)}</td></tr>`).join('') +
    `</table>` +
    `<div style="font-size:16px;line-height:1.5;border-top:1px solid #D7EADD;padding-top:16px">${messageHtml}</div>` +
    (files.length
      ? `<p style="margin:16px 0 4px;font-size:14px;font-weight:600">Attachments</p><ul style="margin:0;padding-left:20px;font-size:14px">${files.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>`
      : '') +
    `<p style="margin:24px 0 0;font-size:12px;color:#4F6E5D;border-top:1px solid #D7EADD;padding-top:12px">${escapeHtml(footer)}</p>` +
    `</div></body></html>`;

  const text = [
    title,
    '',
    ...(i.subject ? [i.subject, ''] : []),
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    '----',
    docToText(i.doc) || '(no text)',
    '----',
    ...(files.length ? ['', 'Attachments:', ...files.map((f) => `- ${f}`)] : []),
    '',
    footer,
  ].join('\n');

  return { subject: subjectLine, html, text };
}
