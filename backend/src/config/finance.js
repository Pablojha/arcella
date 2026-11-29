// Money in HQ: where income comes from and how it was paid. Amounts are stored in paise (whole numbers), so sums are
// exact; dates are read in India time, and years are India's financial years (April to March).

export const INCOME_SOURCES = [
  { key: 'partnerships', label: 'College and firm partnerships' },
  { key: 'sponsorships', label: 'Sponsorships' },
  { key: 'jobs', label: 'Job listings and hiring' },
  { key: 'advertising', label: 'Advertising' },
  { key: 'events', label: 'Events and workshops' },
  { key: 'subscriptions', label: 'Memberships and subscriptions' },
  { key: 'grants', label: 'Grants and awards' },
  { key: 'donations', label: 'Donations' },
  { key: 'other', label: 'Other' },
];
export const INCOME_SOURCE_KEYS = INCOME_SOURCES.map(({ key }) => key);

export const PAYMENT_METHODS = [
  { key: 'bank_transfer', label: 'Bank transfer' },
  { key: 'upi', label: 'UPI' },
  { key: 'card', label: 'Card' },
  { key: 'cheque', label: 'Cheque' },
  { key: 'cash', label: 'Cash' },
  { key: 'other', label: 'Other' },
];
export const PAYMENT_METHOD_KEYS = PAYMENT_METHODS.map(({ key }) => key);

export const TIME_ZONE = 'Asia/Kolkata';
/** The largest single amount accepted, in rupees (₹100 crore): anything larger is almost certainly a typo. */
export const MAX_RUPEES = 1_000_000_000;
