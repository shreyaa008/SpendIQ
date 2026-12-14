import crypto from 'node:crypto';
import { EmailOtp } from '../models/index.js';
import { env } from '../config/env.js';

const OTP_EXPIRY_MS = 1 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 1 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function hashOtp(otp) {
  return crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`spendiq-email-otp:${otp}`)
    .digest('hex');
}

export async function createOtp(userId) {
  const otp = crypto.randomInt(0, 1000000).toString().padStart(6, '0');

  await EmailOtp.findOneAndUpdate(
    { user: userId },
    {
      otpHash: hashOtp(otp),
      expiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
      attempts: 0,
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );

  return otp;
}

export async function resendOtp(userId) {
  const record = await EmailOtp.findOne({ user: userId });

  if (record) {
    const elapsed = Date.now() - record.updatedAt.getTime();
    const remaining = OTP_RESEND_COOLDOWN_MS - elapsed;

    if (remaining > 0) {
      return {
        sent: false,
        retryAfterSeconds: Math.ceil(remaining / 1000),
      };
    }
  }

  const otp = crypto.randomInt(0, 1000000).toString().padStart(6, '0');

  await EmailOtp.findOneAndUpdate(
    { user: userId },
    {
      otpHash: hashOtp(otp),
      expiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
      attempts: 0,
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );

  return { sent: true, otp };
}

export async function verifyOtp(userId, submittedOtp) {
  const record = await EmailOtp.findOne({ user: userId }).select('+otpHash');

  if (!record) {
    return { valid: false, reason: 'INVALID_OR_EXPIRED' };
  }

  if (record.expiresAt.getTime() <= Date.now()) {
    await EmailOtp.deleteOne({ _id: record._id });
    return { valid: false, reason: 'INVALID_OR_EXPIRED' };
  }

  if (record.attempts >= MAX_ATTEMPTS) {
    await EmailOtp.deleteOne({ _id: record._id });
    return { valid: false, reason: 'TOO_MANY_ATTEMPTS' };
  }

  if (
    typeof submittedOtp !== 'string' ||
    !/^\d{6}$/.test(submittedOtp) ||
    !crypto.timingSafeEqual(
      Buffer.from(hashOtp(submittedOtp), 'hex'),
      Buffer.from(record.otpHash, 'hex'),
    )
  ) {
    record.attempts += 1;
    await record.save();

    if (record.attempts >= MAX_ATTEMPTS) {
      await EmailOtp.deleteOne({ _id: record._id });
      return { valid: false, reason: 'TOO_MANY_ATTEMPTS' };
    }

    return { valid: false, reason: 'INVALID_OR_EXPIRED' };
  }

  await EmailOtp.deleteOne({ _id: record._id });

  return { valid: true };
}
