/**
 * calculations.js — pure functions, no DOM, no storage.
 */

const Calculations = {

  todayStr() {
    return Calculations.dateToStr(new Date());
  },

  dateToStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  /** Rate in effect on a given date, per the rate history (sorted ascending by date). */
  rateForDate(dateStr, rateHistory) {
    let active = rateHistory[0] ? rateHistory[0].rate : 0;
    for (const entry of rateHistory) {
      if (entry.date <= dateStr) active = entry.rate;
      else break;
    }
    return active;
  },

  dailyTotal(entry) {
    if (!entry) return 0;
    return round1(Number(entry.morning || 0) + Number(entry.evening || 0));
  },

  dailyCost(entry, rate) {
    return Math.round(Calculations.dailyTotal(entry) * rate);
  },

  /** Every date string in [year, month] (month is 0-indexed) that has an entry, plus totals. */
  monthSummary(entries, rateHistory, year, month) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const rows = [];
    let totalL = 0, totalCost = 0;

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const entry = entries[dateStr];
      if (!entry) continue;
      const rate = Calculations.rateForDate(dateStr, rateHistory);
      const total = Calculations.dailyTotal(entry);
      const cost = Calculations.dailyCost(entry, rate);
      totalL = round1(totalL + total);
      totalCost += cost;
      rows.push({ dateStr, day, entry, rate, total, cost });
    }

    return { rows, totalL, totalCost };
  },

  /** Every day of [year, month], entry or not — the shape the sheet-style History grid needs. */
  monthGrid(entries, rateHistory, year, month) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const rows = [];

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const entry = entries[dateStr] || null;
      const rate = Calculations.rateForDate(dateStr, rateHistory);
      const total = entry ? Calculations.dailyTotal(entry) : 0;
      const cost = entry ? Calculations.dailyCost(entry, rate) : 0;
      rows.push({ dateStr, day, entry, rate, total, cost });
    }

    return rows;
  }
};

function round1(n) {
  return Math.round(n * 10) / 10;
}
