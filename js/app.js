/**
 * app.js — wires Auth + Storage + Calculations to the DOM.
 */

(function () {
  const monthNames = ['January','February','March','April','May','June',
    'July','August','September','October','November','December'];

  let historyDate = new Date(); // which month History is showing

  // ---------- Auth screen ----------

  document.querySelectorAll('[data-auth]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-auth]').forEach(b => b.classList.remove('is-active'));
      document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('is-active'));
      btn.classList.add('is-active');
      document.getElementById(btn.dataset.auth === 'login' ? 'loginForm' : 'signupForm').classList.add('is-active');
      document.getElementById('authHint').textContent = '';
    });
  });

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('loginName').value;
    const pin = document.getElementById('loginPin').value;
    const hint = document.getElementById('authHint');
    hint.textContent = 'Checking…';
    try {
      await Auth.login(name, pin);
      enterApp();
    } catch (err) {
      hint.textContent = err.message;
    }
  });

  document.getElementById('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('signupName').value;
    const pin = document.getElementById('signupPin').value;
    const hint = document.getElementById('authHint');
    hint.textContent = 'Creating profile…';
    try {
      await Auth.createProfile(name, pin);
      enterApp();
    } catch (err) {
      hint.textContent = err.message;
    }
  });

  document.getElementById('switchProfileBtn').addEventListener('click', () => {
    Auth.clearSession();
    document.getElementById('mainApp').hidden = true;
    document.getElementById('authScreen').hidden = false;
    document.getElementById('loginForm').reset();
    document.getElementById('signupForm').reset();
  });

  async function enterApp() {
    const session = Auth.getSession();
    document.getElementById('authScreen').hidden = true;
    document.getElementById('mainApp').hidden = false;
    document.getElementById('profileName').textContent = session.name;
    renderHeader();
    await renderToday();
  }

  // ---------- Tabs ----------

  document.querySelectorAll('.tabs .tab').forEach(btn => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('.tabs .tab').forEach(b => {
        b.classList.remove('is-active');
        b.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('is-active'));

      btn.classList.add('is-active');
      btn.setAttribute('aria-selected', 'true');
      document.getElementById(`panel-${btn.dataset.tab}`).classList.add('is-active');

      if (btn.dataset.tab === 'history') await renderHistory();
      if (btn.dataset.tab === 'settings') await renderSettings();
    });
  });

  // ---------- Header ----------

  function renderHeader() {
    const now = new Date();
    document.getElementById('monthLabel').textContent =
      `${monthNames[now.getMonth()]} ${now.getFullYear()}`;
  }

  // ---------- Today panel ----------

  async function renderToday() {
    const today = Calculations.todayStr();
    const entries = await Storage.getEntries();
    const settings = await Storage.getSettings();
    const existing = entries[today];

    if (existing) {
      document.getElementById('morning').value = existing.morning;
      document.getElementById('evening').value = existing.evening;
      const rate = Calculations.rateForDate(today, settings.rateHistory);
      document.getElementById('todayTotal').textContent = `${Calculations.dailyTotal(existing)} L`;
      document.getElementById('todayCost').textContent = `₹${Calculations.dailyCost(existing, rate)}`;
    } else {
      document.getElementById('morning').value = '';
      document.getElementById('evening').value = '';
      document.getElementById('todayTotal').textContent = '0.0 L';
      document.getElementById('todayCost').textContent = '₹0';
    }

    const now = new Date();
    const { totalL, totalCost } = Calculations.monthSummary(
      entries, settings.rateHistory, now.getFullYear(), now.getMonth()
    );
    document.getElementById('monthTotal').textContent = `${totalL} L`;
    document.getElementById('monthCost').textContent = `₹${totalCost}`;
  }

  document.getElementById('entryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const morning = document.getElementById('morning').value;
    const evening = document.getElementById('evening').value;
    const hint = document.getElementById('saveHint');
    try {
      await Storage.saveEntry(Calculations.todayStr(), { morning, evening });
      await renderToday();
      hint.textContent = 'Saved.';
    } catch (err) {
      hint.textContent = 'Could not save — check your connection and try again.';
    }
    setTimeout(() => { hint.textContent = ''; }, 2500);
  });

  // ---------- History panel: an editable sheet, one row per day ----------

  let currentGridRows = [];

  async function renderHistory() {
    const year = historyDate.getFullYear();
    const month = historyDate.getMonth();
    document.getElementById('historyMonthLabel').textContent = `${monthNames[month]} ${year}`;

    const entries = await Storage.getEntries();
    const settings = await Storage.getSettings();
    currentGridRows = Calculations.monthGrid(entries, settings.rateHistory, year, month);
    renderGridRows();
  }

  function renderGridRows() {
    const body = document.getElementById('historyBody');
    body.innerHTML = currentGridRows.map(r => `
      <tr data-date="${r.dateStr}">
        <td>${r.day}</td>
        <td><input class="cell-input am-input" type="number" step="0.1" min="0" inputmode="decimal"
              placeholder="–" value="${r.entry ? r.entry.morning : ''}"></td>
        <td><input class="cell-input pm-input" type="number" step="0.1" min="0" inputmode="decimal"
              placeholder="–" value="${r.entry ? r.entry.evening : ''}"></td>
        <td class="mono row-total">${r.entry ? r.total : '—'}</td>
        <td class="mono row-cost">${r.entry ? `₹${r.cost}` : '—'}</td>
      </tr>
    `).join('');
    updateHistoryFooter();
  }

  function updateHistoryFooter() {
    const logged = currentGridRows.filter(r => r.entry);
    const totalL = Math.round(logged.reduce((s, r) => s + r.total, 0) * 10) / 10;
    const totalCost = logged.reduce((s, r) => s + r.cost, 0);
    document.getElementById('histTotal').textContent = logged.length ? `${totalL} L` : '—';
    document.getElementById('histCost').textContent = logged.length ? `₹${totalCost}` : '—';
    document.getElementById('historyEmpty').textContent = logged.length ? '' : 'No entries logged this month yet.';
  }

  document.getElementById('historyBody').addEventListener('change', async (e) => {
    const input = e.target;
    if (!input.classList.contains('cell-input')) return;

    const tr = input.closest('tr');
    const dateStr = tr.dataset.date;
    const rowIdx = currentGridRows.findIndex(r => r.dateStr === dateStr);
    const row = currentGridRows[rowIdx];

    const amVal = tr.querySelector('.am-input').value;
    const pmVal = tr.querySelector('.pm-input').value;
    const saveHint = document.getElementById('historySaveHint');

    try {
      if (amVal === '' && pmVal === '' && row.entry) {
        await Storage.deleteEntry(dateStr);
        currentGridRows[rowIdx] = { ...row, entry: null, total: 0, cost: 0 };
        tr.querySelector('.row-total').textContent = '—';
        tr.querySelector('.row-cost').textContent = '—';
      } else if (amVal !== '' || pmVal !== '') {
        const morning = amVal === '' ? 0 : amVal;
        const evening = pmVal === '' ? 0 : pmVal;
        await Storage.saveEntry(dateStr, { morning, evening });
        const entry = { morning: Number(morning), evening: Number(evening) };
        const total = Calculations.dailyTotal(entry);
        const cost = Calculations.dailyCost(entry, row.rate);
        currentGridRows[rowIdx] = { ...row, entry, total, cost };
        tr.querySelector('.row-total').textContent = total;
        tr.querySelector('.row-cost').textContent = `₹${cost}`;
      } else {
        return; // both blank, nothing to delete
      }
      updateHistoryFooter();
      saveHint.textContent = 'Saved.';
      setTimeout(() => { saveHint.textContent = ''; }, 1500);

      if (dateStr === Calculations.todayStr()) await renderToday();
    } catch (err) {
      saveHint.textContent = 'Could not save that row — check your connection and try again.';
    }
  });

  document.getElementById('prevMonth').addEventListener('click', async () => {
    historyDate.setMonth(historyDate.getMonth() - 1);
    await renderHistory();
  });
  document.getElementById('nextMonth').addEventListener('click', async () => {
    historyDate.setMonth(historyDate.getMonth() + 1);
    await renderHistory();
  });

  // ---------- Settings panel ----------

  async function renderSettings() {
    const session = Auth.getSession();
    document.getElementById('profileName').textContent = session ? session.name : '—';

    const settings = await Storage.getSettings();
    const today = Calculations.todayStr();
    const currentRate = Calculations.rateForDate(today, settings.rateHistory);
    document.getElementById('rateInput').value = currentRate;

    const list = document.getElementById('rateHistoryList');
    const sorted = [...settings.rateHistory].sort((a, b) => b.date.localeCompare(a.date));
    list.innerHTML = sorted.map(r => `
      <li><span>${formatDate(r.date)}</span><span class="rh-rate">₹${r.rate}/L</span></li>
    `).join('');
  }

  document.getElementById('rateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const newRate = document.getElementById('rateInput').value;
    const hint = document.getElementById('rateHint');
    try {
      await Storage.setRate(newRate);
      await renderSettings();
      hint.textContent = `Rate saved — ₹${newRate}/L from today onward.`;
    } catch (err) {
      hint.textContent = 'Could not save the rate — check your connection and try again.';
    }
    setTimeout(() => { hint.textContent = ''; }, 3000);
  });

  // ---------- Import from Excel ----------

  document.getElementById('importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    const hint = document.getElementById('importHint');
    if (!file) return;

    const monthVal = document.getElementById('importMonth').value; // "YYYY-MM"
    if (!monthVal) {
      hint.textContent = 'Pick which month this sheet is for first.';
      e.target.value = '';
      return;
    }
    const [yearStr, monthStr] = monthVal.split('-');

    hint.textContent = 'Reading file…';
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheetName = workbook.SheetNames.find(n => /milk/i.test(n)) || workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: null });

      if (!rows.length) throw new Error('No rows found in that sheet.');

      const keys = Object.keys(rows[0]);
      const dateKey = keys.find(k => /date|day/i.test(k));
      const morningKey = keys.find(k => /morning/i.test(k));
      const eveningKey = keys.find(k => /evening/i.test(k));

      if (!dateKey || !morningKey || !eveningKey) {
        throw new Error('Could not find Date, Morning and Evening columns in that file.');
      }

      const toImport = [];
      for (const row of rows) {
        const dayNum = parseInt(row[dateKey], 10);
        if (!dayNum || dayNum < 1 || dayNum > 31) continue; // skips blanks and a trailing totals row
        const morning = parseFloat(row[morningKey]);
        const evening = parseFloat(row[eveningKey]);
        if (Number.isNaN(morning) && Number.isNaN(evening)) continue;
        toImport.push({
          entry_date: `${yearStr}-${monthStr}-${String(dayNum).padStart(2, '0')}`,
          morning: Number.isNaN(morning) ? 0 : morning,
          evening: Number.isNaN(evening) ? 0 : evening
        });
      }

      if (!toImport.length) {
        throw new Error('No usable rows found — check the column headers match Date, Morning, Evening.');
      }

      const count = await Storage.bulkUpsertEntries(toImport);
      hint.textContent = `Imported ${count} day${count === 1 ? '' : 's'} into ${monthVal}. The rate wasn't imported — check it's still right in the section above.`;
      await renderToday();
      if (historyDate.getFullYear() === Number(yearStr) && historyDate.getMonth() === Number(monthStr) - 1) {
        await renderHistory();
      }
    } catch (err) {
      hint.textContent = err.message || 'Could not read that file.';
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('exportBtn').addEventListener('click', async () => {
    const json = await Storage.exportAll();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const session = Auth.getSession();
    a.download = `milk-card-${session.name}-${Calculations.todayStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  function formatDate(dateStr) {
    const [y, m, d] = dateStr.split('-');
    return `${d} ${monthNames[Number(m) - 1].slice(0, 3)} ${y}`;
  }

  // ---------- Service worker ----------

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch(() => {});
    });
  }

  // ---------- Init ----------

  if (Auth.getSession()) {
    enterApp();
  }
})();
