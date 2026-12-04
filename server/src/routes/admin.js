
import { Router } from 'express';
import mongoose from 'mongoose';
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

import { requireAdmin } from '../middleware/auth.js';
import { seedWorkspace } from '../services/workspace.js';
import { removeUserFiles } from '../services/storage.js';
import { AppError } from '../utils/errors.js';
import { ok, escapeRegex } from './helpers.js';

const adminRouter = Router();

adminRouter.use(requireAdmin);

// -------------------- VALIDATION --------------------

const passwordSchema = z.string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters')
  .refine(
    (value) => /[A-Za-z]/.test(value) && /\d/.test(value),
    'Include at least one letter and one number',
  );

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(60),
  email: z.email().max(254)
    .transform((value) => value.trim().toLowerCase()),
  password: passwordSchema,
  role: z.enum(['user', 'admin']).default('user'),
  currency: z.string().length(3).transform((value) => value.toUpperCase()).optional(),
  warningThreshold: z.number().min(1).max(100).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  browserNotifications: z.boolean().optional(),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  email: z.email().max(254)
    .transform((value) => value.trim().toLowerCase()).optional(),
  password: passwordSchema.optional(),
  role: z.enum(['user', 'admin']).optional(),
  currency: z.string().length(3).transform((value) => value.toUpperCase()).optional(),
  warningThreshold: z.number().min(1).max(100).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  browserNotifications: z.boolean().optional(),
}).refine(
  (data) => Object.values(data).some((value) => value !== undefined),
  'Provide at least one field to update.',
);

function invalidUserId(id) {
  return !mongoose.isValidObjectId(id);
}

function notFound() {
  return new AppError(404, 'User not found.', {
    code: 'USER_NOT_FOUND',
  });
}

function duplicateEmail() {
  return new AppError(409, 'An account with this email already exists.', {
    code: 'EMAIL_TAKEN',
  });
}

// -------------------- GET ALL USERS --------------------

// GET /api/admin/users?page=1&limit=20&search=tannish
adminRouter.get('/users', async (req, res) => {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(req.query.limit, 10) || 20),
  );

  const search = typeof req.query.search === 'string'
    ? req.query.search.trim()
    : '';

  const filter = search
    ? {
        $or: [
          { name: { $regex: escapeRegex(search), $options: 'i' } },
          { email: { $regex: escapeRegex(search), $options: 'i' } },
        ],
      }
    : {};

  const [users, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    User.countDocuments(filter),
  ]);

  ok(res, {
    users: users.map((user) => user.toSafe()),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

// -------------------- GET SINGLE USER --------------------

// GET /api/admin/users/:id
adminRouter.get('/users/:id', async (req, res) => {
  if (invalidUserId(req.params.id)) throw notFound();

  const user = await User.findById(req.params.id);

  if (!user) throw notFound();

  ok(res, { user: user.toSafe() });
});

// -------------------- CREATE USER --------------------

// POST /api/admin/users
adminRouter.post('/users', async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);

  if (!parsed.success) {
    throw new AppError(400, 'Invalid user details.', {
      code: 'VALIDATION_ERROR',
      details: parsed.error.flatten(),
    });
  }

  const data = parsed.data;

  if (await User.exists({ email: data.email })) {
    throw duplicateEmail();
  }

  let user;

  try {
    user = await User.create({
      name: data.name,
      email: data.email,
      passwordHash: await bcrypt.hash(data.password, 12),
      role: data.role,
      ...(data.currency ? { currency: data.currency } : {}),
      ...(data.warningThreshold !== undefined
        ? { warningThreshold: data.warningThreshold }
        : {}),
      ...(data.theme ? { theme: data.theme } : {}),
      ...(data.browserNotifications !== undefined
        ? { browserNotifications: data.browserNotifications }
        : {}),
    });
  } catch (error) {
    if (error.code === 11000) throw duplicateEmail();
    throw error;
  }

  await seedWorkspace(user._id);

  ok(res, {
    user: user.toSafe(),
    message: 'User created successfully.',
  }, 201);
});

// -------------------- UPDATE USER --------------------

// PATCH /api/admin/users/:id
adminRouter.patch('/users/:id', async (req, res) => {
  if (invalidUserId(req.params.id)) throw notFound();

  const parsed = updateUserSchema.safeParse(req.body);

  if (!parsed.success) {
    throw new AppError(400, 'Invalid user details.', {
      code: 'VALIDATION_ERROR',
      details: parsed.error.flatten(),
    });
  }

  const data = parsed.data;
  const user = await User.findById(req.params.id);

  if (!user) throw notFound();

  // Prevent an admin from removing their own admin access.
  if (
    data.role === 'user' &&
    user._id.equals(req.userId)
  ) {
    throw new AppError(403, 'You cannot downgrade your own admin role.', {
      code: 'SELF_ROLE_CHANGE',
    });
  }

  // Protect the last remaining admin.
  if (
    data.role === 'user' &&
    user.role === 'admin'
  ) {
    const adminCount = await User.countDocuments({ role: 'admin' });

    if (adminCount <= 1) {
      throw new AppError(409, 'The last admin cannot be downgraded.', {
        code: 'LAST_ADMIN',
      });
    }
  }

  if (
    data.email &&
    data.email !== user.email &&
    await User.exists({
      email: data.email,
      _id: { $ne: user._id },
    })
  ) {
    throw duplicateEmail();
  }

  const roleChanged = data.role !== undefined && data.role !== user.role;
  const passwordChanged = Boolean(data.password);

  if (data.name !== undefined) user.name = data.name;
  if (data.email !== undefined) user.email = data.email;
  if (data.role !== undefined) user.role = data.role;
  if (data.currency !== undefined) user.currency = data.currency;
  if (data.warningThreshold !== undefined) {
    user.warningThreshold = data.warningThreshold;
  }
  if (data.theme !== undefined) user.theme = data.theme;
  if (data.browserNotifications !== undefined) {
    user.browserNotifications = data.browserNotifications;
  }

  if (passwordChanged) {
    user.passwordHash = await bcrypt.hash(data.password, 12);
  }

  // Invalidate existing sessions after role or password changes.
  if (roleChanged || passwordChanged) {
    user.tokenVersion += 1;
  }

  try {
    await user.save();
  } catch (error) {
    if (error.code === 11000) throw duplicateEmail();
    throw error;
  }

  ok(res, {
    user: user.toSafe(),
    message: 'User updated successfully.',
  });
});

// -------------------- DELETE USER --------------------

// DELETE /api/admin/users/:id
adminRouter.delete('/users/:id', async (req, res) => {
  if (invalidUserId(req.params.id)) throw notFound();

  const user = await User.findById(req.params.id);

  if (!user) throw notFound();

  // Prevent deleting the currently logged-in admin.
  if (user._id.equals(req.userId)) {
    throw new AppError(403, 'You cannot delete your own account from Admin Panel.', {
      code: 'SELF_DELETE',
    });
  }

  // Protect the last remaining admin.
  if (user.role === 'admin') {
    const adminCount = await User.countDocuments({ role: 'admin' });

    if (adminCount <= 1) {
      throw new AppError(409, 'The last admin cannot be deleted.', {
        code: 'LAST_ADMIN',
      });
    }
  }

  const filter = { user: user._id };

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
  ].map((model) => model.deleteMany(filter)));

  await removeUserFiles(user._id);

  await User.deleteOne({ _id: user._id });

  ok(res, {
    deleted: true,
    message: 'User and related data deleted successfully.',
  });
});

export default adminRouter;