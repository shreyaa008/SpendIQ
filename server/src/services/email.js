
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

const transporter = nodemailer.createTransport({
  host: env.smtpHost,
  port: env.smtpPort,
  secure: env.smtpSecure,
  auth: {
    user: env.smtpUser,
    pass: env.smtpPass,
  },
});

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

  if (!env.smtpUser || !env.smtpPass) {
    throw new Error('SMTP credentials are not configured.');
  }

  return transporter.sendMail({
    from: env.mailFrom || env.smtpUser,
    to,
    subject,
    text,
    html,
  });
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
