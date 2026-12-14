// Topic 40: validation, bcrypt, JWT, protected routes.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

import {
  User,
  Expense,
  Budget,
  Income,
  SavingsGoal,
  Contribution,
  RecurringRule,
  Category,
  PaymentMode,
  Receipt,
  DismissedAlert,
  ChatMessage,
  ImportLog,
  EmailOtp,
} from '../models/index.js';

import { validate } from '../middleware/validate.js';
import {
  requireAuth,
  signToken,
  cookieOptions,
  COOKIE_NAME,
} from '../middleware/auth.js';

import { authLimiter } from '../middleware/rateLimit.js';
import { seedWorkspace } from '../services/workspace.js';
import { createOtp, resendOtp, verifyOtp } from '../services/otp.js';
import {
  sendWelcomeEmail,
  sendOtpEmail,
} from '../services/email.js';

import { ok } from './helpers.js';
import { AppError, unauthorized } from '../utils/errors.js';
import { removeUserFiles } from '../services/storage.js';
import { bus } from '../utils/events.js';

const router = Router();

// -------------------- VALIDATION --------------------

const password = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters')
  .refine(
    (p) => /[A-Za-z]/.test(p) && /\d/.test(p),
    'Include at least one letter and one number',
  );

const registerSchema = z.object({
  name: z.string().min(2, 'Enter your name').max(60),
  email: z.email('Enter a valid email')
    .max(254)
    .transform((v) => v.trim().toLowerCase()),
  password,
  currency: z.string().length(3).toUpperCase().optional(),
});

const loginSchema = z.object({
  email: z.email('Enter a valid email')
    .max(254)
    .transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1, 'Enter your password').max(128),
});

const verifyOtpSchema = z.object({
  email: z.email('Enter a valid email')
    .max(254)
    .transform((v) => v.trim().toLowerCase()),
  otp: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit OTP'),
});

// Fixed hash prevents timing-based account enumeration.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-0', 10);


// -------------------- REGISTER --------------------

router.post(
  '/register',
  authLimiter,
  validate({ body: registerSchema }),
  async (req, res) => {
    const { name, email, password: pw, currency } = req.valid.body;

    if (await User.exists({ email })) {
      throw new AppError(
        409,
        'An account with this email already exists.',
        {
          code: 'EMAIL_TAKEN',
          details: { email: 'Already registered' },
        },
      );
    }

    const user = await User.create({
      name,
      email,
      passwordHash: await bcrypt.hash(pw, 12),
      ...(currency ? { currency } : {}),
    });

    await seedWorkspace(user._id);

    // Welcome email failure should not undo account creation.
    try {
      await sendWelcomeEmail(email, name);
    } catch (error) {
      console.error(
        'Welcome email could not be sent:',{
         message: error.message,
         code: error.code,
         responseCode: error.responseCode,
         response: error.response,
    });
    }

    // No JWT or cookie during registration.
    ok(res, {
      user: user.toSafe(),
      message: 'Account created successfully. Please sign in.',
    }, 201);
  },
);


// -------------------- LOGIN: PASSWORD + OTP --------------------

router.post(
  '/login',
  authLimiter,
  validate({ body: loginSchema }),
  async (req, res) => {
    const { email, password: pw } = req.valid.body;

    const user = await User.findOne({ email })
      .select('+passwordHash');

    const good = await bcrypt.compare(
      pw,
      user?.passwordHash ?? DUMMY_HASH,
    );

    if (!user || !good) {
      throw unauthorized('Incorrect email or password.');
    }

    // Generate a new OTP and invalidate any previous one.
    const otp = await createOtp(user._id);

    try {
      await sendOtpEmail(user.email, user.name, otp);
    } catch (error) {
      await EmailOtp.deleteOne({ user: user._id });

      console.error(
        'OTP email could not be sent:',
        error.message,
      );

      throw new AppError(
        503,
        'Unable to send verification code. Please try again.',
        { code: 'OTP_EMAIL_FAILED' },
      );
    }

    // Password is verified, but user is NOT authenticated yet.
    // No JWT and no login cookie at this stage.
    ok(res, {
      otpRequired: true,
      message: 'A verification code has been sent to your email.',
    });
  },
);


// -------------------- VERIFY OTP --------------------

router.post(
  '/verify-otp',
  authLimiter,
  validate({ body: verifyOtpSchema }),
  async (req, res) => {
    const { email, otp } = req.valid.body;

    const user = await User.findOne({ email });

    if (!user) {
      throw unauthorized('Invalid or expired verification code.');
    }

    const result = await verifyOtp(user._id, otp);

    if (!result.valid) {
      if (result.reason === 'TOO_MANY_ATTEMPTS') {
        throw unauthorized(
          'Too many incorrect attempts. Please sign in again.',
        );
      }

      throw unauthorized('Invalid or expired verification code.');
    }

    // Authentication happens ONLY after OTP verification.
    const token = signToken(user);

    res.cookie(COOKIE_NAME, token, cookieOptions());

    ok(res, {
      user: user.toSafe(),
      token,
      verified: true,
    });
  },
);

