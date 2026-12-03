/* 余额簿网页版：离线记账 + 借款管理（数据存浏览器 localStorage）
 * 与安卓版 JSON（version 2）互相兼容，可导入导出备份。
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'balancebook.web.v2';
  var TYPE_EXPENSE = 0;
  var TYPE_INCOME = 1;
  var VERSION = '1.0.0';

  var CATS = {
    food: { label: '餐饮', icon: '🍜', type: TYPE_EXPENSE },
    transport: { label: '交通', icon: '🚌', type: TYPE_EXPENSE },
    shopping: { label: '购物', icon: '🛍️', type: TYPE_EXPENSE },
    home: { label: '居家', icon: '🏠', type: TYPE_EXPENSE },
    fun: { label: '娱乐', icon: '🎮', type: TYPE_EXPENSE },
    health: { label: '医疗', icon: '💊', type: TYPE_EXPENSE },
    education: { label: '学习', icon: '📚', type: TYPE_EXPENSE },
    other: { label: '其他', icon: '📦', type: TYPE_EXPENSE },
    salary: { label: '工资', icon: '💼', type: TYPE_INCOME },
    bonus: { label: '奖金', icon: '🎁', type: TYPE_INCOME },
    invest: { label: '理财', icon: '📈', type: TYPE_INCOME },
    other_income: { label: '其他收入', icon: '💰', type: TYPE_INCOME }
  };

  var appEl = document.getElementById('app');
  var modalEl = document.getElementById('modal');
  var toastEl = document.getElementById('toast');
  var importEl = document.getElementById('importFile');

  /* ---------------- 工具 ---------------- */
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function monthOf(iso) { return String(iso || '').substring(0, 7); }
  function parseISO(s) {
    var p = String(s || '').split('-');
    if (p.length !== 3) { return Date.now(); }
    return Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10) || 1);
  }
  function isoOf(ts) {
    var d = new Date(ts);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function addDays(iso, n) { return isoOf(parseISO(iso) + n * 86400000); }
  function addMonths(iso, n) {
    var p = String(iso).split('-');
    var y = parseInt(p[0], 10), m = parseInt(p[1], 10) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    var day = Math.min(parseInt(p[2], 10) || 1, last);
    return y + '-' + pad2(m + 1) + '-' + pad2(day);
  }
  function clampInt(v, min, max, dflt) {
    var n = parseInt(v, 10);
    if (isNaN(n)) { n = dflt; }
    return Math.max(min, Math.min(max, n));
  }
  function uid() { return 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(cents) {
    var v = Math.round(Number(cents) || 0);
    var neg = v < 0;
    v = Math.abs(v);
    var yuan = Math.floor(v / 100);
    var fen = pad2(v % 100);
    var s = '' + yuan, out = '';
    while (s.length > 3) { out = ',' + s.slice(-3) + out; s = s.slice(0, -3); }
    return (neg ? '-' : '') + '¥' + s + out + '.' + fen;
  }
  function parseCents(input) {
    var s = String(input === null || input === undefined ? '' : input).replace(/[¥￥,，\s]/g, '');
    if (!/^\d+(\.\d{0,2})?$/.test(s)) { return null; }
    var parts = s.split('.');
    var yuan = parseInt(parts[0], 10) || 0;
    var fen = parts[1] ? (parts[1] + '00').substring(0, 2) : '00';
    var c = yuan * 100 + parseInt(fen, 10);
    return c > 0 ? c : null;
  }
  function centsInput(cents) { return (Math.round(Number(cents) || 0) / 100).toFixed(2); }
  function catOf(key) { return CATS[key] || CATS.other; }
  function catLabel(key) { return catOf(key).label; }
  function catIcon(key) { return catOf(key).icon; }
  function byDateDesc(a, b) {
    if (a.date === b.date) { return (b.createdAt || 0) - (a.createdAt || 0); }
    return a.date < b.date ? 1 : -1;
  }
  function monthLabel(m) {
    var p = String(m).split('-');
    return p[0] + ' 年 ' + parseInt(p[1], 10) + ' 月';
  }
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.hidden = true; }, 2000);
  }

  /* ---------------- 状态 ---------------- */
  function defaultState() {
    return {
      app: 'BalanceBook', version: 2, savedAt: 0,
      settings: { monthlyBudgetCents: 300000, openingBalanceCents: 0, theme: 'light', loanReminders: true, budgetAlertPercent: 80 },
      transactions: [], loans: []
    };
  }
  function normalizeSettings(s) {
    s = s || {};
    return {
      monthlyBudgetCents: Math.max(0, Number(s.monthlyBudgetCents !== undefined ? s.monthlyBudgetCents : s.monthlyBudget) || 0),
      openingBalanceCents: Number(s.openingBalanceCents !== undefined ? s.openingBalanceCents : s.openingBalance) || 0,
      theme: s.theme === 'dark' ? 'dark' : 'light',
      loanReminders: s.loanReminders !== false,
      budgetAlertPercent: clampInt(s.budgetAlertPercent, 1, 100, 80)
    };
  }
  function normalizeTransaction(t) {
    t = t || {};
    var amount = t.amountCents !== undefined ? t.amountCents : t.amount;
    return {
      id: t.id || uid(),
      type: (t.type === 1 || t.type === 'INCOME' || t.type === 'income') ? TYPE_INCOME : TYPE_EXPENSE,
      amountCents: Math.max(0, Math.round(Number(amount) || 0)),
      category: t.category || 'other',
      note: t.note || '',
      date: t.date || todayISO(),
      createdAt: Number(t.createdAt) || Date.now(),
      source: t.source || 'manual',
      autoKey: t.autoKey || ''
    };
  }
  function normalizePayment(p) {
    p = p || {};
    var amount = p.amountCents !== undefined ? p.amountCents : p.amount;
    var pp = p.principalPartCents !== undefined ? p.principalPartCents : p.principalPart;
    var ip = p.interestPartCents !== undefined ? p.interestPartCents : p.interestPart;
    return {
      id: p.id || uid(),
      period: parseInt(p.period, 10) || 0,
      amountCents: Math.max(0, Math.round(Number(amount) || 0)),
      principalPartCents: Math.max(0, Math.round(Number(pp) || 0)),
      interestPartCents: Math.max(0, Math.round(Number(ip) || 0)),
      note: p.note || '',
      date: p.date || todayISO()
    };
  }
  function normalizeLoan(l) {
    l = l || {};
    var principal = l.principalCents !== undefined ? l.principalCents : l.principal;
    var interestMode = l.interestMode === 'FIXED' ? 'FIXED' : 'RATE';
    var method = (l.method === 1 || l.method === 'EQUAL_PAYMENT') ? 1 : 0;
    var unit = l.intervalUnit === 'MONTHS' ? 'MONTHS' : 'DAYS';
    var scope = l.fixedInterestScope === 'PER_INSTALLMENT' ? 'PER_INSTALLMENT' : 'TOTAL';
    return {
      id: l.id || uid(),
      friend: l.friend || '',
      note: l.note || '',
      principalCents: Math.max(0, Math.round(Number(principal) || 0)),
      installmentCount: clampInt(l.installmentCount, 1, 60, 12),
      intervalUnit: unit,
      intervalDays: clampInt(l.intervalDays, 1, 365, 30),
      startDate: l.startDate || todayISO(),
      method: method,
      interestMode: interestMode,
      annualRate: Math.max(0, Math.min(100, Number(l.annualRate) || 0)),
      fixedInterestCents: Math.max(0, Math.round(Number(l.fixedInterestCents) || 0)),
      fixedInterestScope: scope,
      interestEnabled: l.interestEnabled !== false,
      includeInBalance: l.includeInBalance !== false,
      reminderEnabled: l.reminderEnabled !== false,
      createdAt: Number(l.createdAt) || Date.now(),
      payments: (l.payments || []).map(normalizePayment)
    };
  }
  function normalize(d) {
    d = d || {};
    return {
      app: 'BalanceBook', version: 2, savedAt: Number(d.savedAt) || 0,
      settings: normalizeSettings(d.settings),
      transactions: (d.transactions || []).map(normalizeTransaction).filter(function (t) { return t.amountCents > 0; }),
      loans: (d.loans || []).map(normalizeLoan).filter(function (l) { return l.principalCents > 0; })
    };
  }
  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) { return defaultState(); }
      return normalize(JSON.parse(raw));
    } catch (e) { return defaultState(); }
  }
  function saveState() {
    state.savedAt = Date.now();
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { toast('无法保存：浏览器存储不可用'); }
  }
  var state = loadState();

  function exportObject() {
    return {
      app: 'BalanceBook', version: 2, savedAt: Date.now(),
      settings: {
        monthlyBudget: state.settings.monthlyBudgetCents,
        openingBalance: state.settings.openingBalanceCents,
        theme: state.settings.theme,
        loanReminders: state.settings.loanReminders,
        onboarded: true,
        budgetAlertPercent: state.settings.budgetAlertPercent,
        monet: false, blur: true, floatingNav: true, liquidGlass: true, navBadges: true, predictiveBack: true,
        autoBookkeeping: false, autoBookNotify: true
      },
      transactions: state.transactions.map(function (t) {
        return {
          id: t.id, type: t.type, amount: t.amountCents, category: t.category, note: t.note,
          date: t.date, createdAt: t.createdAt, source: t.source || 'manual', autoKey: t.autoKey || ''
        };
      }),
      loans: state.loans.map(function (l) {
        return {
          id: l.id, friend: l.friend, note: l.note, principal: l.principalCents,
          installmentCount: l.installmentCount, intervalUnit: l.intervalUnit, intervalDays: l.intervalDays,
          startDate: l.startDate, method: l.method, interestMode: l.interestMode,
          annualRate: l.annualRate, fixedInterestCents: l.fixedInterestCents,
          fixedInterestScope: l.fixedInterestScope, interestEnabled: l.interestEnabled,
          includeInBalance: l.includeInBalance, reminderEnabled: l.reminderEnabled,
          createdAt: l.createdAt,
          payments: l.payments.map(function (p) {
            return {
              id: p.id, period: p.period, amount: p.amountCents,
              principalPart: p.principalPartCents, interestPart: p.interestPartCents,
              note: p.note, date: p.date
            };
          })
        };
      })
    };
  }

  /* ---------------- 计算 ---------------- */
  function termsOf(loan) {
    var interestEnabled = loan.interestEnabled !== false;
    var count = clampInt(loan.installmentCount, 1, 60, 1);
    var unit = loan.intervalUnit === 'MONTHS' ? 'MONTHS' : 'DAYS';
    var days = clampInt(loan.intervalDays, 1, 365, 30);
    var method = interestEnabled && loan.method === 0 ? 0 : 1;
    var interestMode = interestEnabled ? (loan.interestMode === 'FIXED' ? 'FIXED' : 'RATE') : 'RATE';
    var annualRate = interestEnabled ? Math.max(0, Math.min(100, Number(loan.annualRate) || 0)) : 0;
    var fixed = interestEnabled ? Math.max(0, Math.round(Number(loan.fixedInterestCents) || 0)) : 0;
    var scope = loan.fixedInterestScope === 'PER_INSTALLMENT' ? 'PER_INSTALLMENT' : 'TOTAL';
    return { count: count, unit: unit, days: days, method: method, interestMode: interestMode, annualRate: annualRate, fixed: fixed, scope: scope, interestEnabled: interestEnabled };
  }

  function scheduleOf(loan) {
    var t = termsOf(loan);
    var P = Math.max(0, Math.round(Number(loan.principalCents) || 0));
    var n = t.count, dues = [], pps = [], ips = [], i;
    var r = 0;
    if (t.interestMode === 'RATE') {
      r = t.annualRate / 100;
      r = t.unit === 'DAYS' ? r / 365 * t.days : r / 12;
    }
    if (t.interestMode === 'RATE') {
      if (t.method === 0) {
        var fixedInterest = Math.round(P * r);
        for (i = 1; i <= n; i++) {
          var last = i === n;
          ips.push(fixedInterest); pps.push(last ? P : 0); dues.push((last ? P : 0) + fixedInterest);
        }
      } else if (r === 0) {
        var base = Math.floor(P / n);
        for (i = 1; i <= n; i++) {
          var pp = i === n ? P - base * (n - 1) : base;
          pps.push(pp); ips.push(0); dues.push(pp);
        }
      } else {
        var pow = Math.pow(1 + r, n);
        var pmt = Math.round(P * r * pow / (pow - 1));
        var bal = P;
        for (i = 1; i <= n; i++) {
          var ip = Math.round(bal * r);
          var pp2;
          if (i === n) { pp2 = bal; } else { pp2 = pmt - ip; if (pp2 < 0) { pp2 = 0; } if (pp2 > bal) { pp2 = bal; } }
          bal -= pp2;
          pps.push(pp2); ips.push(ip); dues.push(pp2 + ip);
        }
      }
    } else {
      var totalInterest = t.scope === 'PER_INSTALLMENT' ? t.fixed * n : t.fixed;
      if (t.method === 0) {
        var per = Math.floor(totalInterest / n);
        var rest = totalInterest - per * (n - 1);
        for (i = 1; i <= n; i++) {
          var ii = i === n ? rest : per;
          var pp3 = i === n ? P : 0;
          pps.push(pp3); ips.push(ii); dues.push(pp3 + ii);
        }
      } else {
        var sumAll = P + totalInterest;
        var perTotal = Math.floor(sumAll / n);
        var principalBase = Math.floor(P / n);
        var principalLeft = P - principalBase * (n - 1);
        for (i = 1; i <= n; i++) {
          var pp4 = i === n ? principalLeft : principalBase;
          var totalDue = i === n ? sumAll - perTotal * (n - 1) : perTotal;
          var interest2 = totalDue - pp4;
          if (interest2 < 0) { interest2 = 0; totalDue = pp4; }
          pps.push(pp4); ips.push(interest2); dues.push(totalDue);
        }
      }
    }
    var out = [], cum = 0;
    for (i = 1; i <= n; i++) {
      cum += dues[i - 1];
      out.push({
        period: i,
        dueDate: t.unit === 'MONTHS' ? addMonths(loan.startDate, i) : addDays(loan.startDate, i * t.days),
        dueCents: dues[i - 1],
        principalPartCents: pps[i - 1],
        interestPartCents: ips[i - 1],
        cumulativeCents: cum
      });
    }
    return out;
  }

  function loanStats(loan) {
    var sch = scheduleOf(loan);
    var total = 0, totalInterest = 0, i;
    for (i = 0; i < sch.length; i++) { total += sch[i].dueCents; totalInterest += sch[i].interestPartCents; }
    var paid = 0;
    (loan.payments || []).forEach(function (p) { paid += Math.max(0, p.amountCents || 0); });
    var paidCount = 0, cum = 0, next = null, nextRemaining = 0;
    for (i = 0; i < sch.length; i++) {
      cum += sch[i].dueCents;
      if (paid >= cum) { paidCount = i + 1; }
      else { next = sch[i]; nextRemaining = Math.min(sch[i].dueCents, cum - paid); break; }
    }
    var outstanding = Math.max(0, total - paid);
    var settled = paidCount >= sch.length || outstanding <= 0;
    var status = 'NORMAL';
    if (settled) { status = 'SETTLED'; }
    else if (loan.reminderEnabled !== false && next) {
      var d = parseISO(next.dueDate), t = parseISO(todayISO());
      if (d < t) { status = 'OVERDUE'; } else if (d === t) { status = 'DUE_TODAY'; }
    }
    return {
      schedule: sch, totalReceivableCents: total, totalInterestCents: totalInterest,
      paidCents: paid, paidCount: paidCount, outstandingCents: outstanding,
      settled: settled, next: next, nextRemainingCents: nextRemaining, status: status
    };
  }

  function monthSummary(month) {
    var income = 0, expense = 0;
    state.transactions.forEach(function (t) {
      if (monthOf(t.date) !== month) { return; }
      if (t.type === TYPE_INCOME) { income += t.amountCents; } else { expense += t.amountCents; }
    });
    return { incomeCents: income, expenseCents: expense, balanceCents: income - expense };
  }

  function balanceCents() {
    var today = todayISO();
    var bal = state.settings.openingBalanceCents;
    state.transactions.forEach(function (t) {
      bal += t.type === TYPE_INCOME ? t.amountCents : -t.amountCents;
    });
    state.loans.forEach(function (l) {
      if (l.includeInBalance && l.startDate <= today) { bal -= l.principalCents; }
      (l.payments || []).forEach(function (p) { bal += p.amountCents; });
    });
    return bal;
  }

  function loansOverview() {
    var totalOutstanding = 0, nextDueTotal = 0, active = 0, overdue = 0, dueSoon = 0;
    state.loans.forEach(function (l) {
      var st = loanStats(l);
      totalOutstanding += st.outstandingCents;
      if (!st.settled) {
        active += 1;
        if (l.reminderEnabled !== false && st.next) {
          nextDueTotal += st.nextRemainingCents;
          if (st.status === 'OVERDUE') { overdue += 1; }
          else if (st.status === 'DUE_TODAY' || st.next.dueDate <= addDays(todayISO(), 3)) { dueSoon += 1; }
        }
      }
    });
    return { outstanding: totalOutstanding, nextDue: nextDueTotal, active: active, overdue: overdue, dueSoon: dueSoon };
  }

  /* ---------------- 路由 ---------------- */
  function parseRoute() {
    var hash = (window.location.hash || '#/home').replace(/^#/, '');
    var parts = hash.split('/').filter(Boolean);
    if (parts.length === 0) { return { name: 'home' }; }
    if (parts[0] === 'loan' && parts[1] === 'new') { return { name: 'loanForm', id: null }; }
    if (parts[0] === 'loan' && parts[1] === 'edit') { return { name: 'loanForm', id: parts[2] || null }; }
    if (parts[0] === 'loan' && parts[1]) { return { name: 'loanDetail', id: parts[1] }; }
    var allowed = { home: 1, bills: 1, loans: 1, settings: 1, limits: 1 };
    return { name: allowed[parts[0]] ? parts[0] : 'home' };
  }
  function go(hash) { window.location.hash = hash; }
  function back() { if (window.history.length > 1) { window.history.back(); } else { go('#/home'); } }

  /* ---------------- 顶部栏 ---------------- */
  function topbar(title, sub, backable, actionsHtml) {
    var html = '<div class="topbar">';
    if (backable) { html += '<button class="icon-btn" data-act="back" aria-label="返回">‹</button>'; }
    html += '<div class="grow"><h1>' + esc(title) + '</h1>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>';
    html += actionsHtml || '';
    html += '</div>';
    return html;
  }

  function navBar(active) {
    var items = [
      { k: 'home', label: '首页', icon: '🏠' },
      { k: 'bills', label: '账单', icon: '📒' },
      { k: 'loans', label: '借款', icon: '🤝' },
      { k: 'settings', label: '设置', icon: '⚙️' }
    ];
    var html = '<nav class="nav">';
    items.forEach(function (it) {
      html += '<button class="' + (active === it.k ? 'on' : '') + '" data-act="nav" data-view="' + it.k + '">' +
        '<span class="ico">' + it.icon + '</span><span>' + it.label + '</span></button>';
    });
    return html + '</nav>';
  }

  /* ---------------- 首页 ---------------- */
  function txRow(t, clickable) {
    var isIncome = t.type === TYPE_INCOME;
    return '<button class="list-row" ' + (clickable ? 'data-act="edit-tx" data-id="' + esc(t.id) + '"' : '') + '>' +
      '<span class="avatar">' + catIcon(t.category) + '</span>' +
      '<span class="mid"><span class="name">' + esc(t.note || catLabel(t.category)) + '</span>' +
      '<span class="meta">' + esc(t.date) + ' · ' + esc(catLabel(t.category)) +
      (t.source && t.source !== 'manual' ? ' · ' + (t.source === 'wechat' ? '微信' : t.source === 'alipay' ? '支付宝' : esc(t.source)) : '') +
      '</span></span>' +
      '<span class="amount ' + (isIncome ? 'income' : 'expense') + '">' + (isIncome ? '+' : '-') + money(t.amountCents) + '</span>' +
      '</button>';
  }

  function renderHome() {
    var today = todayISO(), month = monthOf(today);
    var bal = balanceCents();
    var ms = monthSummary(month);
    var ov = loansOverview();
    var budget = state.settings.monthlyBudgetCents;
    var pct = budget > 0 ? Math.round(ms.expenseCents * 100 / budget) : 0;
    var budgetClass = pct >= 100 ? 'danger' : (pct >= state.settings.budgetAlertPercent ? 'warn' : '');
    var recent = state.transactions.slice().sort(byDateDesc).slice(0, 5);
    var html = topbar('余额簿', today, false, '<button class="icon-btn" data-act="add-tx" aria-label="记一笔">＋</button>');
    html += '<div class="card hero">';
    html += '<div class="label">总余额</div><div class="big">' + money(bal) + '</div>';
    html += '<div class="hero-stats">';
    html += '<div><div class="k">本月结余</div><div class="v">' + (ms.balanceCents >= 0 ? '+' : '-') + money(Math.abs(ms.balanceCents)) + '</div></div>';
    html += '<div><div class="k">借出待收</div><div class="v">' + money(ov.outstanding) + '</div></div>';
    html += '</div></div>';
    html += '<div class="quick">' +
      '<button data-act="add-tx"><span class="ico">＋</span><span>记一笔</span></button>' +
      '<button data-act="add-loan"><span class="ico">🤝</span><span>借出</span></button>' +
      '<button data-act="nav" data-view="limits"><span class="ico">🎛️</span><span>额度</span></button>' +
      '</div>';
    if (ov.overdue > 0) {
      html += '<div class="card" data-act="nav" data-view="loans" style="cursor:pointer">' +
        '<div class="row"><span class="badge red">逾期</span><span class="grow small">有 ' + ov.overdue + ' 笔借款已逾期，点击查看</span><span class="muted">›</span></div></div>';
    }
    html += '<div class="card"><div class="row between"><h2 style="margin:0;font-size:16px">本月预算</h2>' +
      '<button class="link" style="background:none;border:none;color:var(--primary);font-size:13px" data-act="nav" data-view="limits">设置额度</button></div>';
    if (budget > 0) {
      html += '<div class="row between mt10"><span class="small muted">剩余</span><span class="amount">' + money(budget - ms.expenseCents) + '</span></div>';
      html += '<div class="progress ' + budgetClass + ' mt6"><i style="width:' + Math.min(100, Math.max(0, pct)) + '%"></i></div>';
      html += '<div class="row between mt6 small muted"><span>已花 ' + money(ms.expenseCents) + ' / ' + money(budget) + '</span><span>' + pct + '%</span></div>';
    } else {
      html += '<div class="small muted mt6">未设置每月可用额度</div>';
    }
    html += '</div>';
    html += '<div class="card"><div class="row between"><h2 style="margin:0;font-size:16px">最近流水</h2>' +
      '<button class="small" style="background:none;border:none;color:var(--primary)" data-act="nav" data-view="bills">全部 ›</button></div>';
    if (recent.length) { html += '<div class="list mt6">' + recent.map(function (t) { return txRow(t, true); }).join('') + '</div>'; }
    else { html += '<div class="empty"><div class="big">📒</div><div>还没有账单，点右上角 ＋ 记一笔</div></div>'; }
    html += '</div>';
    html += '<div class="card"><div class="row between"><h2 style="margin:0;font-size:16px">借出概览</h2>' +
      '<button class="small" style="background:none;border:none;color:var(--primary)" data-act="nav" data-view="loans">全部 ›</button></div>';
    html += '<div class="stat-grid mt10"><div class="stat"><div class="k">待收总额</div><div class="v">' + money(ov.outstanding) + '</div></div>' +
      '<div class="stat"><div class="k">进行中</div><div class="v">' + ov.active + ' 笔</div></div>' +
      '<div class="stat"><div class="k">逾期</div><div class="v" style="color:' + (ov.overdue ? 'var(--red)' : 'var(--green)') + '">' + ov.overdue + ' 笔</div></div></div></div>';
    return html;
  }

  /* ---------------- 账单 ---------------- */
  function renderBills() {
    var month = ui.billMonth;
    var ms = monthSummary(month);
    var budget = state.settings.monthlyBudgetCents;
    var pct = budget > 0 ? Math.round(ms.expenseCents * 100 / budget) : 0;
    var budgetClass = pct >= 100 ? 'danger' : (pct >= state.settings.budgetAlertPercent ? 'warn' : '');
    var list = state.transactions.filter(function (t) { return monthOf(t.date) === month; }).sort(byDateDesc);
    var byDay = {}, categories = {};
    list.forEach(function (t) {
      if (!byDay[t.date]) { byDay[t.date] = []; }
      byDay[t.date].push(t);
      if (t.type === TYPE_EXPENSE) { categories[t.category] = (categories[t.category] || 0) + t.amountCents; }
    });
    var catList = Object.keys(categories).map(function (k) { return { key: k, cents: categories[k] }; })
      .sort(function (a, b) { return b.cents - a.cents; }).slice(0, 5);
    var html = topbar('账单', monthLabel(month), false, '<button class="icon-btn" data-act="add-tx" aria-label="记一笔">＋</button>');
    html += '<div class="card"><div class="month-switch">' +
      '<button class="iconbtn-plain" data-act="month-prev">‹</button><span class="m">' + monthLabel(month) + '</span>' +
      '<button class="iconbtn-plain" data-act="month-next">›</button></div>';
    html += '<div class="stat-grid"><div class="stat"><div class="k">支出</div><div class="v expense">' + money(ms.expenseCents) + '</div></div>' +
      '<div class="stat"><div class="k">收入</div><div class="v income">' + money(ms.incomeCents) + '</div></div>' +
      '<div class="stat"><div class="k">结余</div><div class="v">' + (ms.balanceCents >= 0 ? '+' : '-') + money(Math.abs(ms.balanceCents)) + '</div></div></div>';
    if (budget > 0) {
      html += '<div class="row between mt14 small muted"><span>本月预算 ' + money(budget) + '</span><span>' + pct + '%</span></div>';
      html += '<div class="progress ' + budgetClass + ' mt6"><i style="width:' + Math.min(100, Math.max(0, pct)) + '%"></i></div>';
    }
    html += '</div>';
    if (catList.length) {
      html += '<div class="card"><h2 style="margin:0 0 10px;font-size:16px">支出分类</h2>';
      catList.forEach(function (c) {
        var w = ms.expenseCents > 0 ? Math.round(c.cents * 100 / ms.expenseCents) : 0;
        html += '<div class="row mt6"><span style="width:26px">' + catIcon(c.key) + '</span><span class="grow small">' + catLabel(c.key) + '</span>' +
          '<span class="small muted" style="width:44px;text-align:right">' + w + '%</span><span class="small" style="width:86px;text-align:right">' + money(c.cents) + '</span></div>';
        html += '<div class="progress mt6" style="height:6px"><i style="width:' + w + '%"></i></div>';
      });
      html += '</div>';
    }
    html += '<div class="card">';
    if (!list.length) { html += '<div class="empty"><div class="big">🗓️</div><div>本月还没有账单</div></div>'; }
    else {
      Object.keys(byDay).sort().reverse().forEach(function (day) {
        var dayExpense = 0;
        byDay[day].forEach(function (t) { if (t.type === TYPE_EXPENSE) { dayExpense += t.amountCents; } });
        html += '<div class="day-head"><span>' + esc(day) + '</span><span>支出 ' + money(dayExpense) + '</span></div>';
        html += '<div class="list">' + byDay[day].map(function (t) { return txRow(t, true); }).join('') + '</div>';
      });
    }
    html += '</div>';
    return html;
  }

  /* ---------------- 借款 ---------------- */
  function loanStatusBadge(st, loan) {
    if (st.status === 'SETTLED') { return '<span class="badge green">已结清</span>'; }
    if (loan.reminderEnabled === false) { return '<span class="badge gray">不提醒</span>'; }
    if (st.status === 'OVERDUE') { return '<span class="badge red">逾期</span>'; }
    if (st.status === 'DUE_TODAY') { return '<span class="badge orange">今天到期</span>'; }
    return '<span class="badge">正常</span>';
  }
  function loanProgressPct(st) {
    if (st.totalReceivableCents <= 0) { return 100; }
    return Math.min(100, Math.round(st.paidCents * 100 / st.totalReceivableCents));
  }
  function loanMetaLine(loan, st) {
    var parts = [];
    if (loan.interestEnabled !== false) {
      if (loan.interestMode === 'FIXED') {
        parts.push(loan.fixedInterestScope === 'PER_INSTALLMENT' ? '固定每期利息 ' + money(loan.fixedInterestCents) : '固定总利息 ' + money(loan.fixedInterestCents));
      } else if (loan.annualRate > 0) {
        parts.push('年利率 ' + (Math.round(loan.annualRate * 100) / 100) + '%');
      } else {
        parts.push('无息');
      }
    } else {
      parts.push('无息');
    }
    if (loan.reminderEnabled !== false) {
      parts.push(loan.intervalUnit === 'MONTHS' ? '每 1 个月（旧版）' : '每 ' + loan.intervalDays + ' 天一期');
      parts.push(loan.method === 1 ? '等额本息' : '先息后本');
    }
    return parts.join(' · ');
  }

  function renderLoans() {
    var ov = loansOverview();
    var filter = ui.loanFilter || 'all';
    var list = state.loans.filter(function (l) {
      var st = loanStats(l);
      if (filter === 'active') { return !st.settled; }
      if (filter === 'settled') { return st.settled; }
      return true;
    });
    var html = topbar('借款', '共 ' + state.loans.length + ' 笔', false, '<button class="icon-btn" data-act="add-loan" aria-label="新增借款">＋</button>');
    html += '<div class="card"><h2 style="margin:0 0 10px;font-size:16px">汇总</h2>';
    html += '<div class="stat-grid"><div class="stat"><div class="k">待收总额</div><div class="v">' + money(ov.outstanding) + '</div></div>' +
      '<div class="stat"><div class="k">下期应收</div><div class="v">' + money(ov.nextDue) + '</div></div></div>';
    html += '<div class="stat-grid mt10"><div class="stat"><div class="k">进行中</div><div class="v">' + ov.active + ' 笔</div></div>' +
      '<div class="stat"><div class="k">逾期</div><div class="v" style="color:' + (ov.overdue ? 'var(--red)' : 'var(--green)') + '">' + ov.overdue + ' 笔</div></div></div></div>';
    html += '<div class="chips mt10">' +
      '<button class="chip ' + (filter === 'all' ? 'on' : '') + '" data-act="loan-filter" data-filter="all">全部</button>' +
      '<button class="chip ' + (filter === 'active' ? 'on' : '') + '" data-act="loan-filter" data-filter="active">进行中</button>' +
      '<button class="chip ' + (filter === 'settled' ? 'on' : '') + '" data-act="loan-filter" data-filter="settled">已结清</button>' +
      '</div>';
    if (!list.length) {
      html += '<div class="card"><div class="empty"><div class="big">🤝</div><div>还没有借款，点右上角 ＋ 新增</div></div></div>';
    }
    list.forEach(function (loan) {
      var st = loanStats(loan);
      var pct = loanProgressPct(st);
      html += '<div class="card" data-act="open-loan" data-id="' + esc(loan.id) + '" style="cursor:pointer">';
      html += '<div class="row between"><div class="grow"><span class="name" style="font-size:16px;font-weight:650">' + esc(loan.friend || '未命名') + '</span>' +
        (loan.note ? ' <span class="small muted">' + esc(loan.note) + '</span>' : '') + '</div>' + loanStatusBadge(st, loan) + '</div>';
      html += '<div class="row between mt10"><span class="small muted">待收</span><span class="amount" style="font-size:20px">' + money(st.outstandingCents) + '</span></div>';
      if (loan.reminderEnabled !== false) {
        html += '<div class="row between mt6 small"><span class="muted">已还 ' + st.paidCount + '/' + loan.installmentCount + ' 期</span><span class="muted">进度 ' + pct + '%</span></div>';
      } else {
        html += '<div class="row between mt6 small"><span class="muted">已收 ' + money(st.paidCents) + '</span><span class="muted">进度 ' + pct + '%</span></div>';
      }
      html += '<div class="progress mt6"><i style="width:' + pct + '%"></i></div>';
      if (loan.reminderEnabled !== false) {
        html += '<div class="row between mt10 small">' +
          '<span><span class="muted">本期应还</span> ' + (st.settled ? '—' : money(st.nextRemainingCents)) + '</span>' +
          '<span><span class="muted">下次还款日</span> ' + (st.settled ? '已结清' : (st.next ? st.next.dueDate : '—')) + '</span></div>';
      }
      html += '<div class="small muted" style="margin-top:8px">' + loanMetaLine(loan, st) + '</div>';
      html += '</div>';
    });
    return html;
  }

  function renderLoanDetail(id) {
    var loan = findLoan(id);
    if (!loan) { return topbar('借款', '', true) + '<div class="card"><div class="empty">借款不存在或已删除</div></div>'; }
    var st = loanStats(loan);
    var pct = loanProgressPct(st);
    var html = topbar('借款详情', loan.friend, true, '<button class="icon-btn" data-act="edit-loan" data-id="' + esc(loan.id) + '" aria-label="编辑">✏️</button>');
    html += '<div class="card hero"><div class="row between"><div class="grow"><div class="row" style="gap:8px"><span style="font-size:20px;font-weight:700">' + esc(loan.friend || '未命名') + '</span>' +
      (loan.note ? '<span class="tiny" style="opacity:.8">' + esc(loan.note) + '</span>' : '') + '</div>' +
      '<div class="label mt6">待收</div><div class="big" style="font-size:32px;margin-top:2px">' + money(st.outstandingCents) + '</div></div></div>';
    html += '<div class="progress mt10" style="background:rgba(255,255,255,.25)"><i style="width:' + pct + '%;background:#fff"></i></div>';
    html += '<div class="row between mt6 tiny" style="color:rgba(255,255,255,.85)"><span>' + (loan.reminderEnabled !== false ? '已还 ' + st.paidCount + '/' + loan.installmentCount + ' 期' : '已收 ' + money(st.paidCents)) + '</span><span>' + pct + '%</span></div></div>';
    html += '<div class="card"><h2 style="margin:0 0 6px;font-size:16px">金额</h2>';
    html += '<div class="kv"><span class="k">本金</span><span class="v">' + money(loan.principalCents) + '</span></div>';
    html += '<div class="kv"><span class="k">总应收</span><span class="v">' + money(st.totalReceivableCents) + '</span></div>';
    html += '<div class="kv"><span class="k">已收</span><span class="v" style="color:var(--green)">' + money(st.paidCents) + '</span></div>';
    html += '<div class="kv"><span class="k">待收</span><span class="v">' + money(st.outstandingCents) + '</span></div>';
    if (!st.settled && loan.reminderEnabled !== false) {
      html += '<div class="kv"><span class="k">下次还款日</span><span class="v">' + (st.next ? st.next.dueDate : '—') + '</span></div>';
      html += '<div class="kv"><span class="k">本期还应</span><span class="v" style="color:var(--primary)">' + money(st.nextRemainingCents) + '</span></div>';
    }
    if (st.settled) { html += '<div class="kv"><span class="k">状态</span><span class="v" style="color:var(--green)">已结清</span></div>'; }
    html += '</div>';
    html += '<div class="card"><h2 style="margin:0 0 6px;font-size:16px">借款信息</h2>';
    if (loan.interestEnabled !== false) {
      html += '<div class="kv"><span class="k">利息方式</span><span class="v">' + (loan.interestMode === 'FIXED'
        ? (loan.fixedInterestScope === 'PER_INSTALLMENT' ? '固定每期利息 ' + money(loan.fixedInterestCents) : '固定总利息 ' + money(loan.fixedInterestCents))
        : '按年利率 ' + (Math.round(loan.annualRate * 100) / 100) + '%') + '</span></div>';
      html += '<div class="kv"><span class="k">总利息</span><span class="v">' + money(st.totalInterestCents) + '</span></div>';
    } else {
      html += '<div class="kv"><span class="k">利息</span><span class="v">无息</span></div>';
    }
    if (loan.reminderEnabled !== false) {
      html += '<div class="kv"><span class="k">还款方式</span><span class="v">' + (loan.method === 1 ? '等额本息' : '先息后本') + '</span></div>';
      html += '<div class="kv"><span class="k">还款间隔</span><span class="v">' + (loan.intervalUnit === 'MONTHS' ? '每 1 个月（旧版）' : '每 ' + loan.intervalDays + ' 天') + '</span></div>';
      html += '<div class="kv"><span class="k">期数</span><span class="v">' + loan.installmentCount + ' 期</span></div>';
    }
    html += '<div class="kv"><span class="k">起借日</span><span class="v">' + esc(loan.startDate) + '</span></div>';
    html += '<div class="kv"><span class="k">计入总余额</span><span class="v">' + (loan.includeInBalance ? '是' : '否') + '</span></div>';
    html += '</div>';
    html += '<div class="card"><div class="row between"><h2 style="margin:0;font-size:16px">还款记录</h2>' +
      '<button class="small" style="background:none;border:none;color:var(--primary)" data-act="add-payment" data-id="' + esc(loan.id) + '">＋ 记一笔</button></div>';
    var payments = (loan.payments || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    if (!payments.length) { html += '<div class="small muted mt6">还没有还款记录</div>'; }
    else {
      html += '<div class="list mt6">';
      payments.forEach(function (p) {
        html += '<div class="list-row"><span class="avatar">💰</span><span class="mid"><span class="name">' + money(p.amountCents) + '</span>' +
          '<span class="meta">' + esc(p.date) + (p.note ? ' · ' + esc(p.note) : '') + '</span></span>' +
          '<button class="iconbtn-plain" data-act="del-payment" data-id="' + esc(loan.id) + '" data-pid="' + esc(p.id) + '" aria-label="删除">✕</button></div>';
      });
      html += '</div>';
    }
    html += '</div>';
    if (loan.reminderEnabled !== false) {
      html += '<div class="card"><h2 style="margin:0 0 6px;font-size:16px">还款计划（提醒参考）</h2>';
      st.schedule.forEach(function (item, idx) {
        var cum = item.cumulativeCents;
        var stateText = st.paidCents >= cum ? '已收' : (st.paidCents > cum - item.dueCents ? '部分' : '待收');
        var color = stateText === '已收' ? 'var(--green)' : (stateText === '部分' ? 'var(--orange)' : 'var(--text-2)');
        html += '<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line);font-size:13px">' +
          '<span class="muted" style="width:44px">第 ' + item.period + ' 期</span>' +
          '<span class="grow">' + item.dueDate + '</span>' +
          '<span style="width:88px;text-align:right">' + money(item.dueCents) + '</span>' +
          '<span style="width:40px;text-align:right;color:' + color + '">' + stateText + '</span></div>';
      });
      html += '</div>';
    }
    html += '<div class="btn-row"><button class="btn" data-act="add-payment" data-id="' + esc(loan.id) + '">记一笔还款</button>' +
      '<button class="btn secondary" data-act="delete-loan" data-id="' + esc(loan.id) + '">删除借款</button></div>';
    return html;
  }

  function renderLoanForm(id) {
    var editing = id ? findLoan(id) : null;
    var l = editing || {
      friend: '', note: '', principalCents: 0, installmentCount: 12, intervalUnit: 'DAYS', intervalDays: 30,
      startDate: todayISO(), method: 0, interestMode: 'RATE', annualRate: 0, fixedInterestCents: 0,
      fixedInterestScope: 'TOTAL', interestEnabled: false, includeInBalance: true, reminderEnabled: false, payments: []
    };
    var html = topbar(editing ? '编辑借款' : '新增借款', '', true);
    html += '<div class="card"><h2 style="margin:0 0 10px;font-size:16px">基本信息</h2>';
    html += '<div class="field"><label>好友昵称</label><input id="f-friend" type="text" maxlength="30" placeholder="借给谁" value="' + esc(l.friend) + '"></div>';
    html += '<div class="field"><label>本金（元）</label><input id="f-principal" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" value="' + (l.principalCents ? centsInput(l.principalCents) : '') + '"></div>';
    html += '<div class="field"><label>起借日期</label><input id="f-start" type="date" value="' + esc(l.startDate) + '"></div>';
    html += '</div>';
    html += '<div class="card"><div class="field inline"><label>计算利息</label><span class="switch"><input id="f-interest" type="checkbox" data-bind="interest"' + (l.interestEnabled ? ' checked' : '') + '><span></span></span></div>' +
      '<div class="small muted">关闭后按无息借款处理（本金均摊）。</div>' +
      '<div class="field inline mt14"><label>分期提醒</label><span class="switch"><input id="f-reminder" type="checkbox" data-bind="reminder"' + (l.reminderEnabled ? ' checked' : '') + '><span></span></span></div>' +
      '<div class="small muted">开启后设置还款间隔与期数并生成还款计划；关闭只跟踪总待收。</div>' +
      '<div class="field inline mt14"><label>计入总余额</label><span class="switch"><input id="f-balance" type="checkbox"' + (l.includeInBalance ? ' checked' : '') + '><span></span></span></div></div>';
    html += '<div id="interest-fields" class="card">';
    html += '<h2 style="margin:0 0 10px;font-size:16px">利息方式</h2>';
    html += '<div class="field"><label>计息方式</label><select id="f-imode">' +
      '<option value="RATE"' + (l.interestMode === 'RATE' ? ' selected' : '') + '>按年利率</option>' +
      '<option value="FIXED"' + (l.interestMode === 'FIXED' ? ' selected' : '') + '>固定利息金额</option></select></div>';
    html += '<div class="field"><label>年利率（%）</label><input id="f-rate" type="number" inputmode="decimal" min="0" max="100" step="0.01" value="' + (l.annualRate || 0) + '"><div class="hint">按实际天数 / 365 计息</div></div>';
    html += '<div class="field"><label>固定利息（元）</label><input id="f-fixed" type="number" inputmode="decimal" min="0" step="0.01" value="' + centsInput(l.fixedInterestCents || 0) + '"></div>';
    html += '<div class="field"><label>固定利息范围</label><select id="f-scope">' +
      '<option value="TOTAL"' + (l.fixedInterestScope === 'TOTAL' ? ' selected' : '') + '>总利息</option>' +
      '<option value="PER_INSTALLMENT"' + (l.fixedInterestScope === 'PER_INSTALLMENT' ? ' selected' : '') + '>每期利息</option></select></div>';
    html += '</div>';
    html += '<div id="reminder-fields" class="card">';
    html += '<h2 style="margin:0 0 10px;font-size:16px">还款安排</h2>';
    html += '<div class="field"><label>还款间隔（天）</label><input id="f-days" type="number" inputmode="numeric" min="1" max="365" value="' + l.intervalDays + '"><div class="hint">第 i 期到期日 = 起借日 + 间隔天数 × i</div></div>';
    html += '<div class="field"><label>期数</label><input id="f-count" type="number" inputmode="numeric" min="1" max="60" value="' + l.installmentCount + '"></div>';
    html += '<div class="field"><label>还款方式</label><select id="f-method">' +
      '<option value="0"' + (l.method === 0 ? ' selected' : '') + '>先息后本</option>' +
      '<option value="1"' + (l.method === 1 ? ' selected' : '') + '>等额本息</option></select></div>';
    html += '<div id="preview" class="small muted"></div>';
    html += '</div>';
    html += '<div class="card"><div class="field"><label>备注（可选）</label><textarea id="f-note" rows="2" placeholder="例如：周转">' + esc(l.note) + '</textarea></div></div>';
    html += '<div id="form-error" class="small" style="color:var(--red);margin:0 4px 8px"></div>';
    html += '<div class="btn-row"><button class="btn" data-act="save-loan" data-id="' + (editing ? esc(editing.id) : '') + '">' + (editing ? '保存修改' : '保存借款') + '</button>' +
      '<button class="btn secondary" data-act="back">取消</button></div>';
    return html;
  }

  /* ---------------- 额度页 ---------------- */
  function renderLimits() {
    var bal = balanceCents();
    var html = topbar('额度与余额', '', true);
    html += '<div class="card hero"><div class="label">当前余额</div><div class="big">' + money(bal) + '</div>' +
      '<div class="tiny" style="color:rgba(255,255,255,.82)">余额 = 初始余额 + 收入 − 支出 − 借出本金 + 已收还款</div></div>';
    html += '<div class="card"><h2 style="margin:0 0 6px;font-size:16px">额度设置</h2>';
    html += '<button class="list-row" data-act="edit-budget"><span class="avatar">🎛️</span><span class="mid"><span class="name">每月可用额度</span><span class="meta">' +
      (state.settings.monthlyBudgetCents > 0 ? money(state.settings.monthlyBudgetCents) : '未设置') + '</span></span><span class="muted">›</span></button>';
    html += '<button class="list-row" data-act="edit-opening"><span class="avatar">💰</span><span class="mid"><span class="name">初始余额</span><span class="meta">' +
      money(state.settings.openingBalanceCents) + '</span></span><span class="muted">›</span></button>';
    html += '</div>';
    html += '<div class="card"><div class="small muted">修改后立即刷新首页余额、本月预算和账单统计；初始余额不会计入本月收入。</div></div>';
    return html;
  }

  /* ---------------- 设置 ---------------- */
  function renderSettings() {
    var html = topbar('设置', '余额簿网页版 ' + VERSION, false);
    html += '<div class="card"><div class="field inline" style="margin-bottom:0"><div><div style="font-weight:600">借款到期提醒</div><div class="small muted">网页版不发送系统通知，仅与安卓版设置保持兼容</div></div>' +
      '<span class="switch"><input id="s-reminders" type="checkbox" data-bind="reminders"' + (state.settings.loanReminders ? ' checked' : '') + '><span></span></span></div></div>';
    html += '<div class="card"><div class="field inline" style="margin-bottom:0"><div><div style="font-weight:600">深色模式</div><div class="small muted">跟随本机保存的主题</div></div>' +
      '<span class="switch"><input id="s-theme" type="checkbox" data-bind="theme"' + (state.settings.theme === 'dark' ? ' checked' : '') + '><span></span></span></div></div>';
    html += '<div class="card"><h2 style="margin:0 0 6px;font-size:16px">自动记账</h2><div class="small muted">' +
      '网页版无法读取手机通知（通知监听仅安卓版支持），可手动记账；导出的 JSON 与安卓版通用。</div></div>';
    html += '<div class="card"><h2 style="margin:0 0 6px;font-size:16px">数据</h2>';
    html += '<button class="list-row" data-act="export"><span class="avatar">⬆️</span><span class="mid"><span class="name">导出 JSON 备份</span><span class="meta">导出为 version 2 本地文件</span></span><span class="muted">›</span></button>';
    html += '<button class="list-row" data-act="import"><span class="avatar">⬇️</span><span class="mid"><span class="name">导入 JSON 备份</span><span class="meta">支持安卓版导出的备份</span></span><span class="muted">›</span></button>';
    html += '<button class="list-row" data-act="sample"><span class="avatar">🧪</span><span class="mid"><span class="name">载入示例数据</span><span class="meta">覆盖当前账单和借款（保留额度与外观）</span></span><span class="muted">›</span></button>';
    html += '<button class="list-row" data-act="clear"><span class="avatar">🗑️</span><span class="mid"><span class="name">清空账单与借款</span><span class="meta">保留预算、初始余额和主题</span></span><span class="muted">›</span></button>';
    html += '</div>';
    html += '<div class="card"><h2 style="margin:0 0 6px;font-size:16px">关于</h2>' +
      '<div class="kv"><span class="k">版本</span><span class="v">' + VERSION + '（网页版）</span></div>' +
      '<div class="kv"><span class="k">数据存储</span><span class="v">仅本机浏览器</span></div>' +
      '<div class="kv"><span class="k">开源协议</span><span class="v">CC BY-NC-SA 4.0</span></div>' +
      '<div class="small muted mt10">本项目（代码、UI、文档）全部由「大肥鱼」生成；禁止商用，修改需以相同协议开源。</div></div>';
    return html;
  }

  /* ---------------- 弹窗 ---------------- */
  function openModal(html) {
    modalEl.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + html + '</div>';
    modalEl.hidden = false;
  }
  function closeModal() {
    modalEl.hidden = true;
    modalEl.innerHTML = '';
  }
  function txModal(id) {
    var editing = id ? findTx(id) : null;
    var t = editing || { type: TYPE_EXPENSE, amountCents: 0, category: 'food', note: '', date: todayISO() };
    var catKeys = t.type === TYPE_INCOME ? ['salary', 'bonus', 'invest', 'other_income'] : ['food', 'transport', 'shopping', 'home', 'fun', 'health', 'education', 'other'];
    var html = '<h3>' + (editing ? '编辑账单' : '记一笔') + '</h3>';
    html += '<div class="chips" style="margin-bottom:12px">' +
      '<button class="chip ' + (t.type === TYPE_EXPENSE ? 'on' : '') + '" data-act="tx-type" data-type="0">支出</button>' +
      '<button class="chip ' + (t.type === TYPE_INCOME ? 'on' : '') + '" data-act="tx-type" data-type="1">收入</button></div>';
    html += '<div class="field"><label>金额（元）</label><input id="m-amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" value="' + (t.amountCents ? centsInput(t.amountCents) : '') + '"></div>';
    html += '<div class="field"><label>分类</label><select id="m-cat">' + catKeys.map(function (k) {
      return '<option value="' + k + '"' + (t.category === k ? ' selected' : '') + '>' + catIcon(k) + ' ' + catLabel(k) + '</option>';
    }).join('') + '</select></div>';
    html += '<div class="field"><label>日期</label><input id="m-date" type="date" value="' + esc(t.date) + '"></div>';
    html += '<div class="field"><label>备注（可选）</label><input id="m-note" type="text" maxlength="40" placeholder="例如：午饭" value="' + esc(t.note) + '"></div>';
    html += '<div id="m-error" class="small" style="color:var(--red);margin-bottom:8px"></div>';
    html += '<div class="actions"><button class="btn" data-act="save-tx" data-id="' + (editing ? esc(editing.id) : '') + '" data-type="' + t.type + '" data-cat="' + esc(t.category) + '">保存</button>' +
      '<button class="btn secondary" data-act="close-modal">取消</button></div>';
    if (editing && editing.source && editing.source !== 'manual') {
      html += '<div class="tiny muted mt10">来源：' + (editing.source === 'wechat' ? '微信自动记账' : editing.source === 'alipay' ? '支付宝自动记账' : esc(editing.source)) + '</div>';
    }
    openModal(html);
  }
  function amountModal(title, current, callbackAct, field) {
    var html = '<h3>' + esc(title) + '</h3>';
    html += '<div class="field"><label>金额（元）</label><input id="a-amount" type="number" inputmode="decimal" min="0" step="0.01" value="' + centsInput(current) + '"></div>';
    html += '<div class="actions"><button class="btn" data-act="' + callbackAct + '" data-field="' + field + '">保存</button>' +
      '<button class="btn secondary" data-act="close-modal">取消</button></div>';
    openModal(html);
    var input = document.getElementById('a-amount');
    if (input) { setTimeout(function () { input.focus(); input.select(); }, 50); }
  }
  function paymentModal(id) {
    var html = '<h3>记一笔还款</h3>';
    html += '<div class="field"><label>金额（元）</label><input id="p-amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00"></div>';
    html += '<div class="field"><label>收款日期</label><input id="p-date" type="date" value="' + todayISO() + '"></div>';
    html += '<div class="field"><label>备注（可选）</label><input id="p-note" type="text" maxlength="40" placeholder="例如：微信转账"></div>';
    html += '<div id="p-error" class="small" style="color:var(--red);margin-bottom:8px"></div>';
    html += '<div class="actions"><button class="btn" data-act="save-payment" data-id="' + esc(id) + '">保存</button>' +
      '<button class="btn secondary" data-act="close-modal">取消</button></div>';
    openModal(html);
  }

  /* ---------------- 查找 ---------------- */
  function findTx(id) {
    for (var i = 0; i < state.transactions.length; i++) { if (state.transactions[i].id === id) { return state.transactions[i]; } }
    return null;
  }
  function findLoan(id) {
    for (var i = 0; i < state.loans.length; i++) { if (state.loans[i].id === id) { return state.loans[i]; } }
    return null;
  }
  function removeItem(arr, id) {
    for (var i = 0; i < arr.length; i++) { if (arr[i].id === id) { arr.splice(i, 1); return true; } }
    return false;
  }

  /* ---------------- 渲染 ---------------- */
  var ui = { billMonth: monthOf(todayISO()), loanFilter: 'all' };
  function render() {
    var r = parseRoute();
    document.documentElement.setAttribute('data-theme', state.settings.theme === 'dark' ? 'dark' : 'light');
    var body = '', nav = '';
    if (r.name === 'home') { body = renderHome(); nav = navBar('home'); }
    else if (r.name === 'bills') { body = renderBills(); nav = navBar('bills'); }
    else if (r.name === 'loans') { body = renderLoans(); nav = navBar('loans'); }
    else if (r.name === 'settings') { body = renderSettings(); nav = navBar('settings'); }
    else if (r.name === 'limits') { body = renderLimits(); }
    else if (r.name === 'loanDetail') { body = renderLoanDetail(r.id); }
    else if (r.name === 'loanForm') { body = renderLoanForm(r.id); }
    appEl.innerHTML = body + nav;
    if (r.name === 'loanForm') { refreshLoanForm(); }
  }

  function readLoanForm(id) {
    var editing = id ? findLoan(id) : null;
    var friend = document.getElementById('f-friend').value.trim();
    var principal = parseCents(document.getElementById('f-principal').value);
    var start = document.getElementById('f-start').value || todayISO();
    var interestEnabled = document.getElementById('f-interest').checked;
    var reminderEnabled = document.getElementById('f-reminder').checked;
    var includeInBalance = document.getElementById('f-balance').checked;
    var imode = document.getElementById('f-imode').value;
    var rate = Number(document.getElementById('f-rate').value) || 0;
    var fixed = parseCents(document.getElementById('f-fixed').value) || 0;
    var scope = document.getElementById('f-scope').value;
    var days = clampInt(document.getElementById('f-days').value, 1, 365, 30);
    var count = clampInt(document.getElementById('f-count').value, 1, 60, 12);
    var method = clampInt(document.getElementById('f-method').value, 0, 1, 0);
    var note = document.getElementById('f-note').value.trim();
    return {
      editing: editing, friend: friend, principalCents: principal, startDate: start,
      interestEnabled: interestEnabled, reminderEnabled: reminderEnabled, includeInBalance: includeInBalance,
      interestMode: interestEnabled ? imode : 'RATE',
      annualRate: interestEnabled ? Math.max(0, Math.min(100, rate)) : 0,
      fixedInterestCents: interestEnabled ? fixed : 0,
      fixedInterestScope: scope,
      intervalUnit: 'DAYS',
      intervalDays: reminderEnabled ? days : 30,
      installmentCount: reminderEnabled ? count : 1,
      method: interestEnabled && reminderEnabled ? method : 1,
      note: note
    };
  }
  function refreshLoanForm() {
    var interestEl = document.getElementById('f-interest');
    var reminderEl = document.getElementById('f-reminder');
    if (!interestEl || !reminderEl) { return; }
    var interestOn = interestEl.checked;
    var reminderOn = reminderEl.checked;
    document.getElementById('interest-fields').style.display = interestOn ? '' : 'none';
    var imode = document.getElementById('f-imode');
    var rateField = document.getElementById('f-rate').parentNode;
    var fixedField = document.getElementById('f-fixed').parentNode;
    var scopeField = document.getElementById('f-scope').parentNode;
    var fixedMode = imode && imode.value === 'FIXED';
    if (rateField) { rateField.style.display = fixedMode ? 'none' : ''; }
    if (fixedField) { fixedField.style.display = fixedMode ? '' : 'none'; }
    if (scopeField) { scopeField.style.display = fixedMode ? '' : 'none'; }
    document.getElementById('reminder-fields').style.display = reminderOn ? '' : 'none';
    updatePreview();
  }
  function updatePreview() {
    var box = document.getElementById('preview');
    if (!box) { return; }
    try {
      var data = readLoanForm('');
      if (!data.principalCents) { box.textContent = '填写本金后显示预计还款金额'; return; }
      var st = loanStats({
        principalCents: data.principalCents, installmentCount: data.installmentCount,
        intervalUnit: data.intervalUnit, intervalDays: data.intervalDays, startDate: data.startDate,
        method: data.method, interestMode: data.interestMode, annualRate: data.annualRate,
        fixedInterestCents: data.fixedInterestCents, fixedInterestScope: data.fixedInterestScope,
        interestEnabled: data.interestEnabled, reminderEnabled: data.reminderEnabled,
        includeInBalance: data.includeInBalance, payments: []
      });
      var parts = ['总应收 ' + money(st.totalReceivableCents)];
      if (data.interestEnabled) { parts.push('总利息 ' + money(st.totalInterestCents)); }
      if (data.reminderEnabled && st.schedule.length) {
        parts.push('每期约 ' + money(st.schedule[0].dueCents));
        parts.push('最后一期 ' + money(st.schedule[st.schedule.length - 1].dueCents));
        parts.push('最后还款日 ' + st.schedule[st.schedule.length - 1].dueDate);
      }
      box.textContent = parts.join(' · ');
    } catch (e) { box.textContent = ''; }
  }

  /* ---------------- 事件 ---------------- */
  function act(actName, el) {
    var id = el.getAttribute('data-id');
    if (actName === 'nav') { go('#/' + el.getAttribute('data-view')); return; }
    if (actName === 'back') { back(); return; }
    if (actName === 'add-tx') {
      txModalWith({ type: TYPE_EXPENSE, amountCents: 0, category: 'food', note: '', date: todayISO(), id: null });
      return;
    }
    if (actName === 'edit-tx') {
      var editingTx = findTx(id);
      if (editingTx) {
        txModalWith({ type: editingTx.type, amountCents: editingTx.amountCents, category: editingTx.category,
          note: editingTx.note, date: editingTx.date, id: editingTx.id });
      }
      return;
    }
    if (actName === 'tx-type') {
      var type = parseInt(el.getAttribute('data-type'), 10);
      var cat = document.getElementById('m-cat');
      var amountEl = document.getElementById('m-amount');
      var noteEl = document.getElementById('m-note');
      var dateEl = document.getElementById('m-date');
      var amount = amountEl ? amountEl.value : '';
      var note = noteEl ? noteEl.value : '';
      var date = dateEl ? dateEl.value : todayISO();
      closeModal();
      var t = { id: el.getAttribute('data-txid') || null, type: type, amountCents: parseCents(amount) || 0, category: type === TYPE_INCOME ? 'other_income' : 'other', note: note, date: date };
      txModalWith(t);
      return;
    }
    if (actName === 'save-tx') { saveTx(id); return; }
    if (actName === 'delete-tx') { deleteTx(id); return; }
    if (actName === 'add-loan') { go('#/loan/new'); return; }
    if (actName === 'edit-loan') { go('#/loan/edit/' + id); return; }
    if (actName === 'open-loan') { go('#/loan/' + id); return; }
    if (actName === 'save-loan') { saveLoan(id); return; }
    if (actName === 'delete-loan') {
      if (window.confirm('删除这笔借款？还款记录也会一起删除。')) {
        removeItem(state.loans, id); saveState(); toast('已删除借款'); go('#/loans');
      }
      return;
    }
    if (actName === 'add-payment') { paymentModal(id); return; }
    if (actName === 'save-payment') { savePayment(id); return; }
    if (actName === 'del-payment') {
      if (window.confirm('删除这条还款记录？')) {
        var loan = findLoan(id);
        if (loan) { removeItem(loan.payments, el.getAttribute('data-pid')); saveState(); render(); toast('已删除还款记录'); }
      }
      return;
    }
    if (actName === 'month-prev') { ui.billMonth = shiftMonth(ui.billMonth, -1); render(); return; }
    if (actName === 'month-next') { ui.billMonth = shiftMonth(ui.billMonth, 1); render(); return; }
    if (actName === 'loan-filter') { ui.loanFilter = el.getAttribute('data-filter'); render(); return; }
    if (actName === 'edit-budget') { amountModal('每月可用额度', state.settings.monthlyBudgetCents, 'save-budget', 'budget'); return; }
    if (actName === 'edit-opening') { amountModal('初始余额', state.settings.openingBalanceCents, 'save-opening', 'opening'); return; }
    if (actName === 'save-budget') {
      var v = parseCents(document.getElementById('a-amount').value);
      if (v === null) { toast('请输入有效金额'); return; }
      state.settings.monthlyBudgetCents = v; saveState(); closeModal(); render(); toast('已保存额度'); return;
    }
    if (actName === 'save-opening') {
      var raw = document.getElementById('a-amount').value;
      var cents = Math.round((Number(raw) || 0) * 100);
      state.settings.openingBalanceCents = cents; saveState(); closeModal(); render(); toast('已保存初始余额'); return;
    }
    if (actName === 'export') { exportJson(); return; }
    if (actName === 'import') { importEl.click(); return; }
    if (actName === 'sample') {
      if (window.confirm('载入示例数据？将覆盖当前账单和借款（保留额度与初始余额）。')) { loadSample(); }
      return;
    }
    if (actName === 'clear') {
      if (window.confirm('清空所有账单和借款？预算、初始余额和主题会保留。')) {
        state.transactions = []; state.loans = []; saveState(); render(); toast('已清空');
      }
      return;
    }
    if (actName === 'close-modal') { closeModal(); return; }
  }

  function txModalWith(t) {
    var editing = t.id ? findTx(t.id) : null;
    var stateObj = { type: t.type, amountCents: t.amountCents, category: t.category, note: t.note, date: t.date, id: editing ? editing.id : null, source: editing ? editing.source : 'manual' };
    var catKeys = stateObj.type === TYPE_INCOME ? ['salary', 'bonus', 'invest', 'other_income'] : ['food', 'transport', 'shopping', 'home', 'fun', 'health', 'education', 'other'];
    var html = '<h3>' + (editing ? '编辑账单' : '记一笔') + '</h3>';
    html += '<div class="chips" style="margin-bottom:12px">' +
      '<button class="chip ' + (stateObj.type === TYPE_EXPENSE ? 'on' : '') + '" data-act="tx-type" data-type="0" data-txid="' + (stateObj.id || '') + '">支出</button>' +
      '<button class="chip ' + (stateObj.type === TYPE_INCOME ? 'on' : '') + '" data-act="tx-type" data-type="1" data-txid="' + (stateObj.id || '') + '">收入</button></div>';
    html += '<div class="field"><label>金额（元）</label><input id="m-amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" value="' + (stateObj.amountCents ? centsInput(stateObj.amountCents) : '') + '"></div>';
    html += '<div class="field"><label>分类</label><select id="m-cat">' + catKeys.map(function (k) {
      return '<option value="' + k + '"' + (stateObj.category === k ? ' selected' : '') + '>' + catIcon(k) + ' ' + catLabel(k) + '</option>';
    }).join('') + '</select></div>';
    html += '<div class="field"><label>日期</label><input id="m-date" type="date" value="' + esc(stateObj.date) + '"></div>';
    html += '<div class="field"><label>备注（可选）</label><input id="m-note" type="text" maxlength="40" placeholder="例如：午饭" value="' + esc(stateObj.note) + '"></div>';
    html += '<div id="m-error" class="small" style="color:var(--red);margin-bottom:8px"></div>';
    html += '<div class="actions"><button class="btn" data-act="save-tx" data-id="' + (stateObj.id || '') + '">保存</button>' +
      '<button class="btn secondary" data-act="close-modal">取消</button></div>';
    if (editing && editing.source && editing.source !== 'manual') {
      html += '<div class="tiny muted mt10">来源：' + (editing.source === 'wechat' ? '微信自动记账' : editing.source === 'alipay' ? '支付宝自动记账' : esc(editing.source)) + '</div>';
    }
    if (stateObj.id) {
      html += '<div class="actions"><button class="btn danger" data-act="delete-tx" data-id="' + esc(stateObj.id) + '">删除账单</button></div>';
    }
    openModal(html);
  }

  function saveTx(id) {
    var amount = parseCents(document.getElementById('m-amount').value);
    var type = document.querySelector('[data-act="tx-type"].on');
    var typeVal = type ? parseInt(type.getAttribute('data-type'), 10) : TYPE_EXPENSE;
    var category = document.getElementById('m-cat').value;
    var date = document.getElementById('m-date').value || todayISO();
    var note = document.getElementById('m-note').value.trim();
    var errEl = document.getElementById('m-error');
    if (amount === null) { errEl.textContent = '请输入大于 0 的金额'; return; }
    if (!document.getElementById('m-date').value) { errEl.textContent = '请选择日期'; return; }
    var tx = id ? findTx(id) : null;
    if (tx) {
      tx.type = typeVal; tx.amountCents = amount; tx.category = category; tx.date = date; tx.note = note;
    } else {
      state.transactions.push({
        id: uid(), type: typeVal, amountCents: amount, category: category, note: note,
        date: date, createdAt: Date.now(), source: 'manual', autoKey: ''
      });
    }
    saveState(); closeModal(); render(); toast(id ? '已保存修改' : '已记一笔');
  }
  function deleteTx(id) {
    if (window.confirm('删除这条账单？')) { removeItem(state.transactions, id); saveState(); closeModal(); render(); toast('已删除'); }
  }

  function savePayment(loanId) {
    var loan = findLoan(loanId);
    if (!loan) { return; }
    var amount = parseCents(document.getElementById('p-amount').value);
    var date = document.getElementById('p-date').value || todayISO();
    var note = document.getElementById('p-note').value.trim();
    var errEl = document.getElementById('p-error');
    if (amount === null) { errEl.textContent = '请输入大于 0 的金额'; return; }
    if (!document.getElementById('p-date').value) { errEl.textContent = '请选择日期'; return; }
    loan.payments.push({ id: uid(), period: 0, amountCents: amount, principalPartCents: 0, interestPartCents: 0, note: note, date: date });
    saveState(); closeModal(); render(); toast('已记录还款');
  }

  function saveLoan(id) {
    var data = readLoanForm(id);
    var errEl = document.getElementById('form-error');
    if (!data.friend) { errEl.textContent = '请填写好友昵称'; return; }
    if (!data.principalCents) { errEl.textContent = '请输入大于 0 的本金'; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.startDate)) { errEl.textContent = '起借日期格式应为 YYYY-MM-DD'; return; }
    if (data.interestEnabled && data.interestMode === 'RATE' && (data.annualRate < 0 || data.annualRate > 100)) { errEl.textContent = '年利率需在 0–100% 之间'; return; }
    if (data.interestEnabled && data.interestMode === 'FIXED' && data.fixedInterestCents <= 0) { errEl.textContent = '请输入固定利息金额'; return; }
    if (data.reminderEnabled && (data.installmentCount < 1 || data.installmentCount > 60)) { errEl.textContent = '期数需在 1–60 之间'; return; }
    if (data.reminderEnabled && (data.intervalDays < 1 || data.intervalDays > 365)) { errEl.textContent = '还款间隔需在 1–365 天之间'; return; }
    var existing = id ? findLoan(id) : null;
    var loan = existing || {
      id: uid(), createdAt: Date.now(), payments: []
    };
    loan.friend = data.friend;
    loan.note = data.note;
    loan.principalCents = data.principalCents;
    loan.startDate = data.startDate;
    loan.installmentCount = data.installmentCount;
    loan.intervalUnit = data.intervalUnit;
    loan.intervalDays = data.intervalDays;
    loan.method = data.method;
    loan.interestMode = data.interestMode;
    loan.annualRate = data.annualRate;
    loan.fixedInterestCents = data.fixedInterestCents;
    loan.fixedInterestScope = data.fixedInterestScope;
    loan.interestEnabled = data.interestEnabled;
    loan.includeInBalance = data.includeInBalance;
    loan.reminderEnabled = data.reminderEnabled;
    if (!existing) { state.loans.push(loan); }
    saveState();
    if (existing) { go('#/loan/' + loan.id); } else { go('#/loans'); }
    toast('已保存借款');
  }

  function shiftMonth(month, delta) {
    var p = month.split('-');
    var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1 + delta, 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  /* ---------------- 导入 / 导出 ---------------- */
  function exportJson() {
    var text = JSON.stringify(exportObject(), null, 2);
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var name = '余额簿备份_' + todayISO().replace(/-/g, '') + '.json';
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 300);
    toast('已导出 ' + name);
  }
  function importJson(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result));
        if (!data || data.app !== 'BalanceBook') { toast('不是余额簿备份文件'); return; }
        if (!window.confirm('导入会覆盖当前所有账单和借款，继续？')) { return; }
        state = normalize(data);
        saveState(); render(); toast('导入成功');
      } catch (e) { toast('导入失败：文件不是有效 JSON'); }
    };
    reader.onerror = function () { toast('读取文件失败'); };
    reader.readAsText(file, 'utf-8');
  }

  function loadSample() {
    var today = todayISO();
    var samples = [
      { type: TYPE_EXPENSE, amountCents: 2550, category: 'food', note: '午饭', days: 0 },
      { type: TYPE_EXPENSE, amountCents: 660, category: 'transport', note: '地铁', days: -1 },
      { type: TYPE_EXPENSE, amountCents: 12800, category: 'shopping', note: '日用品', days: -3 },
      { type: TYPE_INCOME, amountCents: 500000, category: 'salary', note: '工资', days: -8 },
      { type: TYPE_EXPENSE, amountCents: 8900, category: 'fun', note: '电影', days: -12 },
      { type: TYPE_EXPENSE, amountCents: 3200, category: 'health', note: '感冒药', days: -20 }
    ];
    state.transactions = samples.map(function (s) {
      return {
        id: uid(), type: s.type, amountCents: s.amountCents, category: s.category, note: s.note,
        date: addDays(today, s.days), createdAt: Date.now(), source: 'manual', autoKey: ''
      };
    });
    var loan = {
      id: uid(), friend: '小林', note: '周转', principalCents: 200000, installmentCount: 6,
      intervalUnit: 'DAYS', intervalDays: 30, startDate: addDays(today, -40),
      method: 0, interestMode: 'RATE', annualRate: 3, fixedInterestCents: 0,
      fixedInterestScope: 'TOTAL', interestEnabled: true, includeInBalance: true,
      reminderEnabled: true, createdAt: Date.now(), payments: [
        { id: uid(), period: 0, amountCents: 10000, principalPartCents: 0, interestPartCents: 0, note: '微信转账', date: addDays(today, -10) }
      ]
    };
    var loan2 = {
      id: uid(), friend: '阿哲', note: '', principalCents: 50000, installmentCount: 1,
      intervalUnit: 'DAYS', intervalDays: 30, startDate: addDays(today, -5),
      method: 1, interestMode: 'RATE', annualRate: 0, fixedInterestCents: 0,
      fixedInterestScope: 'TOTAL', interestEnabled: false, includeInBalance: true,
      reminderEnabled: false, createdAt: Date.now(), payments: []
    };
    state.loans = [loan, loan2];
    saveState(); render(); toast('已载入示例数据');
  }

  /* ---------------- 绑定 ---------------- */
  document.addEventListener('click', function (e) {
    var el = e.target;
    while (el && el !== document && !el.getAttribute) { el = el.parentNode; }
    var found = null;
    while (el && el !== document) {
      if (el.getAttribute && el.getAttribute('data-act')) { found = el; break; }
      el = el.parentNode;
    }
    if (!found) { return; }
    var actName = found.getAttribute('data-act');
    if (actName === 'tx-type' || actName === 'save-tx' || actName === 'save-payment' || actName === 'save-loan' ||
        actName === 'save-budget' || actName === 'save-opening' || actName === 'delete-tx' || actName === 'delete-loan' ||
        actName === 'del-payment') {
      e.preventDefault();
    }
    act(actName, found);
  });

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!el || !el.getAttribute) { return; }
    var bind = el.getAttribute('data-bind');
    if (!bind) { return; }
    if (bind === 'interest' || bind === 'reminder') { refreshLoanForm(); }
    if (bind === 'imode') { refreshLoanForm(); }
    if (bind === 'theme') {
      state.settings.theme = el.checked ? 'dark' : 'light';
      saveState();
      document.documentElement.setAttribute('data-theme', state.settings.theme);
      toast(state.settings.theme === 'dark' ? '已切换到深色模式' : '已切换到浅色模式');
    }
    if (bind === 'reminders') {
      state.settings.loanReminders = el.checked;
      saveState();
      toast(el.checked ? '已开启（网页版不发系统通知）' : '已关闭借款提醒');
    }
  });
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!el || !el.id) { return; }
    if (['f-principal', 'f-rate', 'f-fixed', 'f-days', 'f-count', 'f-imode', 'f-scope', 'f-method', 'f-interest', 'f-reminder'].indexOf(el.id) >= 0) {
      updatePreview();
    }
  });
  // imode 是 select，change 时也要刷新显示
  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'f-imode') { refreshLoanForm(); }
  });
  importEl.addEventListener('change', function () {
    if (importEl.files && importEl.files[0]) { importJson(importEl.files[0]); }
    importEl.value = '';
  });
  modalEl.addEventListener('click', function (e) {
    if (e.target === modalEl) { closeModal(); }
  });
  window.addEventListener('hashchange', render);

  /* ---------------- 自检（?selftest=1） ---------------- */
  function runSelfTest() {
    var results = [];
    function ok(name, cond, detail) { results.push((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' · ' + detail : '')); }
    // 等额本息：12 期 8% 年利率，总应收应大于本金，末期后余额归零
    var loan1 = normalizeLoan({ principalCents: 100000, installmentCount: 12, intervalDays: 30, startDate: '2026-01-01', method: 1, interestMode: 'RATE', annualRate: 8 });
    var s1 = loanStats(loan1);
    ok('等额本息总应收大于本金', s1.totalReceivableCents > loan1.principalCents, money(s1.totalReceivableCents));
    ok('等额本息总利息大于 0', s1.totalInterestCents > 0, money(s1.totalInterestCents));
    ok('等额本息未结清时待收等于总应收', s1.outstandingCents === s1.totalReceivableCents);
    // 无息
    var loan2 = normalizeLoan({ principalCents: 120000, installmentCount: 6, intervalDays: 30, startDate: '2026-01-01', interestEnabled: false, annualRate: 12 });
    var s2 = loanStats(loan2);
    ok('关闭利息后总利息为 0', s2.totalInterestCents === 0);
    ok('关闭利息后总应收等于本金', s2.totalReceivableCents === 120000);
    ok('无息分期每期金额为正', s2.schedule[0].dueCents > 0, money(s2.schedule[0].dueCents));
    // 固定总利息 + 等额本息
    var loan3 = normalizeLoan({ principalCents: 100000, installmentCount: 10, intervalDays: 7, startDate: '2026-01-01', method: 1, interestMode: 'FIXED', fixedInterestCents: 6000, fixedInterestScope: 'TOTAL' });
    var s3 = loanStats(loan3);
    ok('固定总利息总应收 = 本金 + 利息', s3.totalReceivableCents === 106000, money(s3.totalReceivableCents));
    ok('固定总利息期数正确', s3.schedule.length === 10);
    // 先息后本
    var loan4 = normalizeLoan({ principalCents: 200000, installmentCount: 6, intervalDays: 30, startDate: '2026-01-01', method: 0, interestMode: 'RATE', annualRate: 0 });
    var s4 = loanStats(loan4);
    ok('零利率先息后本总应收等于本金', s4.totalReceivableCents === 200000);
    // 还款进度
    var loan5 = normalizeLoan({ principalCents: 60000, installmentCount: 6, intervalDays: 30, startDate: '2026-01-01', interestEnabled: false });
    loan5.payments.push(normalizePayment({ amountCents: 20000, date: '2026-02-01' }));
    var s5 = loanStats(loan5);
    ok('部分还款后待收减少', s5.outstandingCents === 40000, money(s5.outstandingCents));
    ok('部分还款覆盖 2 期', s5.paidCount === 2, 'paidCount=' + s5.paidCount);
    // 日期与月份工具
    ok('addMonths 跨年', addMonths('2026-12-31', 1) === '2027-01-31', addMonths('2026-12-31', 1));
    ok('addDays 跨月', addDays('2026-01-30', 3) === '2026-02-02', addDays('2026-01-30', 3));
    // JSON 往返
    var rt = normalize(exportObject());
    ok('JSON 导出再导入账单数一致', rt.transactions.length === state.transactions.length, rt.transactions.length + '/' + state.transactions.length);
    ok('JSON 导出再导入借款数一致', rt.loans.length === state.loans.length, rt.loans.length + '/' + state.loans.length);
    // 金额解析
    ok('解析 1,234.56 元', parseCents('1,234.56') === 123456);
    ok('拒绝 0 元', parseCents('0') === null);
    var pre = document.createElement('pre');
    pre.id = 'selftest';
    pre.style.cssText = 'padding:20px;font-size:13px;white-space:pre-wrap;background:#fff;color:#111;position:fixed;inset:0;z-index:999;overflow:auto';
    pre.textContent = results.join('\n') + '\n\nRESULT: ' + (results.some(function (r) { return r.indexOf('FAIL') === 0; }) ? 'FAIL' : 'PASS') + ' (' + results.length + ' checks)';
    document.body.appendChild(pre);
    document.title = pre.textContent.indexOf('RESULT: PASS') >= 0 ? 'SELFTEST_PASS' : 'SELFTEST_FAIL';
  }

  /* ---------------- 启动 ---------------- */
  // 演示模式：?demo=1 且本地无数据时载入示例数据，方便浏览器里快速预览。
  try {
    if (!window.localStorage.getItem(STORAGE_KEY) && window.location.search.indexOf('demo=1') >= 0) {
      loadSample();
    }
  } catch (e) { /* ignore */ }
  if (!window.location.hash) { window.location.hash = '#/home'; }
  render();
  if (window.location.search.indexOf('selftest=1') >= 0) { runSelfTest(); }
})();
