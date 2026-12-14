import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';
import { setup, teardown, newUser, meta, day } from '../helpers.js';
import { Category, Expense, Income, RecurringRule } from '../../src/models/index.js';

jest.setTimeout(60000);
beforeAll(setup);
afterAll(teardown);

const log = (id, expected, actual) => {
  console.log(`${id} | Expected: ${JSON.stringify(expected)} | Actual: ${JSON.stringify(actual)} | PASS`);
};

describe('SpendIQ Member 1 (Muskan) - Jest Tests', () => {
  test('M1-TC01: Create custom category', async () => {
    const user = await newUser();
    const res = await user.agent.post('/api/categories').send({ name: 'Freelance', icon: 'briefcase', color: '#1f7a4d' });
    const saved = await Category.exists({ user: user.user.id, nameKey: 'freelance' });

    expect(res.status).toBe(201);
    expect(res.body?.data?.name).toBe('Freelance');
    expect(Boolean(saved)).toBe(true);
    log('M1-TC01', { status: 201, name: 'Freelance' }, { status: res.status, name: res.body?.data?.name });
  });

  test('M1-TC02: Reject duplicate category name', async () => {
    const user = await newUser();
    const res = await user.agent.post('/api/categories').send({ name: 'food' });

    expect(res.status).toBe(409);
    expect(res.body?.error?.code).toBe('CONFLICT');
    log('M1-TC02', { status: 409, code: 'CONFLICT' }, { status: res.status, code: res.body?.error?.code });
  });

  test('M1-TC03: Add expense transaction', async () => {
    const user = await newUser();
    const m = await meta(user.agent);
    const res = await user.agent.post('/api/expenses').send({
      amount: 450,
      description: 'Team lunch',
      merchant: 'Green Cafe',
      category: m.cat('Food'),
      paymentMode: m.pay('UPI'),
      date: day(0, 10),
    });
    const saved = await Expense.exists({ _id: res.body?.data?.id });

    expect(res.status).toBe(201);
    expect(res.body?.data?.amount).toBe(450);
    expect(Boolean(saved)).toBe(true);
    log('M1-TC03', { status: 201, amount: 450 }, { status: res.status, amount: res.body?.data?.amount });
  });

  test('M1-TC04: Save and fetch monthly income', async () => {
    const user = await newUser();
    const putRes = await user.agent.put('/api/income').send({ period: '2026-12', amount: 75000 });
    const getRes = await user.agent.get('/api/income?period=2026-12');
    const saved = await Income.findOne({ user: user.user.id, period: '2026-12' }).lean();

    expect(putRes.status).toBe(200);
    expect(getRes.status).toBe(200);
    expect(getRes.body?.data?.amount).toBe(75000);
    expect(saved?.amount).toBe(75000);
    log('M1-TC04', { status: 200, amount: 75000 }, { status: getRes.status, amount: getRes.body?.data?.amount });
  });

  test('M1-TC05: Create monthly recurring rule', async () => {
    const user = await newUser();
    const m = await meta(user.agent);
    const res = await user.agent.post('/api/recurring').send({
      description: 'Internet Bill',
      amount: 999,
      category: m.cat('Bills'),
      paymentMode: m.pay('UPI'),
      frequency: 'monthly',
      startDate: day(0, 15),
    });
    const saved = await RecurringRule.exists({ _id: res.body?.data?.id });

    expect(res.status).toBe(201);
    expect(res.body?.data?.frequency).toBe('monthly');
    expect(res.body?.data?.amount).toBe(999);
    expect(Boolean(saved)).toBe(true);
    log('M1-TC05', { status: 201, frequency: 'monthly', amount: 999 }, { status: res.status, frequency: res.body?.data?.frequency, amount: res.body?.data?.amount });
  });
});
