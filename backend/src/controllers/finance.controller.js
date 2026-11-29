import { INCOME_SOURCES, PAYMENT_METHODS, TIME_ZONE } from '../config/finance.js';
import Case from '../models/Case.js';
import Income from '../models/Income.js';
import { audit } from '../services/audit.js';
import { ApiError, found } from '../utils/errors.js';
import { paginate } from '../utils/query.js';

/**
 * HQ → Money: what Arcella received and paid, for finance staff (`finance:manage`). Income is recorded in HQ (see
 * models/Income.js); expenses are the expense cases marked paid (config/cases.js), counted on the day they were paid.
 * Amounts go out in paise, as stored, so the website does no rounding of its own.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_MONTHS = 24;
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const monthLabel = new Intl.DateTimeFormat('en-IN', { timeZone: TIME_ZONE, month: 'short', year: 'numeric' });
const LABELS = Object.fromEntries(INCOME_SOURCES.map(({ key, label }) => [key, label]));
const METHOD_LABELS = Object.fromEntries(PAYMENT_METHODS.map(({ key, label }) => [key, label]));

/** "2026-11-29" in India time, for a moment. */
export const indiaDay = (date) => dayFormat.format(date);
/** Midnight India time at the start of a "YYYY-MM-DD" day. */
const startOf = (day) => new Date(`${day}T00:00:00+05:30`);
const monthOf = (field) => ({ $dateToString: { format: '%Y-%m', date: field, timezone: TIME_ZONE } });

/** Every month from the first day's month to the last day's, as "YYYY-MM". */
function monthsBetween(from, to) {
  const months = [];
  let [year, month] = from.split('-').map(Number);
  const [lastYear, lastMonth] = to.split('-').map(Number);
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
  }
  return months;
}

/** India's financial year a month belongs to (April to March): "2026-05" → 2026, i.e. FY 2026–27. */
const financialYear = (month) => {
  const [year, number] = month.split('-').map(Number);
  return number >= 4 ? year : year - 1;
};
const yearLabel = (start) => `FY ${start}–${String(start + 1).slice(-2)}`;

const live = { voided: null };
const paidExpenses = { type: 'expense', status: 'paid' };
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

/** The range asked for; without `from`, all time: from the first money recorded either way. */
async function rangeOf({ from, to }) {
  const today = indiaDay(new Date());
  if (!from) {
    const [firstIncome, firstExpense] = await Promise.all([
      Income.findOne(live).sort({ receivedOn: 1 }).select('receivedOn').lean(),
      Case.findOne({ ...paidExpenses, closedAt: { $ne: null } }).sort({ closedAt: 1 }).select('closedAt').lean(),
    ]);
    const first = [firstIncome?.receivedOn, firstExpense?.closedAt].filter(Boolean).sort((a, b) => a - b)[0];
    from = first ? indiaDay(first) : today;
  }
  to ??= today;
  if (from > to) throw new ApiError(400, 'The start date must be on or before the end date');
  return { from, to, start: startOf(from), end: new Date(startOf(to).getTime() + DAY_MS) };
}

/** Income and expenses per month, or per financial year when the range is longer than two years. */
function periodsOf(months, incomeByMonth, expensesByMonth) {
  const byYear = months.length > MAX_MONTHS;
  const periods = [];
  for (const month of months) {
    const key = byYear ? `FY${financialYear(month)}` : month;
    if (periods.at(-1)?.key !== key) {
      const label = byYear ? yearLabel(financialYear(month)) : monthLabel.format(startOf(`${month}-01`));
      periods.push({ key, label, income: 0, expenses: 0 });
    }
    periods.at(-1).income += incomeByMonth.get(month) ?? 0;
    periods.at(-1).expenses += expensesByMonth.get(month) ?? 0;
  }
  return { periods, granularity: byYear ? 'year' : 'month' };
}

