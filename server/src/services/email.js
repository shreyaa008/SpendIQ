import { env } from '../config/env.js';

// Used only by automated tests.
let lastTestEmail = null;

export function getLastTestEmail() {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Test email access is only available in test mode.');
  }

  return lastTestEmail;
}

export function clearLastTestEmail() {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Test email access is only available in test mode.');
  }

  lastTestEmail = null;
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

async function sendEmail({ to, subject, text, html }) {
  if (process.env.NODE_ENV === 'test') {
    lastTestEmail = { to, subject, text, html };
    return { accepted: [to], messageId: 'test-email' };
  }

  const url = env.gasMailUrl;
  const secret = env.gasMailSecret;

  if (!url || !secret) {
    throw new Error('Mail relay is not configured (GAS_MAIL_URL / GAS_MAIL_SECRET).');
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ secret, to, subject, text, html }),
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok || !result.ok) {
    throw new Error(
      `Mail relay failed (${response.status}): ${result.error || 'Unknown error'}`
    );
  }

  return {
    accepted: [to],
    messageId: 'gas-relay',
  };
}

export async function sendWelcomeEmail(to, name) {
  const safeName = escapeHtml(name);

  return sendEmail({
    to,
    subject: 'Welcome to SpendIQ AI!',
    text: `Hi ${name}, welcome to SpendIQ AI! Your account has been created successfully.`,
    html: `<h2>Welcome to SpendIQ AI, ${safeName}!</h2>
      <p>Your account has been created successfully.</p>
      <p>Start managing your finances smarter with SpendIQ.</p>`,
  });
}

export async function sendOtpEmail(to, name, otp) {
  return sendEmail({
    to,
    subject: 'Your SpendIQ Login OTP',
    text: `Hi ${name}, your SpendIQ login OTP is ${otp}. It expires in 5 minutes. Do not share it with anyone.`,
    html: `<h2>SpendIQ Login Verification</h2>
      <p>Hi ${escapeHtml(name)},</p>
      <p>Your login verification code is:</p>
      <h1 style="letter-spacing:8px">${escapeHtml(otp)}</h1>
      <p>This code expires in 5 minutes. Do not share it with anyone.</p>`,
  });
}