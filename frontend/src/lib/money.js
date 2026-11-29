// Money in HQ: amounts arrive in paise; dates are India dates ("YYYY-MM-DD") and years are financial years (April
// to March), matching the API (backend/src/controllers/finance.controller.js).

const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const withPaise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 });
const minus = (text) => text.replace('-', '−');

/** ₹12,34,567, or ₹12,34,567.50 when there are paise. */
export const rupees = (paise = 0) => minus((paise % 100 ? withPaise : whole).format(paise / 100));
/** ₹12.3L, for axes and tight spaces. */
export const rupeesShort = (paise = 0) => minus(compact.format(paise / 100));

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Today in India, "YYYY-MM-DD". */
export const indiaToday = () => dayFormat.format(new Date());

/** The financial year a day falls in: its first year (April 2026 → 2026). */
const financialYearOf = (day) => {
  const [year, month] = day.split('-').map(Number);
  return month >= 4 ? year : year - 1;
};
const fyLabel = (start) => `FY ${start}–${String(start + 1).slice(-2)}`;

/** The ranges HQ → Money offers, each { value, label, from?, to? } ("all" has neither: from the first record). */
export function moneyRanges(today = indiaToday()) {
  const fy = financialYearOf(today);
  const [year, month] = today.split('-').map(Number);
  // Twelve whole months: this one and the eleven before it.
  const twelveMonths = new Date(Date.UTC(year, month - 12, 1)).toISOString().slice(0, 10);
  return [
    { value: 'fy', label: fyLabel(fy), from: `${fy}-04-01`, to: today },
    { value: 'last-fy', label: fyLabel(fy - 1), from: `${fy - 1}-04-01`, to: `${fy}-03-31` },
    { value: '12m', label: 'Last 12 months', from: twelveMonths, to: today },
    { value: 'all', label: 'All time' },
  ];
}
