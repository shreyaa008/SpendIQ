
import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';

import {
  setup,
  teardown,
  newUser,
  request,
  app,
  addExpense,
  meta,
} from './helpers.js';

import {
  User,
  Expense,
  Category,
  PaymentMode,
  EmailOtp,
} from '../src/models/index.js';

before(setup);
after(teardown);

async function promoteToAdmin(userId) {
  await User.updateOne(
    { _id: userId },
    { $set: { role: 'admin' } },
  );
}

async function createAdmin() {
  const admin = await newUser();
  await promoteToAdmin(admin.user.id);
  return admin;
}

test('admin routes reject unauthenticated and normal users', async () => {
  const normal = await newUser();

  const unauthenticated = await request(app).get('/api/admin/users');
  assert.equal(unauthenticated.status, 401);

  const forbidden = await normal.agent.get('/api/admin/users');
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.code, 'ADMIN_ACCESS_REQUIRED');
});

test('admin can list users, search users and view a single user safely', async () => {
  const admin = await createAdmin();
  const normal = await newUser();

  const list = await admin.agent.get('/api/admin/users');
  assert.equal(list.status, 200);
  assert.ok(list.body.data.users.length >= 2);
  assert.ok(list.body.data.pagination.total >= 2);

  const search = await admin.agent
    .get('/api/admin/users')
    .query({ search: normal.email });

  assert.equal(search.status, 200);
  assert.equal(search.body.data.users.length, 1);
  assert.equal(search.body.data.users[0].email, normal.email);

  const single = await admin.agent.get(`/api/admin/users/${normal.user.id}`);
  assert.equal(single.status, 200);
  assert.equal(single.body.data.user.email, normal.email);

  assert.equal(JSON.stringify(single.body).includes('passwordHash'), false);
  assert.equal(JSON.stringify(single.body).includes('tokenVersion'), false);

  const missing = await admin.agent.get('/api/admin/users/invalid-id');
  assert.equal(missing.status, 404);
});

test('admin can create users with hashed passwords and seeded workspace', async () => {
  const admin = await createAdmin();

  const payload = {
    name: 'Created User',
    email: 'created@example.com',
    password: 'Passw0rd!x',
    currency: 'inr',
    role: 'user',
  };

  const response = await admin.agent
    .post('/api/admin/users')
    .send(payload);

  assert.equal(response.status, 201);
  assert.equal(response.body.data.user.email, payload.email);
  assert.equal(response.body.data.user.role, 'user');

  const stored = await User.findById(response.body.data.user.id)
    .select('+passwordHash');

  assert.ok(stored);
  assert.notEqual(stored.passwordHash, payload.password);
  assert.match(stored.passwordHash, /^\$2[aby]\$/);

  const categories = await Category.countDocuments({ user: stored._id });
  const paymentModes = await PaymentMode.countDocuments({ user: stored._id });

  assert.ok(categories > 0);
  assert.ok(paymentModes > 0);

  const duplicate = await admin.agent
    .post('/api/admin/users')
    .send(payload);

  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'EMAIL_TAKEN');
});

test('admin create validation rejects invalid user details', async () => {
  const admin = await createAdmin();

  const response = await admin.agent
    .post('/api/admin/users')
    .send({
      name: 'A',
      email: 'invalid-email',
      password: 'short',
    });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
});

test('admin can update user details and password', async () => {
  const admin = await createAdmin();
  const normal = await newUser();

  const response = await admin.agent
    .patch(`/api/admin/users/${normal.user.id}`)
    .send({
      name: 'Updated User',
      email: 'updated@example.com',
      currency: 'USD',
      warningThreshold: 90,
      password: 'NewPass123',
    });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.name, 'Updated User');
  assert.equal(response.body.data.user.email, 'updated@example.com');
  assert.equal(response.body.data.user.currency, 'USD');

  const stored = await User.findById(normal.user.id).select('+passwordHash');

  assert.ok(stored);
  assert.ok(await bcrypt.compare('NewPass123', stored.passwordHash));
  assert.equal(stored.tokenVersion, 1);

  const oldSession = await normal.agent.get('/api/auth/me');
  assert.equal(oldSession.status, 401);

  const emptyUpdate = await admin.agent
    .patch(`/api/admin/users/${normal.user.id}`)
    .send({});

  assert.equal(emptyUpdate.status, 400);
});