/** Totals, money in and out per period, and where the income came from and who paid it. */
export async function summary(req, res) {
  const { from, to, start, end } = await rangeOf(req.query);
  const income = { ...live, receivedOn: { $gte: start, $lt: end } };
  const count = { amount: { $sum: '$amount' }, entries: { $sum: 1 } };

  const [incomeRows, sourceRows, payerRows, expenseRows, allTime] = await Promise.all([
    Income.aggregate([{ $match: income }, { $group: { _id: monthOf('$receivedOn'), ...count } }]),
    Income.aggregate([{ $match: income }, { $group: { _id: '$source', ...count } }]),
    Income.aggregate([
      { $match: income },
      { $sort: { receivedOn: 1 } },
      // One row per payer however the name was capitalised, shown as last written.
      { $group: { _id: { $toLower: '$payer' }, name: { $last: '$payer' }, ...count } },
      { $sort: { amount: -1, name: 1 } },
      { $limit: 8 },
    ]),
    Case.aggregate([
      { $match: { ...paidExpenses, closedAt: { $gte: start, $lt: end } } },
      // Expense amounts are typed in rupees; an unreadable one counts as nothing rather than failing the page.
      { $group: { _id: monthOf('$closedAt'), rupees: { $sum: { $convert: { input: '$fields.amount', to: 'double', onError: 0, onNull: 0 } } }, entries: { $sum: 1 } } },
    ]),
    Income.aggregate([{ $match: live }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
  ]);

  const expenses = expenseRows.map((row) => ({ ...row, amount: Math.round(row.rupees * 100) }));
  const total = sum(sourceRows, 'amount');
  const share = (row) => (total ? row.amount / total : 0);
  const { periods, granularity } = periodsOf(
    monthsBetween(from, to),
    new Map(incomeRows.map((row) => [row._id, row.amount])),
    new Map(expenses.map((row) => [row._id, row.amount])),
  );

  res.json({
    currency: 'INR',
    from,
    to,
    granularity,
    totals: { income: total, expenses: sum(expenses, 'amount'), net: total - sum(expenses, 'amount'), entries: sum(sourceRows, 'entries'), expenseEntries: sum(expenses, 'entries') },
    periods,
    sources: sourceRows
      .map((row) => ({ key: row._id, label: LABELS[row._id] ?? row._id, amount: row.amount, entries: row.entries, share: share(row) }))
      .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label)),
    payers: payerRows.map((row) => ({ name: row.name, amount: row.amount, entries: row.entries, share: share(row) })),
    allTime: { income: allTime[0]?.amount ?? 0 },
  });
}

const person = (user) => (user ? { _id: user._id, name: user.name } : null);

const shape = (entry) => ({
  _id: entry._id,
  amount: entry.amount,
  source: entry.source,
  sourceLabel: LABELS[entry.source] ?? entry.source,
  payer: entry.payer,
  receivedOn: indiaDay(entry.receivedOn),
  method: entry.method,
  methodLabel: METHOD_LABELS[entry.method] ?? entry.method,
  reference: entry.reference,
  note: entry.note,
  recordedBy: person(entry.recordedBy),
  createdAt: entry.createdAt,
  voided: entry.voided ? { at: entry.voided.at, reason: entry.voided.reason, by: person(entry.voided.by) } : null,
});

/** Income entries, newest first, voided ones included (marked) so the record stays complete. */
export async function list(req, res) {
  const filter = req.query.source ? { source: req.query.source } : {};
  const query = Income.find(filter).sort({ receivedOn: -1, _id: -1 }).populate('recordedBy', 'name').populate('voided.by', 'name');
  res.json(await paginate(query, req.query, shape));
}

/** Records money received. */
export async function create(req, res) {
  const { amount, receivedOn, reference, note, ...rest } = req.body;
  if (receivedOn > indiaDay(new Date())) throw new ApiError(400, "The date received can't be in the future");
  const entry = await Income.create({
    ...rest,
    amount: Math.round(amount * 100),
    receivedOn: startOf(receivedOn),
    reference: reference || undefined,
    note: note || undefined,
    recordedBy: req.user._id,
  });
  await audit(req, 'income.record', { type: 'income', id: entry._id }, { amount: entry.amount, source: entry.source, payer: entry.payer, receivedOn });
  await entry.populate('recordedBy', 'name');
  res.status(201).json(shape(entry));
}

/** Voids an entry recorded by mistake; it stays in the list, marked, and leaves every total. */
export async function voidIncome(req, res) {
  const entry = found(await Income.findById(req.params.id), 'Income entry');
  if (entry.voided) throw new ApiError(409, 'This entry was already voided');
  entry.voided = { at: new Date(), by: req.user._id, reason: req.body.reason };
  await entry.save();
  await audit(req, 'income.void', { type: 'income', id: entry._id }, { amount: entry.amount, payer: entry.payer, reason: req.body.reason });
  await entry.populate([{ path: 'recordedBy', select: 'name' }, { path: 'voided.by', select: 'name' }]);
  res.json(shape(entry));
}

/** The choices the form offers. */
export const options = (req, res) => res.json({ sources: INCOME_SOURCES, methods: PAYMENT_METHODS });
