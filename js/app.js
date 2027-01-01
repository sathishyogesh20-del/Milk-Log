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