// -------------------- RESEND OTP --------------------

router.post(
  '/resend-otp',
  authLimiter,
  validate({ body: loginSchema }),
  async (req, res) => {
    const { email, password: pw } = req.valid.body;

    const user = await User.findOne({ email })
      .select('+passwordHash');

    const good = await bcrypt.compare(
      pw,
      user?.passwordHash ?? DUMMY_HASH,
    );

    if (!user || !good) {
      throw unauthorized('Incorrect email or password.');
    }

    const result = await resendOtp(user._id);

    if (!result.sent) {
      throw new AppError(
        429,
        'Please wait before requesting another code.',
        {
          code: 'OTP_RESEND_COOLDOWN',
          retryAfterSeconds: result.retryAfterSeconds,
        },
      );
    }

    try {
      await sendOtpEmail(user.email, user.name, result.otp);
    } catch (error) {
      await EmailOtp.deleteOne({ user: user._id });

      console.error('Resend OTP email could not be sent:', error.message);

      throw new AppError(
        503,
        'Unable to resend verification code. Please try again.',
        { code: 'OTP_EMAIL_FAILED' },
      );
    }

    ok(res, {
      message: 'A new verification code has been sent to your email.',
    });
  },
);

// -------------------- LOGOUT --------------------

router.post('/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, {
    ...cookieOptions(),
    maxAge: undefined,
  });

  ok(res, { loggedOut: true });
});


// -------------------- PROTECTED ROUTES --------------------

router.use(requireAuth);


// Logout from all sessions.
router.post('/logout-all', async (req, res) => {
  await User.updateOne(
    { _id: req.userId },
    { $inc: { tokenVersion: 1 } },
  );

  res.clearCookie(COOKIE_NAME, {
    ...cookieOptions(),
    maxAge: undefined,
  });

  ok(res, { loggedOut: true });
});


// Current user.
router.get('/me', (req, res) => {
  ok(res, { user: req.user.toSafe() });
});


// -------------------- UPDATE PROFILE --------------------

const profileSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  currency: z.string().length(3).toUpperCase()
    .regex(/^[A-Z]{3}$/).optional(),
  warningThreshold: z.coerce.number().min(1).max(100).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  browserNotifications: z.boolean().optional(),
});

router.put(
  '/me',
  validate({ body: profileSchema }),
  async (req, res) => {
    Object.assign(req.user, req.valid.body);

    await req.user.save();

    bus.emit('data:changed', {
      userId: String(req.userId),
    });

    ok(res, { user: req.user.toSafe() });
  },
);


// -------------------- CHANGE PASSWORD --------------------

router.post(
  '/me/password',
  authLimiter,
  validate({
    body: z.object({
      currentPassword: z.string().min(1).max(128),
      newPassword: password,
    }),
  }),
  async (req, res) => {
    const user = await User.findById(req.userId)
      .select('+passwordHash');

    if (
      !(await bcrypt.compare(
        req.valid.body.currentPassword,
        user.passwordHash,
      ))
    ) {
      throw new AppError(
        400,
        'Your current password is not correct.',
        {
          code: 'BAD_PASSWORD',
          details: { currentPassword: 'Incorrect password' },
        },
      );
    }

    user.passwordHash = await bcrypt.hash(
      req.valid.body.newPassword,
      12,
    );

    user.tokenVersion += 1;

    await user.save();

    const token = signToken(user);

    res.cookie(COOKIE_NAME, token, cookieOptions());

    ok(res, {
      changed: true,
      token,
    });
  },
);


// -------------------- DELETE ACCOUNT --------------------

router.delete(
  '/me',
  authLimiter,
  validate({
    body: z.object({
      password: z.string().min(1).max(128),
    }),
  }),
  async (req, res) => {
    const user = await User.findById(req.userId)
      .select('+passwordHash');

    if (
      !(await bcrypt.compare(
        req.valid.body.password,
        user.passwordHash,
      ))
    ) {
      throw new AppError(
        400,
        'Password is not correct.',
        {
          code: 'BAD_PASSWORD',
          details: { password: 'Incorrect password' },
        },
      );
    }

    const f = { user: req.userId };

    await Promise.all([
      Expense,
      Budget,
      Income,
      SavingsGoal,
      Contribution,
      RecurringRule,
      Category,
      PaymentMode,
      Receipt,
      DismissedAlert,
      ChatMessage,
      ImportLog,
      EmailOtp,
    ].map((model) => model.deleteMany(f)));

    await removeUserFiles(req.userId);

    await User.deleteOne({ _id: req.userId });

    res.clearCookie(COOKIE_NAME, {
      ...cookieOptions(),
      maxAge: undefined,
    });

    ok(res, { deleted: true });
  },
);

export default router;