test('role changes grant and revoke admin access and invalidate old sessions', async () => {
  const admin = await createAdmin();
  const normal = await newUser();

  const promote = await admin.agent
    .patch(`/api/admin/users/${normal.user.id}`)
    .send({ role: 'admin' });

  assert.equal(promote.status, 200);
  assert.equal(promote.body.data.user.role, 'admin');

  const oldSession = await normal.agent.get('/api/admin/users');
  assert.equal(oldSession.status, 401);

  const promoted = await newUser();
  await promoteToAdmin(promoted.user.id);

  // A fresh authenticated session after promotion.
  const login = request.agent(app);
  const { loginWithOtp } = await import('./helpers.js');
  await loginWithOtp(login, promoted.email, promoted.password);

  const access = await login.get('/api/admin/users');
  assert.equal(access.status, 200);

  // Demote the promoted admin using the original admin.
  const demote = await admin.agent
    .patch(`/api/admin/users/${promoted.user.id}`)
    .send({ role: 'user' });

  assert.equal(demote.status, 200);
  assert.equal(demote.body.data.user.role, 'user');

  const revoked = await login.get('/api/admin/users');
  assert.equal(revoked.status, 401);

  const normalLogin = request.agent(app);
  const { loginWithOtp: loginAgain } = await import('./helpers.js');
  await loginAgain(normalLogin, promoted.email, promoted.password);

  const forbidden = await normalLogin.get('/api/admin/users');
  assert.equal(forbidden.status, 403);
});

test('admin cannot downgrade itself or remove the last admin', async () => {
  const admin = await createAdmin();

  const selfDowngrade = await admin.agent
    .patch(`/api/admin/users/${admin.user.id}`)
    .send({ role: 'user' });

  assert.equal(selfDowngrade.status, 403);
  assert.equal(selfDowngrade.body.error.code, 'SELF_ROLE_CHANGE');

  const lastAdmin = await admin.agent
    .patch(`/api/admin/users/${admin.user.id}`)
    .send({ name: 'Still Admin' });

  assert.equal(lastAdmin.status, 200);

  const anotherAdmin = await newUser();
  await promoteToAdmin(anotherAdmin.user.id);

  const demote = await admin.agent
    .patch(`/api/admin/users/${anotherAdmin.user.id}`)
    .send({ role: 'user' });

  assert.equal(demote.status, 200);

  const lastAdminDemote = await admin.agent
    .patch(`/api/admin/users/${admin.user.id}`)
    .send({ role: 'user' });

  assert.equal(lastAdminDemote.status, 403);
});

test('admin can delete another user and all related data; self and last-admin deletion are blocked', async () => {
  const admin = await createAdmin();
  const normal = await newUser();

  const workspace = await meta(normal.agent);
  await addExpense(normal.agent, workspace, {
    date: '2026-10-05',
    description: 'Admin deletion test',
  });

  const normalId = normal.user.id;

  const deleted = await admin.agent.delete(`/api/admin/users/${normalId}`);

  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.data.deleted, true);

  assert.equal(await User.countDocuments({ _id: normalId }), 0);
  assert.equal(await Expense.countDocuments({ user: normalId }), 0);
  assert.equal(await Category.countDocuments({ user: normalId }), 0);
  assert.equal(await PaymentMode.countDocuments({ user: normalId }), 0);
  assert.equal(await EmailOtp.countDocuments({ user: normalId }), 0);

  const selfDelete = await admin.agent.delete(`/api/admin/users/${admin.user.id}`);
  assert.equal(selfDelete.status, 403);
  assert.equal(selfDelete.body.error.code, 'SELF_DELETE');

  const anotherAdmin = await newUser();
  await promoteToAdmin(anotherAdmin.user.id);

  await admin.agent.delete(`/api/admin/users/${anotherAdmin.user.id}`);

  const lastAdminDelete = await admin.agent.delete(`/api/admin/users/${admin.user.id}`);
  assert.equal(lastAdminDelete.status, 403);
});