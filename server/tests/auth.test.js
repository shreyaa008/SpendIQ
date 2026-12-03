import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {
  setup,
  teardown,
  newUser,
  request,
  app,
  meta,
  addExpense,
  loginWithOtp,
} from './helpers.js';
import { env } from '../src/config/env.js';
import { User, EmailOtp } from '../src/models/index.js';
import {
  getLastTestEmail,
  clearLastTestEmail,
} from '../src/services/email.js';

before(setup);
after(teardown);

test('register creates a personal workspace with default categories and payment modes; password is hashed', async () => {
  const { agent, user } = await newUser();
  assert.ok(user.id);
  const m = await meta(agent);
  assert.deepEqual(m.cats.map((c) => c.name).sort(), ['Bills', 'Entertainment', 'Food', 'Health', 'Other', 'Shopping', 'Travel']);
  assert.ok(m.pays.some((p) => p.name === 'UPI') && m.pays.some((p) => p.name === 'Debit Card'));
  const raw = await User.findById(user.id).select('+passwordHash').lean();
  assert.match(raw.passwordHash, /^\$2[aby]\$/);
  assert.notEqual(raw.passwordHash, 'Passw0rd!x');
});

test('registration validation and duplicate email', async () => {
  const bad = await request(app).post('/api/auth/register').send({ name: 'A', email: 'nope', password: 'short' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.email && bad.body.error.details.password && bad.body.error.details.name);
  const { email } = await newUser();
  const dup = await request(app).post('/api/auth/register').send({ name: 'Someone', email: email.toUpperCase(), password: 'Passw0rd!x' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'EMAIL_TAKEN');
});

test('login requires OTP; only OTP verification sets httpOnly cookie', async () => {
  const { email, password } = await newUser();

  const a = await request(app).post('/api/auth/login').send({ email, password: 'wrongPass1' });
  const b = await request(app).post('/api/auth/login').send({ email: 'ghost@example.com', password: 'wrongPass1' });

  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.body.error.message, b.body.error.message);

  const agent = request.agent(app);
  const login = await agent.post('/api/auth/login').send({ email, password });

  assert.equal(login.status, 200);
  assert.equal(login.body.data.otpRequired, true);
  assert.equal(login.headers['set-cookie'], undefined);
  assert.equal(login.body.data.token, undefined);

  // OTP verification must create the authenticated session.
  const auth = await loginWithOtp(agent, email, password);
  assert.ok(auth.token);

  const me = await agent.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(JSON.stringify(me.body).includes('passwordHash'), false);
});

test('OTP resend enforces cooldown and rejects incorrect password', async () => {
  const { email, password } = await newUser();

  const agent = request.agent(app);

  clearLastTestEmail();

  const login = await agent.post('/api/auth/login').send({
    email,
    password,
  });

  assert.equal(login.status, 200);

  // Resend before 60 seconds must be rejected.
  const cooldown = await agent.post('/api/auth/resend-otp').send({
    email,
    password,
  });

  assert.equal(cooldown.status, 429);
  assert.equal(cooldown.body.error.code, 'OTP_RESEND_COOLDOWN');

  // Incorrect password must never resend an OTP.
  const wrongPassword = await agent.post('/api/auth/resend-otp').send({
    email,
    password: 'WrongPass123',
  });

  assert.equal(wrongPassword.status, 401);
});

test('OTP resend invalidates the old OTP and accepts the new OTP', async () => {
  const { email, password, user } = await newUser();

  const agent = request.agent(app);

  // Generate the first OTP.
  clearLastTestEmail();

  const login = await agent.post('/api/auth/login').send({
    email,
    password,
  });

  assert.equal(login.status, 200);

  const oldEmail = getLastTestEmail();

  const oldOtp = `${oldEmail?.text ?? ''} ${oldEmail?.html ?? ''}`
    .match(/\b\d{6}\b/)?.[0];

  assert.ok(oldOtp, 'Old OTP should be present in the test email');

  // Simulate expiry of the 60-second cooldown.
  await EmailOtp.updateOne(
    { user: user.id },
    { $set: { updatedAt: new Date(Date.now() - 61_000) } },
    { timestamps: false },
  );

  // Request a new OTP.
  clearLastTestEmail();

  const resend = await agent.post('/api/auth/resend-otp').send({
    email,
    password,
  });

  assert.equal(resend.status, 200);

  const newEmail = getLastTestEmail();

  const newOtp = `${newEmail?.text ?? ''} ${newEmail?.html ?? ''}`
    .match(/\b\d{6}\b/)?.[0];

  assert.ok(newOtp, 'New OTP should be present in the test email');
  assert.notEqual(newOtp, oldOtp);

  // Old OTP must be rejected.
  const oldVerification = await agent.post('/api/auth/verify-otp').send({
    email,
    otp: oldOtp,
  });

  assert.equal(oldVerification.status, 401);

  // New OTP must be accepted.
  const newVerification = await agent.post('/api/auth/verify-otp').send({
    email,
    otp: newOtp,
  });

  assert.equal(newVerification.status, 200);
  assert.equal(newVerification.body.data.verified, true);
});

test('protected routes reject missing, malformed, tampered and expired tokens', async () => {
  const { user } = await newUser();
  assert.equal((await request(app).get('/api/expenses')).status, 401);
  assert.equal((await request(app).get('/api/expenses').set('Authorization', 'Bearer garbage')).status, 401);
  const forged = jwt.sign({ sub: user.id, tv: 0 }, 'a-different-secret-that-is-long-enough-123456');
  assert.equal((await request(app).get('/api/expenses').set('Authorization', `Bearer ${forged}`)).status, 401);
  const none = jwt.sign({ sub: user.id, tv: 0 }, '', { algorithm: 'none' });
  assert.equal((await request(app).get('/api/expenses').set('Authorization', `Bearer ${none}`)).status, 401);
  const expired = jwt.sign({ sub: user.id, tv: 0 }, env.jwtSecret, { expiresIn: -10 });
  assert.equal((await request(app).get('/api/expenses').set('Authorization', `Bearer ${expired}`)).status, 401);
});

test('logout clears the cookie; logout-all and password change revoke older tokens', async () => {
  const u = await newUser();
  const out = await u.agent.post('/api/auth/logout');
  assert.equal(out.status, 200);
  assert.equal((await request(app).get('/api/auth/me')).status, 401);

  const v = await newUser();
  assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${v.token}`)).status, 200);
  await v.agent.post('/api/auth/logout-all');
  assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${v.token}`)).status, 401, 'old token must be revoked');

  const w = await newUser();
  const bad = await w.agent.post('/api/auth/me/password').send({ currentPassword: 'wrong', newPassword: 'Another1pass' });
  assert.equal(bad.status, 400);

  const good = await w.agent.post('/api/auth/me/password').send({ currentPassword: w.password, newPassword: 'Another1pass' });
  assert.equal(good.status, 200);

  assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${w.token}`)).status, 401);

  // New password must also require OTP.
  const freshAgent = request.agent(app);
  const auth = await loginWithOtp(freshAgent, w.email, 'Another1pass');
  assert.ok(auth.token);
  assert.equal((await freshAgent.get('/api/auth/me')).status, 200);
});

test('user-level isolation: another user cannot read, edit, delete or reference my records', async () => {
  const a = await newUser();
  const b = await newUser();
  const ma = await meta(a.agent);
  const mb = await meta(b.agent);
  const exp = await addExpense(a.agent, ma, { amount: 250, date: '2026-10-05', description: 'private' });

  assert.equal((await b.agent.get(`/api/expenses/${exp.id}`)).status, 404);
  assert.equal((await b.agent.put(`/api/expenses/${exp.id}`).send({ amount: 1, category: mb.cat('Food'), paymentMode: mb.pay('UPI'), date: '2026-10-05' })).status, 404);
  assert.equal((await b.agent.delete(`/api/expenses/${exp.id}`)).status, 404);
  assert.equal((await b.agent.get('/api/expenses')).body.data.length, 0);

  // using A's category id when creating B's expense must be refused
  const cross = await b.agent.post('/api/expenses').send({ amount: 5, category: ma.cat('Food'), paymentMode: mb.pay('UPI'), date: '2026-10-05' });
  assert.equal(cross.status, 400);
  const crossPay = await b.agent.post('/api/expenses').send({ amount: 5, category: mb.cat('Food'), paymentMode: ma.pay('UPI'), date: '2026-10-05' });
  assert.equal(crossPay.status, 400);
  // A's category cannot be edited/deleted by B
  assert.equal((await b.agent.delete(`/api/categories/${ma.cat('Food')}`)).status, 404);
  assert.equal((await b.agent.put(`/api/categories/${ma.cat('Food')}`).send({ name: 'Hacked' })).status, 404);
  // A still has everything
  assert.equal((await a.agent.get(`/api/expenses/${exp.id}`)).status, 200);
});

test('NoSQL-injection style input is rejected by validation, not executed', async () => {
  const { agent } = await newUser();
  const r1 = await request(app).post('/api/auth/login').send({ email: { $ne: null }, password: { $ne: null } });
  assert.equal(r1.status, 400);
  const r2 = await agent.get('/api/expenses').query({ category: '{"$ne":null}' });
  assert.equal(r2.status, 400);
  const r3 = await agent.get('/api/expenses/%7B%22%24ne%22%3Anull%7D');
  assert.equal(r3.status, 400);
});

test('malformed JSON and unknown routes return the standard error shape, with no stack traces', async () => {
  const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email": ');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.success, false);
  assert.ok(!JSON.stringify(bad.body).includes('node_modules'));
  const nf = await request(app).get('/api/nope');
  assert.equal(nf.status, 401); // unknown paths still require auth first
});

test('delete account removes the user and all their data', async () => {
  const u = await newUser();
  const m = await meta(u.agent);
  await addExpense(u.agent, m, { date: '2026-10-05' });
  const wrong = await u.agent.delete('/api/auth/me').send({ password: 'nope' });
  assert.equal(wrong.status, 400);
  const del = await u.agent.delete('/api/auth/me').send({ password: u.password });
  assert.equal(del.status, 200);
  assert.equal(await User.countDocuments({ email: u.email }), 0);
  const { Expense, EmailOtp } = await import('../src/models/index.js');
  assert.equal(await Expense.countDocuments({ user: u.user.id }), 0);
  assert.equal(await EmailOtp.countDocuments({ user: u.user.id }), 0);
});
