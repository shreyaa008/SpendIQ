import fs from 'node:fs';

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
  meta,
  addExpense,
  day,
} from '../helpers.js';

import {
  Expense,
  Receipt,
  User,
} from '../../src/models/index.js';

jest.setTimeout(60000);

const receiptImage = fs.readFileSync(
  new URL('../fixtures/receipt.png', import.meta.url)
);

function showOutput(testCase, title, expected, actual) {
  console.log(`\n${testCase}: ${title}`);
  console.log('Expected:', JSON.stringify(expected));
  console.log('Actual  :', JSON.stringify(actual));
  console.log('Status  : PASS');
}

beforeAll(setup);
afterAll(teardown);

describe('SpendIQ Member 2 - Jest Tests', () => {

  // M2-TC01: Valid receipt image upload.
  // Verifies HTTP 201, receipt persistence and no automatic expense creation.
  test('M2-TC01: Valid receipt image upload', async () => {
    const user = await newUser();

    const response = await user.agent
      .post('/api/receipts')
      .attach('receipt', receiptImage, 'receipt.png');

    const receipt = response.body?.data;

    const savedReceipt = receipt?.id
      ? await Receipt.findById(receipt.id).lean()
      : null;

    const expenseCount = await Expense.countDocuments({
      user: user.user.id,
    });

    const expected = {
      status: 201,
      receiptSaved: true,
      validProcessingStatus: true,
      expenseCount: 0,
    };

    const actual = {
      status: response.status,
      receiptSaved: Boolean(savedReceipt),
      validProcessingStatus: ['extracted', 'failed'].includes(
        receipt?.status
      ),
      expenseCount,
    };

    expect(response.status).toBe(201);
    expect(savedReceipt).toBeTruthy();
    expect(['extracted', 'failed']).toContain(receipt.status);
    expect(expenseCount).toBe(0);

    showOutput(
      'M2-TC01',
      'Valid receipt image upload',
      expected,
      actual
    );
  });


  // M2-TC12: Ask total expenses in AI Assistant.
  // Verifies that the rule-based assistant returns the correct total.
  test('M2-TC12: Ask total expenses in AI Assistant', async () => {
    const user = await newUser();
    const m = await meta(user.agent);

    await addExpense(user.agent, m, {
      amount: 1200,
      category: 'Food',
      date: day(0, 5),
      description: 'Food expense one',
    });

    await addExpense(user.agent, m, {
      amount: 800,
      category: 'Shopping',
      date: day(0, 8),
      description: 'Shopping expense two',
    });

    const response = await user.agent
      .post('/api/chat')
      .send({
        message: 'How much did I spend in total this month?',
      });

    const result = response.body?.data;
    const assistantMeta = result?.meta;

    const expected = {
      status: 200,
      totalExpenses: 2000,
      intent: 'spend',
      usedAI: false,
    };

    const actual = {
      status: response.status,
      totalExpenses: (result?.content || '').includes('2,000') ? 2000 : null,
      intent: assistantMeta?.intent,
      usedAI: assistantMeta?.usedAI,
    };

    expect(response.status).toBe(200);
    expect(assistantMeta?.intent).toBe('spend');
    expect(assistantMeta?.usedAI).toBe(false);
    expect(result?.content).toContain('2,000');

    showOutput(
      'M2-TC12',
      'Ask total expenses in AI Assistant',
      expected,
      actual
    );
  });


  // M2-TC15: Ask an unrelated/general question.
  // Verifies that the assistant responds with its finance-related fallback.
  test('M2-TC15: Unrelated question fallback response', async () => {
    const user = await newUser();

    const response = await user.agent
      .post('/api/chat')
      .send({
        message: 'What is the capital of France?',
      });

    const result = response.body?.data;
    const assistantMeta = result?.meta;
    const content = result?.content || '';

    const expected = {
      status: 200,
      intent: null,
      usedAI: false,
      fallbackProvided: true,
    };

    const actual = {
      status: response.status,
      intent: assistantMeta?.intent,
      usedAI: assistantMeta?.usedAI,
      fallbackProvided: content.includes(
        'questions about your own spending'
      ),
    };

    expect(response.status).toBe(200);
    expect(assistantMeta?.intent).toBeNull();
    expect(assistantMeta?.usedAI).toBe(false);
    expect(content).toContain('questions about your own spending');

    showOutput(
      'M2-TC15',
      'Unrelated question fallback response',
      expected,
      actual
    );
  });


  // M2-TC20: Update profile name.
  // Verifies that the new name is returned and persisted in MongoDB.
  test('M2-TC20: Update profile name', async () => {
    const user = await newUser();

    const response = await user.agent
      .put('/api/auth/me')
      .send({
        name: 'Updated SpendIQ User',
      });

    const savedUser = await User.findById(user.user.id).lean();

    const expected = {
      status: 200,
      name: 'Updated SpendIQ User',
      savedInDatabase: true,
    };

    const actual = {
      status: response.status,
      name: response.body?.data?.user?.name,
      savedInDatabase: savedUser?.name === 'Updated SpendIQ User',
    };

    expect(response.status).toBe(200);
    expect(response.body?.data?.user?.name).toBe(
      'Updated SpendIQ User'
    );
    expect(savedUser?.name).toBe('Updated SpendIQ User');

    showOutput(
      'M2-TC20',
      'Update profile name',
      expected,
      actual
    );
  });


  // M2-TC22: Change theme to Light.
  // Verifies that the selected theme is saved in the user profile.
  test('M2-TC22: Change theme to Light', async () => {
    const user = await newUser();

    const response = await user.agent
      .put('/api/auth/me')
      .send({
        theme: 'light',
      });

    const savedUser = await User.findById(user.user.id).lean();

    const expected = {
      status: 200,
      theme: 'light',
      savedInDatabase: true,
    };

    const actual = {
      status: response.status,
      theme: response.body?.data?.user?.theme,
      savedInDatabase: savedUser?.theme === 'light',
    };

    expect(response.status).toBe(200);
    expect(response.body?.data?.user?.theme).toBe('light');
    expect(savedUser?.theme).toBe('light');

    showOutput(
      'M2-TC22',
      'Change theme to Light',
      expected,
      actual
    );
  });


  // M2-TC30: Convert USD to INR.
  // Mocks the external exchange-rate API to keep the test deterministic.
  test('M2-TC30: Convert USD to INR', async () => {
    const user = await newUser();

    const originalFetch = globalThis.fetch;

    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: 'success',
        base_code: 'USD',
        rates: {
          INR: 83,
          USD: 1,
        },
      }),
    });

    try {
      const response = await user.agent
        .get('/api/currency/rates?base=USD');

      const ratesData = response.body?.data;
      const rate = ratesData?.rates?.INR;

      const amountInUSD = 100;
      const convertedAmount = amountInUSD * rate;

      const expected = {
        status: 200,
        base: 'USD',
        usdToInrRate: 83,
        convertedAmount: 8300,
      };

      const actual = {
        status: response.status,
        base: ratesData?.base,
        usdToInrRate: rate,
        convertedAmount,
      };

      expect(response.status).toBe(200);
      expect(ratesData?.base).toBe('USD');
      expect(rate).toBe(83);
      expect(convertedAmount).toBe(8300);

      showOutput(
        'M2-TC30',
        'Convert USD to INR',
        expected,
        actual
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

});