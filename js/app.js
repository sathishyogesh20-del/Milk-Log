/**
 * app.js — wires Auth + Storage + Calculations to the DOM.
 */

(function () {
  const monthNames = ['January','February','March','April','May','June',
    'July','August','September','October','November','December'];

  let activeDateStr = Calculations.todayStr(); // date shown on Today tab
  let historyDate = new Date(); // month shown on History tab
  let cachedEntries = {};
  let cachedSettings = { rateHistory: [] };
  let currentGridRows = [];
  let toastTimer = null;

  // ---------- Helpers ----------

  let pendingUndo = null;
  let reminderInterval = null;

  function haptic(ms = 8) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch {}
  }

  function showToast(msg, isError = false, duration = 2600, action = null) {
    const el = document.getElementById('toast');
    const textEl = document.getElementById('toastText');
    const actionBtn = document.getElementById('toastAction');
    textEl.textContent = msg;
    el.classList.toggle('is-error', isError);

    if (action && typeof action.onClick === 'function') {
      pendingUndo = action.onClick;
      actionBtn.textContent = action.label || 'Undo';
      actionBtn.hidden = false;
    } else {
      pendingUndo = null;
      actionBtn.hidden = true;
    }

    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
      pendingUndo = null;
    }, duration);
  }

  document.getElementById('toastAction').addEventListener('click', async () => {
    const fn = pendingUndo;
    pendingUndo = null;
    document.getElementById('toast').hidden = true;
    if (fn) await fn();
  });

  function formatDate(dateStr) {
    const [y, m, d] = dateStr.split('-');
    return `${Number(d)} ${monthNames[Number(m) - 1].slice(0, 3)} ${y}`;
  }

  function formatDayHeading(dateStr) {
    const today = Calculations.todayStr();
    const yesterday = Calculations.addDays(today, -1);
    const tomorrow = Calculations.addDays(today, 1);
    const d = Calculations.parseDate(dateStr);
    const short = `${d.getDate()} ${monthNames[d.getMonth()].slice(0, 3)}`;
    if (dateStr === today) return `Today · ${short}`;
    if (dateStr === yesterday) return `Yesterday · ${short}`;
    if (dateStr === tomorrow) return `Tomorrow · ${short}`;
    return `${Calculations.weekdayNames[d.getDay()]} · ${short} ${d.getFullYear()}`;
  }

  function updateConnectionStatus() {
    const badge = document.getElementById('connectionBadge');
    const text = document.getElementById('connectionText');
    const online = navigator.onLine;
    const pending = Storage.getPendingCount();

    badge.classList.toggle('is-offline', !online);
    badge.classList.toggle('is-pending', online && pending > 0);

    if (!online) {
      text.textContent = pending > 0 ? `Offline · ${pending} queued` : 'Offline';
    } else if (pending > 0) {
      text.textContent = `Syncing (${pending})…`;
    } else {
      text.textContent = 'Online';
    }
  }

  async function tryFlushQueue(silent = false) {
    if (!navigator.onLine || !Auth.getSession()) return;
    const { synced, remaining } = await Storage.flushQueue();
    updateConnectionStatus();
    if (synced > 0) {
      await refreshData();
      renderTodayView();
      if (document.getElementById('panel-history').classList.contains('is-active')) {
        renderHistoryView();
      }
      if (!silent) {
        showToast(`Synced ${synced} offline change${synced === 1 ? '' : 's'}.`);
      }
    }
    return remaining;
  }

  function applyTheme(theme) {
    const root = document.documentElement;
    if (theme === 'light' || theme === 'dark') {
      root.setAttribute('data-theme', theme);
    } else {
      root.removeAttribute('data-theme');
    }
    const meta = document.getElementById('themeColorMeta');
    const isDark = theme === 'dark' ||
      (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
       meta.setAttribute('content', isDark ? '#0C0F0E' : '#F7F8F5');

    document.querySelectorAll('.seg-btn[data-theme]').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.theme === theme);
    });
  }

  async function refreshData() {
    const [entries, settings] = await Promise.all([
      Storage.getEntries(),
      Storage.getSettings()
    ]);
    cachedEntries = entries;
    cachedSettings = settings;
    return { entries, settings };
  }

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
    const btn = document.getElementById('loginSubmitBtn');
    hint.textContent = 'Checking…';
    btn.disabled = true;
    try {
      await Auth.login(name, pin);
      await enterApp();
    } catch (err) {
      hint.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('signupName').value;
    const pin = document.getElementById('signupPin').value;
    const hint = document.getElementById('authHint');
    const btn = document.getElementById('signupSubmitBtn');
    hint.textContent = 'Creating profile…';
    btn.disabled = true;
    try {
      await Auth.createProfile(name, pin);
      await enterApp();
    } catch (err) {
      hint.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('switchProfileBtn').addEventListener('click', () => {
    Auth.clearSession();
    cachedEntries = {};
    cachedSettings = { rateHistory: [] };
    document.getElementById('mainApp').hidden = true;
    document.getElementById('authScreen').hidden = false;
    document.getElementById('loginForm').reset();
    document.getElementById('signupForm').reset();
    document.getElementById('authHint').textContent = '';
  });

  async function enterApp() {
    const session = Auth.getSession();
    document.getElementById('authScreen').hidden = true;
    document.getElementById('mainApp').hidden = false;
    document.getElementById('profileName').textContent = session.name;
    activeDateStr = Calculations.todayStr();
    applyTheme(Storage.getPrefs().theme);
    renderHeader();

    // Default import month & rate date inputs
    const now = new Date();
    document.getElementById('importMonth').value = Calculations.yearMonthKey(now.getFullYear(), now.getMonth());
    document.getElementById('rateDateInput').value = activeDateStr;

    document.getElementById('todayStatus').textContent = 'Loading your milk card…';
    try {
      await tryFlushQueue(true);
      await Promise.all([refreshData(), Storage.syncMetaFromCloud()]);
      applyTheme(Storage.getPrefs().theme);
      document.getElementById('todayStatus').textContent = '';
      renderTodayView();
      startReminderScheduler();
      updateConnectionStatus();
    } catch (err) {
      cachedEntries = Storage.getCachedEntries();
      cachedSettings = Storage.getCachedSettings();
      renderTodayView();
      document.getElementById('todayStatus').textContent = navigator.onLine
        ? 'Showing cached copy — could not reach server.'
        : 'Offline mode — changes will sync when back online.';
    }
  }

  // ---------- Theme toggle ----------

  document.getElementById('themeToggleBtn').addEventListener('click', () => {
    const prefs = Storage.getPrefs();
    const isDarkNow = prefs.theme === 'dark' ||
      (prefs.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const next = isDarkNow ? 'light' : 'dark';
    Storage.savePrefs({ theme: next });
    applyTheme(next);
  });

  document.querySelectorAll('.seg-btn[data-theme]').forEach(btn => {
    btn.addEventListener('click', () => {
      const theme = btn.dataset.theme;
      Storage.savePrefs({ theme });
      applyTheme(theme);
    });
  });

  // ---------- Tabs ----------

  document.querySelectorAll('.bottom-dock .tab').forEach(btn => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('.bottom-dock .tab').forEach(b => {
        b.classList.remove('is-active');
        b.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('is-active'));

      btn.classList.add('is-active');
      btn.setAttribute('aria-selected', 'true');
      document.getElementById(`panel-${btn.dataset.tab}`).classList.add('is-active');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      haptic(6);

      if (btn.dataset.tab === 'today') {
        renderTodayView();
        Storage.syncMetaFromCloud().then((ok) => { if (ok) renderTodayView(); });
      }
      if (btn.dataset.tab === 'history') {
        renderHistoryView();
        Storage.syncMetaFromCloud().then((ok) => { if (ok) renderHistoryView(); });
      }
      if (btn.dataset.tab === 'settings') renderSettingsView();
    });
  });

  // ---------- Header ----------

  function renderHeader() {
    const now = new Date();
    document.getElementById('monthLabel').textContent =
      `${monthNames[now.getMonth()]} ${now.getFullYear()}`;
  }

  // ---------- Today panel ----------

  function syncChips(targetId) {
    const val = document.getElementById(targetId).value;
    const num = val === '' ? null : Number(val);
    document.querySelectorAll(`.qty-chips[data-target="${targetId}"] .chip`).forEach(chip => {
      chip.classList.toggle('is-selected', num !== null && Number(chip.dataset.val) === num);
    });
  }

  function updateLiveDayPreview() {
    const mRaw = document.getElementById('morning').value;
    const eRaw = document.getElementById('evening').value;
    const rate = Calculations.rateForDate(activeDateStr, cachedSettings.rateHistory);
    const total = Calculations.dailyTotal({
      morning: mRaw === '' ? 0 : mRaw,
      evening: eRaw === '' ? 0 : eRaw
    });
    const cost = Calculations.dailyCost({
      morning: mRaw === '' ? 0 : mRaw,
      evening: eRaw === '' ? 0 : eRaw
    }, rate);

    document.getElementById('todayTotal').textContent = `${Calculations.formatLitres(total)} L`;
    document.getElementById('todayCost').textContent = Calculations.formatMoney(cost);
    syncChips('morning');
    syncChips('evening');
  }

  function renderTodayView() {
    const today = Calculations.todayStr();
    const isToday = activeDateStr === today;
    const d = Calculations.parseDate(activeDateStr);
    const rate = Calculations.rateForDate(activeDateStr, cachedSettings.rateHistory);
    const existing = cachedEntries[activeDateStr];

    document.getElementById('activeDateLabel').textContent = formatDayHeading(activeDateStr);
    document.getElementById('activeRateChip').textContent = `₹${rate}/L`;
    document.getElementById('jumpTodayBtn').hidden = isToday;
    document.getElementById('saveEntryBtn').textContent = isToday ? "Save today's entry" : `Save entry for ${d.getDate()} ${monthNames[d.getMonth()].slice(0, 3)}`;
    document.getElementById('clearEntryBtn').hidden = !existing;

    document.getElementById('morning').value = existing ? Calculations.formatLitres(existing.morning) : '';
    document.getElementById('evening').value = existing ? Calculations.formatLitres(existing.evening) : '';
    document.getElementById('dailyNote').value = Storage.getNote(activeDateStr);
    updateLiveDayPreview();

    // Gentle in-app reminder banner if today has no entry
    const banner = document.getElementById('reminderBanner');
    banner.hidden = Boolean(cachedEntries[today]) || !isToday;

    // Month summary for the month of activeDateStr
    const year = d.getFullYear();
    const month = d.getMonth();
    const summary = Calculations.monthSummary(cachedEntries, cachedSettings.rateHistory, year, month);
    const proj = Calculations.monthProjection(summary, cachedSettings.rateHistory, year, month, today);

    document.getElementById('monthCardTitle').textContent = `${monthNames[month]} ${year}`;
    document.getElementById('monthDaysBadge').textContent =
      `${summary.loggedDays} day${summary.loggedDays === 1 ? '' : 's'} logged`;
    document.getElementById('monthTotal').textContent = `${Calculations.formatLitres(summary.totalL)} L`;
    document.getElementById('monthCost').textContent = Calculations.formatMoney(summary.totalCost);
    document.getElementById('monthSplit').textContent =
      `${Calculations.formatLitres(summary.morningL)} / ${Calculations.formatLitres(summary.eveningL)} L`;
    document.getElementById('monthAvg').textContent = `${Calculations.formatLitres(summary.avgPerDay)} L`;

    const projRow = document.getElementById('projectionRow');
    if (proj.isCurrentMonth && summary.activeDays > 0 && proj.daysRemaining > 0) {
      projRow.hidden = false;
      document.getElementById('monthProjected').textContent =
        `${Calculations.formatMoney(proj.projectedCost)} (~${Calculations.formatLitres(proj.projectedL)} L)`;
    } else {
      projRow.hidden = true;
    }
  }

  // Live preview as user types
  document.getElementById('morning').addEventListener('input', updateLiveDayPreview);
  document.getElementById('evening').addEventListener('input', updateLiveDayPreview);

  // Sync daily note immediately when leaving the note field
  document.getElementById('dailyNote').addEventListener('change', (e) => {
    Storage.setNote(activeDateStr, e.target.value);
    showToast('Note saved.', false, 1400);
  });

  // Quick-date navigation
  document.getElementById('prevDayBtn').addEventListener('click', () => {
    activeDateStr = Calculations.addDays(activeDateStr, -1);
    renderTodayView();
  });

  document.getElementById('nextDayBtn').addEventListener('click', () => {
    activeDateStr = Calculations.addDays(activeDateStr, 1);
    renderTodayView();
  });

  document.getElementById('jumpTodayBtn').addEventListener('click', () => {
    activeDateStr = Calculations.todayStr();
    renderTodayView();
  });

  // Stepper buttons (+/- 0.5 L)
  document.querySelectorAll('.btn-step').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      const current = input.value === '' ? 0 : Number(input.value);
      const next = Math.max(0, Math.round((current + Number(btn.dataset.delta)) * 1000) / 1000);
      input.value = Calculations.formatLitres(next);
      haptic(6);
      updateLiveDayPreview();
    });
  });

  // Quantity chips
  document.querySelectorAll('.qty-chips .chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const targetId = chip.closest('.qty-chips').dataset.target;
      document.getElementById(targetId).value = Calculations.formatLitres(chip.dataset.val);
      haptic(6);
      updateLiveDayPreview();
    });
  });

  // Quick actions
  document.getElementById('bannerFillBtn').addEventListener('click', () => {
    const prefs = Storage.getPrefs();
    document.getElementById('morning').value = prefs.defaultMorning;
    document.getElementById('evening').value = prefs.defaultEvening;
    updateLiveDayPreview();
    document.getElementById('saveEntryBtn').focus();
  });

  document.getElementById('fillUsualBtn').addEventListener('click', () => {
    const prefs = Storage.getPrefs();
    document.getElementById('morning').value = prefs.defaultMorning;
    document.getElementById('evening').value = prefs.defaultEvening;
    updateLiveDayPreview();
  });

  document.getElementById('noMilkBtn').addEventListener('click', () => {
    document.getElementById('morning').value = 0;
    document.getElementById('evening').value = 0;
    updateLiveDayPreview();
  });

  // Save entry (allows leaving one side blank -> treated as 0)
  document.getElementById('entryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const mRaw = document.getElementById('morning').value;
    const eRaw = document.getElementById('evening').value;

    if (mRaw === '' && eRaw === '') {
      showToast('Enter morning or evening litres first.', true);
      return;
    }

    const morning = mRaw === '' ? 0 : Number(mRaw);
    const evening = eRaw === '' ? 0 : Number(eRaw);
    const btn = document.getElementById('saveEntryBtn');
    btn.disabled = true;

    try {
      const saved = await Storage.saveEntry(activeDateStr, { morning, evening });
      Storage.setNote(activeDateStr, document.getElementById('dailyNote').value);
      cachedEntries[activeDateStr] = saved;
      renderTodayView();
      updateConnectionStatus();
      showToast(saved.offlineQueued ? 'Saved offline — will sync when online.' : 'Saved.');
    } catch (err) {
      showToast('Could not save — check your connection.', true);
    } finally {
      btn.disabled = false;
    }
  });

  // Delete entry from Today tab (with Undo)
  document.getElementById('clearEntryBtn').addEventListener('click', async () => {
    const deletedDate = activeDateStr;
    const prevEntry = cachedEntries[deletedDate] ? { ...cachedEntries[deletedDate] } : null;
    const prevNote = Storage.getNote(deletedDate);
    try {
      await Storage.deleteEntry(deletedDate);
      delete cachedEntries[deletedDate];
      Storage.setNote(deletedDate, '');
      renderTodayView();
      showToast('Entry deleted.', false, 5000, prevEntry ? {
        label: 'Undo',
        onClick: async () => {
          try {
            const restored = await Storage.saveEntry(deletedDate, prevEntry);
            cachedEntries[deletedDate] = restored;
            if (prevNote) Storage.setNote(deletedDate, prevNote);
            renderTodayView();
            showToast('Entry restored.');
          } catch {
            showToast('Could not restore entry.', true);
          }
        }
      } : null);
    } catch (err) {
      showToast('Could not delete — check your connection.', true);
    }
  });

  // ---------- History panel ----------

  function renderHistoryView() {
    const year = historyDate.getFullYear();
    const month = historyDate.getMonth();
    const monthLabel = `${monthNames[month]} ${year}`;
    const ymKey = Calculations.yearMonthKey(year, month);
    const today = Calculations.todayStr();

    document.getElementById('historyMonthLabel').textContent = monthLabel;

    currentGridRows = Calculations.monthGrid(cachedEntries, cachedSettings.rateHistory, year, month);
    const summary = Calculations.monthSummary(cachedEntries, cachedSettings.rateHistory, year, month);

    // Summary card
    document.getElementById('histSummaryL').textContent = `${Calculations.formatLitres(summary.totalL)} L`;
    document.getElementById('histSummaryCost').textContent = Calculations.formatMoney(summary.totalCost);

    const metaParts = [
      `AM ${Calculations.formatLitres(summary.morningL)} L`,
      `PM ${Calculations.formatLitres(summary.eveningL)} L`,
      `${summary.activeDays} day${summary.activeDays === 1 ? '' : 's'}`
    ];
    if (summary.zeroDays) metaParts.push(`${summary.zeroDays} skipped`);
    document.getElementById('histSummaryMeta').textContent = metaParts.join(' · ');

    // Paid toggle
    const payment = Storage.getPaymentStatus(ymKey);
    const paidBtn = document.getElementById('paidToggleBtn');
    paidBtn.classList.toggle('is-paid', payment.paid);
    paidBtn.textContent = payment.paid ? 'Paid ✓' : 'Unpaid';

    // Missing past days banner
    const missingCount = Calculations.unloggedPastDays(cachedEntries, year, month, today);
    const missingBanner = document.getElementById('missingDaysBanner');
    if (missingCount > 0) {
      missingBanner.hidden = false;
      document.getElementById('missingDaysText').textContent =
        `${missingCount} earlier day${missingCount === 1 ? '' : 's'} this month ${missingCount === 1 ? 'is' : 'are'} unlogged.`;
    } else {
      missingBanner.hidden = true;
    }

    // Mini bar chart & 6-month trend
    renderMiniChart(currentGridRows, today);
    renderTrendChart(year, month);

    // Table rows
    const notes = Storage.getAllNotes();
    const body = document.getElementById('historyBody');
    body.innerHTML = currentGridRows.map(r => {
      const classes = [];
      if (r.dateStr === today) classes.push('is-today');
      if (r.isWeekend) classes.push('is-weekend');
      if (r.entry && r.total === 0) classes.push('is-zero');

      const rateTag = r.rateChangedHere ? `<span class="rate-tag" title="Rate effective from this date">₹${r.rate}</span>` : '';
      const noteText = notes[r.dateStr];
      const noteDot = noteText ? `<span class="note-dot" title="${noteText.replace(/"/g, '&quot;')}"></span>` : '';

      return `
        <tr data-date="${r.dateStr}" class="${classes.join(' ')}">
          <td><span class="day-num">${r.day}</span><span class="day-wk">${r.weekday}</span>${rateTag}${noteDot}</td>
          <td><input class="cell-input am-input" type="number" step="any" min="0" inputmode="decimal"
                placeholder="–" value="${r.entry ? Calculations.formatLitres(r.entry.morning) : ''}" aria-label="${r.day} ${r.weekday} morning litres"></td>
          <td><input class="cell-input pm-input" type="number" step="any" min="0" inputmode="decimal"
                placeholder="–" value="${r.entry ? Calculations.formatLitres(r.entry.evening) : ''}" aria-label="${r.day} ${r.weekday} evening litres"></td>
          <td class="mono row-total">${r.entry ? Calculations.formatLitres(r.total) : '—'}</td>
          <td class="mono row-cost">${r.entry ? Calculations.formatMoney(r.cost) : '—'}</td>
        </tr>
      `;
    }).join('');

    updateHistoryFooter();
  }

  function renderMiniChart(rows, today) {
    const card = document.getElementById('monthChartCard');
    const barsEl = document.getElementById('monthMiniBars');
    const maxVal = rows.reduce((m, r) => Math.max(m, r.total || 0), 0);

    if (maxVal === 0) {
      card.hidden = true;
      return;
    }

    card.hidden = false;
    document.getElementById('chartMaxLabel').textContent = `max ${Calculations.formatLitres(maxVal)} L`;

    barsEl.innerHTML = rows.map(r => {
      const classes = ['mini-bar'];
      let height = 2;
      if (!r.entry) {
        classes.push('is-empty');
      } else if (r.total === 0) {
        classes.push('is-zero');
        height = 4;
      } else {
        height = Math.max(5, Math.round((r.total / maxVal) * 44));
      }
      if (r.dateStr === today) classes.push('is-today');
      return `<div class="${classes.join(' ')}" style="height:${height}px" title="${r.day} ${r.weekday}: ${r.entry ? `${Calculations.formatLitres(r.total)} L` : 'not logged'}"></div>`;
    }).join('');
  }

  function renderTrendChart(year, month) {
    const card = document.getElementById('trendChartCard');
    const container = document.getElementById('trendBars');
    const trend = Calculations.recentMonthsTrend(cachedEntries, cachedSettings.rateHistory, year, month, 6);
    const maxCost = trend.reduce((m, t) => Math.max(m, t.totalCost), 0);
    if (maxCost === 0) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    document.getElementById('trendMaxLabel').textContent = `peak ${Calculations.formatMoney(maxCost)}`;
    const activeKey = Calculations.yearMonthKey(year, month);

    container.innerHTML = trend.map(t => {
      const h = t.totalCost ? Math.max(6, Math.round((t.totalCost / maxCost) * 48)) : 2;
      const classes = ['trend-col'];
      if (t.key === activeKey) classes.push('is-current');
      if (!t.totalCost) classes.push('is-empty');
      const amtLabel = t.totalCost >= 1000 ? `₹${(t.totalCost / 1000).toFixed(1)}k` : (t.totalCost ? `₹${t.totalCost}` : '–');
      return `
        <div class="${classes.join(' ')}" title="${monthNames[t.month]} ${t.year}: ${Calculations.formatMoney(t.totalCost)} (${Calculations.formatLitres(t.totalL)} L)">
          <span class="trend-amt">${amtLabel}</span>
          <div class="trend-bar-wrap"><div class="trend-bar" style="height:${h}px"></div></div>
          <span class="trend-lbl">${monthNames[t.month].slice(0, 3)}</span>
        </div>
      `;
    }).join('');
  }

  function updateHistoryFooter() {
    const year = historyDate.getFullYear();
    const month = historyDate.getMonth();
    const summary = Calculations.monthSummary(cachedEntries, cachedSettings.rateHistory, year, month);
    const hasEntries = summary.loggedDays > 0;

    document.getElementById('histAmTotal').textContent = hasEntries ? Calculations.formatLitres(summary.morningL) : '—';
    document.getElementById('histPmTotal').textContent = hasEntries ? Calculations.formatLitres(summary.eveningL) : '—';
    document.getElementById('histTotal').textContent = hasEntries ? `${Calculations.formatLitres(summary.totalL)} L` : '—';
    document.getElementById('histCost').textContent = hasEntries ? Calculations.formatMoney(summary.totalCost) : '—';

    document.getElementById('histSummaryL').textContent = `${Calculations.formatLitres(summary.totalL)} L`;
    document.getElementById('histSummaryCost').textContent = Calculations.formatMoney(summary.totalCost);
    const metaParts = [
      `AM ${Calculations.formatLitres(summary.morningL)} L`,
      `PM ${Calculations.formatLitres(summary.eveningL)} L`,
      `${summary.activeDays} day${summary.activeDays === 1 ? '' : 's'}`
    ];
    if (summary.zeroDays) metaParts.push(`${summary.zeroDays} skipped`);
    document.getElementById('histSummaryMeta').textContent = metaParts.join(' · ');

    document.getElementById('historyEmpty').textContent = hasEntries ? '' : 'No entries logged this month yet.';
    renderMiniChart(currentGridRows, Calculations.todayStr());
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

    try {
      if (amVal === '' && pmVal === '' && row.entry) {
        await Storage.deleteEntry(dateStr);
        delete cachedEntries[dateStr];
        currentGridRows[rowIdx] = { ...row, entry: null, total: 0, cost: 0 };
        tr.classList.remove('is-zero');
        tr.querySelector('.row-total').textContent = '—';
        tr.querySelector('.row-cost').textContent = '—';
      } else if (amVal !== '' || pmVal !== '') {
        const morning = amVal === '' ? 0 : Number(amVal);
        const evening = pmVal === '' ? 0 : Number(pmVal);
        const saved = await Storage.saveEntry(dateStr, { morning, evening });
        cachedEntries[dateStr] = saved;
        const total = Calculations.dailyTotal(saved);
        const cost = Calculations.dailyCost(saved, row.rate);
        currentGridRows[rowIdx] = { ...row, entry: saved, total, cost };
        tr.classList.toggle('is-zero', total === 0);
        tr.querySelector('.row-total').textContent = Calculations.formatLitres(total);
        tr.querySelector('.row-cost').textContent = Calculations.formatMoney(cost);
      } else {
        return;
      }

      updateHistoryFooter();
      tr.classList.remove('row-flash');
      void tr.offsetWidth;
      tr.classList.add('row-flash');
      haptic(8);
      showToast('Saved.', false, 1400);
      if (dateStr === activeDateStr) renderTodayView();
    } catch (err) {
      showToast('Could not save that row — check your connection.', true);
    }
  });

  document.getElementById('prevMonth').addEventListener('click', () => {
    historyDate.setMonth(historyDate.getMonth() - 1);
    renderHistoryView();
  });

  document.getElementById('nextMonth').addEventListener('click', () => {
    historyDate.setMonth(historyDate.getMonth() + 1);
    renderHistoryView();
  });

  document.getElementById('paidToggleBtn').addEventListener('click', () => {
    const ymKey = Calculations.yearMonthKey(historyDate.getFullYear(), historyDate.getMonth());
    const current = Storage.getPaymentStatus(ymKey);
    const updated = Storage.setPaymentStatus(ymKey, !current.paid);
    const btn = document.getElementById('paidToggleBtn');
    btn.classList.toggle('is-paid', updated.paid);
    btn.textContent = updated.paid ? 'Paid ✓' : 'Unpaid';
    showToast(updated.paid ? 'Marked as paid.' : 'Marked as unpaid.');
  });

  // Share bill (Web Share API, WhatsApp, or clipboard fallback)
  document.getElementById('shareBillBtn').addEventListener('click', async () => {
    const year = historyDate.getFullYear();
    const month = historyDate.getMonth();
    const ymKey = Calculations.yearMonthKey(year, month);
    const monthLabel = `${monthNames[month]} ${year}`;
    const summary = Calculations.monthSummary(cachedEntries, cachedSettings.rateHistory, year, month);
    const payment = Storage.getPaymentStatus(ymKey);
    const prefs = Storage.getPrefs();
    const session = Auth.getSession();

    const text = Calculations.buildBillShareText({
      profileName: session ? session.name : '',
      milkmanName: prefs.milkmanName,
      monthLabel,
      summary,
      payment
    });

    if (prefs.milkmanPhone) {
      const digits = prefs.milkmanPhone.replace(/\D/g, '');
      const phone = digits.length === 10 ? `91${digits}` : digits;
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
      return;
    }

    if (navigator.share) {
      try {
        await navigator.share({ title: `Milk Card — ${monthLabel}`, text });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      showToast('Bill summary copied to clipboard.');
    } catch {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    }
  });

  // Export month as Excel (.xlsx)
  document.getElementById('exportExcelBtn').addEventListener('click', () => {
    const year = historyDate.getFullYear();
    const month = historyDate.getMonth();
    const monthLabel = `${monthNames[month]} ${year}`;
    const rows = Calculations.monthGrid(cachedEntries, cachedSettings.rateHistory, year, month);
    const summary = Calculations.monthSummary(cachedEntries, cachedSettings.rateHistory, year, month);

    const sheetData = rows.map(r => ({
      Date: r.day,
      Day: r.weekday,
      'Morning (L)': r.entry ? r.entry.morning : '',
      'Evening (L)': r.entry ? r.entry.evening : '',
      'Total (L)': r.entry ? r.total : '',
      'Rate (₹/L)': r.rate,
      'Cost (₹)': r.entry ? r.cost : ''
    }));

    sheetData.push({
      Date: 'TOTAL',
      Day: '',
      'Morning (L)': summary.morningL,
      'Evening (L)': summary.eveningL,
      'Total (L)': summary.totalL,
      'Rate (₹/L)': '',
      'Cost (₹)': summary.totalCost
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetData);
    XLSX.utils.book_append_sheet(wb, ws, 'Milk');
    XLSX.writeFile(wb, `milk-card-${monthLabel.replace(/\s+/g, '-').toLowerCase()}.xlsx`);
    showToast(`Exported ${monthLabel} Excel sheet.`);
  });

  // Print / Save PDF
  document.getElementById('printBillBtn').addEventListener('click', () => {
    window.print();
  });

  // ---------- Settings panel ----------

  function renderSettingsView() {
    const session = Auth.getSession();
    document.getElementById('profileName').textContent = session ? session.name : '—';

    const prefs = Storage.getPrefs();
    document.getElementById('defaultMorning').value = prefs.defaultMorning;
    document.getElementById('defaultEvening').value = prefs.defaultEvening;
    document.getElementById('milkmanName').value = prefs.milkmanName;
    document.getElementById('milkmanPhone').value = prefs.milkmanPhone;
    document.getElementById('reminderToggle').checked = Boolean(prefs.reminderEnabled);
    document.getElementById('reminderTime').value = prefs.reminderTime || '20:00';
    updateNotifStatusHint();
    applyTheme(prefs.theme);

    const today = Calculations.todayStr();
    const currentRate = Calculations.rateForDate(today, cachedSettings.rateHistory);
    document.getElementById('rateInput').value = currentRate;
    document.getElementById('rateDateInput').value = today;

    const list = document.getElementById('rateHistoryList');
    const sorted = [...cachedSettings.rateHistory].sort((a, b) => b.date.localeCompare(a.date));
    const canDelete = sorted.length > 1;
    list.innerHTML = sorted.map(r => `
      <li>
        <span>${formatDate(r.date)}</span>
        <span class="rh-right">
          <span class="rh-rate">₹${r.rate}/L</span>
          ${canDelete ? `<button type="button" class="rh-del" data-date="${r.date}" aria-label="Remove rate from ${formatDate(r.date)}">Remove</button>` : ''}
        </span>
      </li>
    `).join('');
  }

  document.getElementById('prefsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    Storage.savePrefs({
      defaultMorning: Math.max(0, Number(document.getElementById('defaultMorning').value) || 0),
      defaultEvening: Math.max(0, Number(document.getElementById('defaultEvening').value) || 0),
      milkmanName: document.getElementById('milkmanName').value.trim(),
      milkmanPhone: document.getElementById('milkmanPhone').value.trim()
    });
    showToast('Preferences saved.');
  });

  document.getElementById('rateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const newRate = document.getElementById('rateInput').value;
    const effectiveDate = document.getElementById('rateDateInput').value || Calculations.todayStr();
    const hint = document.getElementById('rateHint');
    try {
      cachedSettings = await Storage.setRate(newRate, effectiveDate);
      renderSettingsView();
      renderTodayView();
      hint.textContent = `Rate saved — ₹${newRate}/L from ${formatDate(effectiveDate)} onward.`;
      showToast('Rate updated.');
    } catch (err) {
      hint.textContent = 'Could not save the rate — check your connection.';
      showToast('Failed to save rate.', true);
    }
    setTimeout(() => { hint.textContent = ''; }, 3500);
  });

  document.getElementById('rateHistoryList').addEventListener('click', async (e) => {
    const btn = e.target.closest('.rh-del');
    if (!btn) return;
    const date = btn.dataset.date;
    try {
      cachedSettings = await Storage.deleteRate(date);
      renderSettingsView();
      renderTodayView();
      showToast('Rate entry removed.');
    } catch (err) {
      showToast('Could not remove rate entry.', true);
    }
  });

  // ---------- Import from Excel ----------

  document.getElementById('importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    const hint = document.getElementById('importHint');
    if (!file) return;

    const monthVal = document.getElementById('importMonth').value;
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
      const morningKey = keys.find(k => /morning|am/i.test(k));
      const eveningKey = keys.find(k => /evening|pm/i.test(k));

      if (!dateKey || !morningKey || !eveningKey) {
        throw new Error('Could not find Date, Morning and Evening columns in that file.');
      }

      const toImport = [];
      for (const row of rows) {
        const dayNum = parseInt(row[dateKey], 10);
        if (!dayNum || dayNum < 1 || dayNum > 31) continue;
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
      await refreshData();
      renderTodayView();
      if (historyDate.getFullYear() === Number(yearStr) && historyDate.getMonth() === Number(monthStr) - 1) {
        renderHistoryView();
      }
      hint.textContent = `Imported ${count} day${count === 1 ? '' : 's'} into ${monthVal}.`;
      showToast(`Imported ${count} day${count === 1 ? '' : 's'}.`);
    } catch (err) {
      hint.textContent = err.message || 'Could not read that file.';
      showToast('Import failed.', true);
    } finally {
      e.target.value = '';
    }
  });

  // ---------- Backup Export / Restore ----------

  document.getElementById('exportBtn').addEventListener('click', async () => {
    try {
      const json = await Storage.exportAll();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const session = Auth.getSession();
      a.download = `milk-card-${session.name}-${Calculations.todayStr()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Backup downloaded.');
    } catch {
      showToast('Could not export backup.', true);
    }
  });

  document.getElementById('restoreFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    const hint = document.getElementById('backupHint');
    if (!file) return;
    hint.textContent = 'Restoring backup…';
    try {
      const text = await file.text();
      const count = await Storage.importBackup(text);
      await refreshData();
      renderTodayView();
      renderSettingsView();
      hint.textContent = `Restored ${count} entr${count === 1 ? 'y' : 'ies'}.`;
      showToast(`Restored ${count} entries.`);
    } catch (err) {
      hint.textContent = err.message || 'Could not restore that backup file.';
      showToast('Restore failed.', true);
    } finally {
      e.target.value = '';
    }
  });

  // ---------- Daily reminder notifications & Web Push ----------

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    const out = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) out[i] = rawData.charCodeAt(i);
    return out;
  }

  async function subscribeToWebPush() {
    if (typeof VAPID_PUBLIC_KEY === 'undefined' || !VAPID_PUBLIC_KEY) return false;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
    if (Notification.permission !== 'granted') return false;
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
        });
      }
      await Storage.savePushSubscription(sub);
      return true;
    } catch {
      return false;
    }
  }

  async function unsubscribeFromWebPush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await Storage.deletePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
    } catch {
      // ignore
    }
  }

  function updateNotifStatusHint() {
    const hint = document.getElementById('notifStatusHint');
    if (!('Notification' in window)) {
      hint.textContent = 'Your browser does not support desktop/push notifications — the in-app reminder banner still works.';
      return;
    }
    const perm = Notification.permission;
    const prefs = Storage.getPrefs();
    if (perm === 'granted') {
      hint.textContent = prefs.reminderEnabled
        ? `Active — we'll notify you at ${prefs.reminderTime} if today isn't logged.`
        : 'Notifications allowed. Turn on the switch above to activate daily reminders.';
    } else if (perm === 'denied') {
      hint.textContent = 'Notifications are blocked in browser settings. Enable them there to receive alerts.';
    } else {
      hint.textContent = 'Tap "Allow notifications" to enable end-of-day alerts.';
    }
  }

  async function fireNotification(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && reg.showNotification) {
          await reg.showNotification(title, {
            body,
            icon: 'icons/icon-192.png',
            badge: 'icons/icon-192.png',
            tag: 'milk-card-daily-reminder'
          });
          return true;
        }
      }
      new Notification(title, { body, icon: 'icons/icon-192.png' });
      return true;
    } catch {
      return false;
    }
  }

  function checkDailyReminder() {
    const session = Auth.getSession();
    if (!session) return;
    const prefs = Storage.getPrefs();
    if (!prefs.reminderEnabled) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    const today = Calculations.todayStr();
    if (prefs.lastNotifiedDate === today) return;
    if (cachedEntries[today]) return; // already logged!

    const [hh, mm] = (prefs.reminderTime || '20:00').split(':').map(Number);
    const now = new Date();
    const target = new Date();
    target.setHours(hh || 20, mm || 0, 0, 0);

    if (now >= target) {
      Storage.savePrefs({ lastNotifiedDate: today });
      fireNotification(
        'Milk Card reminder',
        "You haven't logged today's milk yet. Tap to record AM/PM litres."
      );
    }
  }

  function startReminderScheduler() {
    clearInterval(reminderInterval);
    checkDailyReminder();
    reminderInterval = setInterval(checkDailyReminder, 60 * 1000);
  }

  document.getElementById('reminderToggle').addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    if (enabled && 'Notification' in window && Notification.permission === 'default') {
      const res = await Notification.requestPermission();
      if (res !== 'granted') {
        e.target.checked = false;
        Storage.savePrefs({ reminderEnabled: false });
        updateNotifStatusHint();
        showToast('Please allow notifications first.', true);
        return;
      }
    }
    Storage.savePrefs({ reminderEnabled: enabled });
    updateNotifStatusHint();
    if (enabled) {
      await subscribeToWebPush();
      startReminderScheduler();
      showToast('Daily reminder enabled.');
    } else {
      await unsubscribeFromWebPush();
      showToast('Daily reminder turned off.');
    }
  });

  document.getElementById('reminderTime').addEventListener('change', (e) => {
    Storage.savePrefs({ reminderTime: e.target.value || '20:00', lastNotifiedDate: '' });
    updateNotifStatusHint();
    showToast(`Reminder set for ${e.target.value || '20:00'}.`);
  });

  document.getElementById('requestNotifBtn').addEventListener('click', async () => {
    if (!('Notification' in window)) {
      showToast('Notifications not supported here.', true);
      return;
    }
    const res = await Notification.requestPermission();
    updateNotifStatusHint();
    showToast(res === 'granted' ? 'Notifications enabled!' : 'Permission not granted.', res !== 'granted');
  });

  document.getElementById('testNotifBtn').addEventListener('click', async () => {
    if (!('Notification' in window)) {
      showToast('Notifications not supported here.', true);
      return;
    }
    if (Notification.permission !== 'granted') {
      const res = await Notification.requestPermission();
      updateNotifStatusHint();
      if (res !== 'granted') {
        showToast('Allow notifications first to test.', true);
        return;
      }
    }
    const ok = await fireNotification('Milk Card test', 'End-of-day milk reminders are working!');
    showToast(ok ? 'Test notification sent.' : 'Could not send notification.', !ok);
  });

  // ---------- Keyboard shortcuts ----------

  document.addEventListener('keydown', (e) => {
    if (document.getElementById('mainApp').hidden) return;
    const isTodayActive = document.getElementById('panel-today').classList.contains('is-active');

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (isTodayActive) {
        e.preventDefault();
        document.getElementById('entryForm').requestSubmit();
      }
    }

    if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      if (isTodayActive) document.getElementById('prevDayBtn').click();
      else if (document.getElementById('panel-history').classList.contains('is-active')) {
        document.getElementById('prevMonth').click();
      }
    }

    if (e.altKey && e.key === 'ArrowRight') {
      e.preventDefault();
      if (isTodayActive) document.getElementById('nextDayBtn').click();
      else if (document.getElementById('panel-history').classList.contains('is-active')) {
        document.getElementById('nextMonth').click();
      }
    }
  });

  // Re-sync when returning to the app on phone/desktop
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !Auth.getSession()) return;
    await tryFlushQueue(true);
    try {
      await Promise.all([refreshData(), Storage.syncMetaFromCloud()]);
      if (document.getElementById('panel-today').classList.contains('is-active')) renderTodayView();
      if (document.getElementById('panel-history').classList.contains('is-active')) renderHistoryView();
      if (document.getElementById('panel-settings').classList.contains('is-active')) renderSettingsView();
    } catch {
      // stay on cached view offline
    }
  });

  // ---------- PWA Install Banner ----------

  const INSTALL_DISMISS_KEY = 'milkcard_install_dismissed_at';
  const INSTALL_DISMISS_DAYS = 7;
  let deferredInstallPrompt = null;

  function isAppInstalled() {
    return window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
  }

  function isIosSafari() {
    const ua = navigator.userAgent || '';
    const isIos = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    return isIos && isSafari;
  }

  function isInstallDismissed() {
    try {
      const ts = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || 0);
      if (!ts) return false;
      return (Date.now() - ts) < INSTALL_DISMISS_DAYS * 24 * 60 * 60 * 1000;
    } catch {
      return false;
    }
  }

  function updateInstallUI() {
    const banner = document.getElementById('installBanner');
    const settingsWrap = document.getElementById('settingsInstallWrap');
    if (!banner || !settingsWrap) return;

    if (isAppInstalled()) {
      banner.hidden = true;
      settingsWrap.hidden = true;
      return;
    }

    const canInstall = Boolean(deferredInstallPrompt) || isIosSafari();
    settingsWrap.hidden = !canInstall;
    banner.hidden = !canInstall || isInstallDismissed();
  }

  async function triggerInstall() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (outcome === 'accepted') {
        showToast('Milk Card installed!');
        document.getElementById('installBanner').hidden = true;
        document.getElementById('settingsInstallWrap').hidden = true;
      } else {
        updateInstallUI();
      }
      return;
    }

    if (isIosSafari()) {
      const banner = document.getElementById('installBanner');
      const tip = document.getElementById('iosInstallTip');
      banner.hidden = false;
      tip.hidden = false;
      showToast('Tap Share → Add to Home Screen.');
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallUI();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallUI();
    showToast('Milk Card installed!');
  });

  document.getElementById('installAppBtn').addEventListener('click', triggerInstall);
  document.getElementById('settingsInstallBtn').addEventListener('click', triggerInstall);
  document.getElementById('dismissInstallBtn').addEventListener('click', () => {
    try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch {}
    document.getElementById('installBanner').hidden = true;
  });

  updateInstallUI();

  // ---------- Connectivity & Service Worker ----------

  window.addEventListener('online', () => {
    updateConnectionStatus();
    tryFlushQueue(false);
  });
  window.addEventListener('offline', updateConnectionStatus);
  window.addEventListener('milkcard:queue-changed', updateConnectionStatus);
  updateConnectionStatus();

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
