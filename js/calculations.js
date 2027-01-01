/**
 * calculations.js — pure functions, no DOM, no storage.
 */

const Calculations = {

  weekdayNames: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],

  todayStr() {
    return Calculations.dateToStr(new Date());
  },

  dateToStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  parseDate(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
  },

  addDays(dateStr, delta) {
    const d = Calculations.parseDate(dateStr);
    d.setDate(d.getDate() + delta);
    return Calculations.dateToStr(d);
  },

  yearMonthKey(year, month) {
    return `${year}-${String(month + 1).padStart(2, '0')}`;
  },

  /** Format litres: whole numbers as "1", fractional as 3 decimals ("1.500", "1.800"). */
  formatLitres(val) {
    const n = round3(Number(val) || 0);
    return Number.isInteger(n) ? `${n}` : n.toFixed(3);
  },

  /** Format rupee amount using Indian numbering (e.g., 1234 -> "₹1,234"). */
  formatMoney(amount) {
    const n = Math.round(Number(amount) || 0);
    return `₹${n.toLocaleString('en-IN')}`;
  },

  /** Rate in effect on a given date, per the rate history (sorted ascending by date). */
  rateForDate(dateStr, rateHistory) {
    if (!rateHistory || !rateHistory.length) return 0;
    const sorted = [...rateHistory].sort((a, b) => a.date.localeCompare(b.date));
    let active = sorted[0].rate;
    for (const entry of sorted) {
      if (entry.date <= dateStr) active = entry.rate;
      else break;
    }
    return Number(active) || 0;
  },

  dailyTotal(entry) {
    if (!entry) return 0;
    return round3(Number(entry.morning || 0) + Number(entry.evening || 0));
  },

  dailyCost(entry, rate) {
    return Math.round(Calculations.dailyTotal(entry) * (Number(rate) || 0));
  },

  /** Every date string in [year, month] (month is 0-indexed) that has an entry, plus totals. */
  monthSummary(entries, rateHistory, year, month) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const rows = [];
    let totalL = 0;
    let morningL = 0;
    let eveningL = 0;
    let totalCost = 0;
    let zeroDays = 0;
    const rateSet = new Set();

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const entry = entries[dateStr];
      if (!entry) continue;
      const rate = Calculations.rateForDate(dateStr, rateHistory);
      const total = Calculations.dailyTotal(entry);
      const cost = Calculations.dailyCost(entry, rate);
      const m = round3(Number(entry.morning || 0));
      const e = round3(Number(entry.evening || 0));

      totalL = round3(totalL + total);
      morningL = round3(morningL + m);
      eveningL = round3(eveningL + e);
      totalCost += cost;
      if (total === 0) zeroDays++;
      rateSet.add(rate);

      rows.push({ dateStr, day, entry, rate, total, cost });
    }

    const loggedDays = rows.length;
    const activeDays = loggedDays - zeroDays;
    const avgPerDay = activeDays > 0 ? round3(totalL / activeDays) : 0;

    return {
      rows,
      totalL,
      morningL,
      eveningL,
      totalCost,
      loggedDays,
      zeroDays,
      activeDays,
      daysInMonth,
      avgPerDay,
      ratesUsed: Array.from(rateSet)
    };
  },

  /** Month stats including a projection for the current month. */
  monthProjection(summary, rateHistory, year, month, refTodayStr) {
    const today = Calculations.parseDate(refTodayStr || Calculations.todayStr());
    const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month;
    const isPastMonth = (year < today.getFullYear()) ||
      (year === today.getFullYear() && month < today.getMonth());

    if (isPastMonth || !isCurrentMonth) {
      return {
        isCurrentMonth,
        projectedL: summary.totalL,
        projectedCost: summary.totalCost,
        daysElapsed: isPastMonth ? summary.daysInMonth : 0,
        daysRemaining: 0
      };
    }

    const daysElapsed = today.getDate();
    const daysRemaining = Math.max(0, summary.daysInMonth - daysElapsed);
    const currentRate = Calculations.rateForDate(refTodayStr || Calculations.todayStr(), rateHistory);
    const pace = summary.avgPerDay > 0 ? summary.avgPerDay : 0;

    const projectedL = round3(summary.totalL + pace * daysRemaining);
    const projectedCost = Math.round(summary.totalCost + pace * daysRemaining * currentRate);

    return {
      isCurrentMonth,
      projectedL,
      projectedCost,
      daysElapsed,
      daysRemaining
    };
  },

  /** Every day of [year, month], entry or not — the shape the sheet-style History grid needs. */
  monthGrid(entries, rateHistory, year, month) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const rows = [];
    const sortedRates = [...(rateHistory || [])].sort((a, b) => a.date.localeCompare(b.date));
    const rateChangeDates = new Set(sortedRates.map(r => r.date));

    for (let day = 1; day <= daysInMonth; day++) {
      const dateObj = new Date(year, month, day);
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const weekday = Calculations.weekdayNames[dateObj.getDay()];
      const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
      const entry = entries[dateStr] || null;
      const rate = Calculations.rateForDate(dateStr, rateHistory);
      const total = entry ? Calculations.dailyTotal(entry) : 0;
      const cost = entry ? Calculations.dailyCost(entry, rate) : 0;
      const rateChangedHere = rateChangeDates.has(dateStr);

      rows.push({
        dateStr,
        day,
        weekday,
        isWeekend,
        entry,
        rate,
        total,
        cost,
        rateChangedHere
      });
    }

    return rows;
  },

  /** Summary for the last N months ending at [year, month] (inclusive). */
  recentMonthsTrend(entries, rateHistory, year, month, count = 6) {
    const out = [];
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(year, month - i, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const summary = Calculations.monthSummary(entries, rateHistory, y, m);
      out.push({
        year: y,
        month: m,
        key: Calculations.yearMonthKey(y, m),
        totalL: summary.totalL,
        totalCost: summary.totalCost,
        loggedDays: summary.loggedDays
      });
    }
    return out;
  },

  /** Count how many past days in the current month (1 .. today-1) have no entry. */
  unloggedPastDays(entries, year, month, refTodayStr) {
    const today = Calculations.parseDate(refTodayStr || Calculations.todayStr());
    if (today.getFullYear() !== year || today.getMonth() !== month) return 0;
    let missing = 0;
    for (let day = 1; day < today.getDate(); day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (!entries[dateStr]) missing++;
    }
    return missing;
  },

  /** Build a clean text summary for sharing on WhatsApp / clipboard. */
  buildBillShareText({ profileName, milkmanName, monthLabel, summary, payment }) {
    const lines = [
      `🥛 *Milk Card — ${monthLabel}*`,
      milkmanName ? `Vendor: ${milkmanName}` : null,
      profileName ? `Household: ${profileName}` : null,
      `────────────────────`,
      `Morning: ${Calculations.formatLitres(summary.morningL)} L`,
      `Evening: ${Calculations.formatLitres(summary.eveningL)} L`,
      `Total: *${Calculations.formatLitres(summary.totalL)} L* (${summary.activeDays} delivery day${summary.activeDays === 1 ? '' : 's'}${summary.zeroDays ? `, ${summary.zeroDays} skipped` : ''})`,
      `Rate: ${summary.ratesUsed.length ? summary.ratesUsed.map(r => `₹${r}/L`).join(', ') : '—'}`,
      `────────────────────`,
      `*Total Bill: ${Calculations.formatMoney(summary.totalCost)}*`,
      `Status: ${payment && payment.paid ? `✅ Paid${payment.paidOn ? ` on ${payment.paidOn}` : ''}` : '⏳ Unpaid'}`
    ].filter(Boolean);

    return lines.join('\n');
  }
};

function round3(n) {
  return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
}
