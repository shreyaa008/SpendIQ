
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

import {
  setup,
  teardown,
  newUser,
  request,
  app,
  loginWithOtp,
} from '../helpers.js';

import {
  User,
  EmailOtp,
  Category,
  PaymentMode,
  Budget,
  SavingsGoal,
} from '../../src/models/index.js';

import {
  getLastTestEmail,
  clearLastTestEmail,
} from '../../src/services/email.js';

jest.setTimeout(60000);

function showOutput(testCase, title, expected, actual) {
  console.log(`\n${testCase}: ${title}`);
  console.log('Expected:', JSON.stringify(expected));
  console.log('Actual  :', JSON.stringify(actual));
  console.log('Status  : PASS');
}

beforeAll(setup);
afterAll(teardown);

describe('SpendIQ Member 3 - Jest Tests', () => {

  // M3-TC08: Correct credentials + correct OTP
  test('M3-TC08: Successful login with correct OTP', async () => {
    const user = await newUser();

    // Use a fresh agent to test a new login session.
    const loginAgent = request.agent(app);

    const auth = await loginWithOtp(
      loginAgent,
      user.email,
      user.password
    );

    const dashboard = await loginAgent.get('/api/auth/me');

    const expected = {
      loginSuccessful: true,
      otpVerified: true,
      dashboardStatus: 200,
      authenticated: true,
    };

    const actual = {
      loginSuccessful: Boolean(auth.token),
      otpVerified: Boolean(auth.user),
      dashboardStatus: dashboard.status,
      authenticated: Boolean(dashboard.body?.data?.user),
    };

    expect(auth.token).toBeTruthy();
    expect(auth.user).toBeTruthy();
    expect(dashboard.status).toBe(200);
    expect(dashboard.body?.data?.user).toBeTruthy();

    showOutput(
      'M3-TC08',
      'Successful login with correct OTP',
      expected,
      actual
    );
  });


  // M3-TC12: Register using an existing email
  test('M3-TC12: Duplicate email registration', async () => {
    const user = await newUser();

    const response = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Duplicate User',
        email: user.email,
        password: user.password,
      });

    const expected = {
      status: 409,
      errorCode: 'EMAIL_TAKEN',
      duplicateRejected: true,
    };

    const actual = {
      status: response.status,
      errorCode: response.body?.error?.code,
      duplicateRejected:
        response.status === 409 &&
        response.body?.error?.code === 'EMAIL_TAKEN',
    };

    expect(response.status).toBe(409);
    expect(response.body?.error?.code).toBe('EMAIL_TAKEN');

    showOutput(
      'M3-TC12',
      'Duplicate email registration',
      expected,
      actual
    );
  });


  // M3-TC19: Expired OTP
  test('M3-TC19: Expired OTP verification', async () => {
    const user = await newUser();

    const loginAgent = request.agent(app);

    // Generate a fresh OTP.
    clearLastTestEmail();

    const loginResponse = await loginAgent
      .post('/api/auth/login')
      .send({
        email: user.email,
        password: user.password,
      });

    expect(loginResponse.status).toBe(200);

    const emailData = getLastTestEmail();

    const otp = `${emailData?.text ?? ''} ${emailData?.html ?? ''}`
      .match(/\b\d{6}\b/)?.[0];

    expect(otp).toBeTruthy();

    // Set OTP expiry to a time in the past.
    await EmailOtp.findOneAndUpdate(
      { user: user.user.id },
      {
        $set: {
          expiresAt: new Date(Date.now() - 60000),
        },
      }
    );

    const response = await loginAgent
      .post('/api/auth/verify-otp')
      .send({
        email: user.email,
        otp,
      });

    const expected = {
      status: 401,
      errorMessage: 'Invalid or expired verification code.',
      otpRejected: true,
    };

    const actual = {
      status: response.status,
      errorMessage: response.body?.error?.message,
      otpRejected: response.status === 401,
    };

    expect(response.status).toBe(401);
    expect(response.body?.error?.message).toBe(
      'Invalid or expired verification code.'
    );

    showOutput(
      'M3-TC19',
      'Expired OTP verification',
      expected,
      actual
    );
  });


  // M3-TC24: Admin creates a new user
  test('M3-TC24: Admin creates a user', async () => {
    const admin = await newUser();

    // Promote test user to admin.
    await User.updateOne(
      { _id: admin.user.id },
      { $set: { role: 'admin' } }
    );

    const payload = {
      name: 'Created User',
      email: `admin-created-${Date.now()}@example.com`,
      password: 'Passw0rd!x',
      currency: 'inr',
      role: 'user',
    };

    const response = await admin.agent
      .post('/api/admin/users')
      .send(payload);

    const userId = response.body?.data?.user?.id;

    const storedUser = userId
      ? await User.findById(userId).select('+passwordHash')
      : null;

    const categoryCount = storedUser
      ? await Category.countDocuments({ user: storedUser._id })
      : 0;

    const paymentModeCount = storedUser
      ? await PaymentMode.countDocuments({ user: storedUser._id })
      : 0;

    const expected = {
      status: 201,
      userCreated: true,
      role: 'user',
      passwordHashed: true,
      categoriesSeeded: true,
      paymentModesSeeded: true,
    };

    const actual = {
      status: response.status,
      userCreated: Boolean(storedUser),
      role: response.body?.data?.user?.role,
      passwordHashed: Boolean(
        storedUser?.passwordHash &&
        storedUser.passwordHash !== payload.password &&
        /^\$2[aby]\$/.test(storedUser.passwordHash)
      ),
      categoriesSeeded: categoryCount > 0,
      paymentModesSeeded: paymentModeCount > 0,
    };

    expect(response.status).toBe(201);
    expect(storedUser).toBeTruthy();
    expect(storedUser.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(response.body?.data?.user?.role).toBe('user');
    expect(categoryCount).toBeGreaterThan(0);
    expect(paymentModeCount).toBeGreaterThan(0);

    showOutput(
      'M3-TC24',
      'Admin creates a user',
      expected,
      actual
    );
  });


  // M3-TC31: Create a Bills budget
  test('M3-TC31: Create Bills budget', async () => {
    const user = await newUser();

    const billsCategory = user.user
      ? await Category.findOne({
          user: user.user.id,
          name: 'Bills',
        })
      : null;

    expect(billsCategory).toBeTruthy();

    const payload = {
      category: billsCategory._id.toString(),
      period: '2026-12',
      limit: 10000,
      threshold: 80,
    };

    const response = await user.agent
      .post('/api/budgets')
      .send(payload);

    const savedBudget = await Budget.findOne({
      user: user.user.id,
      category: billsCategory._id,
      period: '2026-12',
    });

    const expected = {
      status: 201,
      category: 'Bills',
      limit: 10000,
      budgetSaved: true,
    };

    const actual = {
      status: response.status,
      category: billsCategory.name,
      limit: savedBudget?.limit,
      budgetSaved: Boolean(savedBudget),
    };

    expect(response.status).toBe(201);
    expect(savedBudget).toBeTruthy();
    expect(savedBudget.limit).toBe(10000);

    showOutput(
      'M3-TC31',
      'Create Bills budget',
      expected,
      actual
    );
  });


  // M3-TC41: Create a savings goal
  test('M3-TC41: Create savings goal', async () => {
    const user = await newUser();

    const payload = {
      title: 'Emergency Fund',
      targetAmount: 50000,
      targetDate: '2027-12-31',
      note: 'Savings for emergencies',
    };

    const response = await user.agent
      .post('/api/goals')
      .send(payload);

    const savedGoal = await SavingsGoal.findOne({
      user: user.user.id,
      title: payload.title,
    });

    const expected = {
      status: 201,
      title: 'Emergency Fund',
      targetAmount: 50000,
      goalSaved: true,
    };

    const actual = {
      status: response.status,
      title: savedGoal?.title,
      targetAmount: savedGoal?.targetAmount,
      goalSaved: Boolean(savedGoal),
    };

    expect(response.status).toBe(201);
    expect(savedGoal).toBeTruthy();
    expect(savedGoal.targetAmount).toBe(50000);

    showOutput(
      'M3-TC41',
      'Create savings goal',
      expected,
      actual
    );
  });

});