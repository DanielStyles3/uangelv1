/* U Angel Foods admin — Restock baskets (public.restock_plans, from supabase/growth.sql).
 * Read-only: customers save a basket in the app that comes round every 1, 2 or 4 weeks. Nothing is
 * charged automatically; when it is due the app reminds them and they pay as usual. This page shows
 * who has a basket, what is in it and when it is next due, so the kitchen can plan stock. */
(function () {
  'use strict';
  var A = window.Admin;
  if (!A || !A.registerSection) return;
  var esc = A.escapeHtml;
  var I = A.icons;
  var DAY = 86400000;
  var ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h18l-2 13H5L3 7z"/><path d="M8 7l4-4 4 4"/><path d="M14.5 12.5a3 3 0 1 1-1-2.2"/><path d="M14.5 9.5v3h-3"/></svg>';
  var FILTERS = [['all', 'All'], ['due', 'Due now'], ['week', 'Due in 7 days'], ['active', 'Active'], ['paused', 'Paused']];
  var FREQ = { 7: 'Weekly', 14: 'Every 2 weeks', 30: 'Monthly' };

  var S;

  function errMsg(e) { return (e && (e.message || e.error_description)) || 'Something went wrong'; }
  function nameOf(r) { var p = S.profiles.get(r.user_id); return (p && (p.name || p.email)) || 'Customer'; }
  function items(r) { return Array.isArray(r.items) ? r.items.filter(function (x) { return x && typeof x === 'object'; }) : []; }
  function itemName(x) { return String(x.name || x.title || x.product_name || 'Item'); }
  function itemQty(x) { var n = Number(x.quantity != null ? x.quantity : x.qty); return n > 0 ? n : 1; }
  function freqText(days) { return FREQ[days] || ('Every ' + days + ' days'); }
  /* Days from today (Lagos) to next_date: negative = overdue, 0 = today. */
  function daysUntil(r) {
    if (!r.next_date) return null;
    var a = new Date(String(r.next_date).slice(0, 10) + 'T12:00:00+01:00').getTime();
    var b = new Date(A.lagosDateKey(new Date()) + 'T12:00:00+01:00').getTime();
    return isNaN(a) ? null : Math.round((a - b) / DAY);
  }
  function dueText(r) {
    var d = daysUntil(r);
    if (d == null) return '';
    if (d < 0) return 'Overdue by ' + (-d) + ' day' + (d === -1 ? '' : 's');
    if (d === 0) return 'Due today';
    if (d === 1) return 'Tomorrow';
    return 'In ' + d + ' days';
  }
  function matchesFilter(r) {
    var d = daysUntil(r);
    switch (S.filter) {
      case 'due': return !r.paused && d != null && d <= 0;
      case 'week': return !r.paused && d != null && d <= 7;
      case 'active': return !r.paused;
      case 'paused': return !!r.paused;
      default: return true;
    }
  }
  function matchesSearch(r) {
    if (!S.q) return true;
    var p = S.profiles.get(r.user_id) || {};
    return [nameOf(r), p.email, p.phone, r.name].concat(items(r).map(itemName)).join(' ').toLowerCase().indexOf(S.q) !== -1;
  }

  function rowHtml(r) {
    var p = S.profiles.get(r.user_id) || {};
    var list = items(r);
    var count = list.reduce(function (s, x) { return s + itemQty(x); }, 0);
    var d = daysUntil(r);
    var due = !r.paused && d != null && d <= 0;
    var names = list.map(function (x) { return itemQty(x) + '× ' + itemName(x); });
    var wa = p.phone ? A.waLink(p.phone) : '';
    return '<tr' + (due ? ' style="background:#FFF8F4"' : '') + '>' +
      '<td class="tc-main"><div class="cell-main">' + esc(nameOf(r)) + '</div><div class="cell-sub">' + esc([p.phone, p.email !== nameOf(r) ? p.email : ''].filter(Boolean).join(' · ')) + '</div>' +
        (p.phone ? '<div class="row" style="margin-top:6px;gap:6px"><a class="btn btn-ghost btn-sm" href="' + esc(A.telLink(p.phone)) + '">' + I.phone + 'Call</a>' +
          (wa ? '<a class="btn btn-ghost btn-sm" href="' + esc(wa) + '" target="_blank" rel="noopener">' + I.whatsapp + 'WhatsApp</a>' : '') + '</div>' : '') + '</td>' +
      '<td class="tc-line"><div class="cell-main">' + esc(r.name || 'Restock basket') + '</div><div class="cell-sub">' +
        (list.length ? count + ' item' + (count === 1 ? '' : 's') + ': ' + esc(names.join(', ')) : 'No items') + '</div></td>' +
      '<td class="tc-inline nowrap">' + esc(freqText(r.frequency_days)) + '</td>' +
      '<td class="tc-inline nowrap"><div' + (due ? ' class="strong" style="color:var(--red)"' : '') + '>' + esc(A.formatDate(r.next_date)) + '</div>' +
        '<div class="cell-sub">' + esc(r.paused ? 'Not running' : dueText(r)) + '</div></td>' +
      '<td class="tc-badge">' + (r.paused ? A.badge('neutral', 'Paused')
        : due ? A.badge('warn', d === 0 ? 'Due today' : 'Overdue')
        : A.badge('success', 'Active')) +
        (r.last_ordered_at ? '<div class="cell-sub" style="margin-top:4px">Last ordered ' + esc(A.formatDate(r.last_ordered_at)) + '</div>' : '') + '</td></tr>';
  }

  function chipsHtml() {
    return FILTERS.map(function (f) {
      var prev = S.filter; S.filter = f[0];
      var n = S.rows.filter(matchesFilter).length;
      S.filter = prev;
      return '<button type="button" class="chip" data-filter="' + f[0] + '" aria-pressed="' + (S.filter === f[0]) + '">' + esc(f[1]) + ' <span class="count">' + n + '</span></button>';
    }).join('');
  }

  function draw() {
    S.el.querySelector('[data-chips]').innerHTML = chipsHtml();
    var box = S.el.querySelector('[data-table]');
    var list = S.rows.filter(function (r) { return matchesFilter(r) && matchesSearch(r); });
    var dueN = S.rows.filter(function (r) { var d = daysUntil(r); return !r.paused && d != null && d <= 0; }).length;
    S.el.querySelector('[data-sub]').textContent = S.rows.length + ' basket' + (S.rows.length === 1 ? '' : 's') +
      (dueN ? ' · ' + dueN + ' due today or overdue' : '') + '. Read-only: customers manage their baskets in the app.';
    if (!list.length) {
      box.innerHTML = S.rows.length
        ? A.emptyState('No matching baskets', 'Try a different search or filter.', I.search)
        : A.emptyState('No restock baskets yet', 'When customers save a basket that comes round every week, 2 weeks or month, it appears here.', I.bag);
      return;
    }
    box.innerHTML = '<div class="table-wrap"><table class="table table-cards"><thead><tr>' +
        '<th>Customer</th><th>Basket</th><th>How often</th><th>Next date</th><th>Status</th>' +
      '</tr></thead><tbody>' + list.map(rowHtml).join('') + '</tbody></table></div>' +
      '<div class="table-foot"><span>Showing ' + A.formatNumber(list.length) + ' of ' + A.formatNumber(S.rows.length) + '</span></div>';
  }

  async function load() {
    var box = S.el.querySelector('[data-table]');
    box.innerHTML = '<div style="padding:16px">' + A.skeletonBlocks(4, 'line') + '</div>';
    var res = await A.sb.from('restock_plans').select('*').order('next_date', { ascending: true }).limit(1000);
    if (!S.el.isConnected) return;
    if (res.error) {
      var msg = errMsg(res.error);
      box.innerHTML = '';
      box.appendChild(A.errorState(/restock_plans|does not exist|schema cache|42P01/i.test(msg + ' ' + (res.error.code || ''))
        ? 'Restock baskets need supabase/growth.sql. Run it in the Supabase SQL Editor, then refresh.'
        : A.errMessage(res.error), load));
      return;
    }
    S.rows = (res.data || []).slice().sort(function (a, b) {
      return String(a.next_date || '9999').localeCompare(String(b.next_date || '9999')) || (a.paused ? 1 : 0) - (b.paused ? 1 : 0);
    });
    var map = await A.fetchProfiles(S.rows.map(function (r) { return r.user_id; })).catch(function () { return new Map(); });
    if (!S.el.isConnected) return;
    map.forEach(function (v, k) { S.profiles.set(k, v); });
    S.loaded = true;
    draw();
  }

  async function render(el) {
    S = { el: el, rows: [], profiles: new Map(), filter: 'all', q: '', loaded: false };
    el.innerHTML =
      '<div class="page-head"><div><h1>Restock baskets</h1><p data-sub>Baskets customers have set to come round every week, 2 weeks or month.</p></div>' +
        '<div class="actions"><button type="button" class="btn btn-ghost btn-sm" data-reload>' + I.refresh + 'Refresh</button></div></div>' +
      '<p class="pp-note">Nothing is charged automatically. On the next date the app reminds the customer and loads the basket into their cart; they pay as usual and the order shows under Orders.</p>' +
      '<div class="toolbar"><label class="search"><span class="sr-only">Search baskets</span>' + I.search +
        '<input class="input" type="search" data-search placeholder="Customer, phone, basket or item" autocomplete="off"></label></div>' +
      '<div class="toolbar"><div class="chips" role="group" aria-label="Filter baskets" data-chips></div></div>' +
      '<div class="card flush" data-table></div>';

    el.querySelector('[data-search]').addEventListener('input', A.debounce(function (e) { S.q = e.target.value.trim().toLowerCase(); if (S.loaded) draw(); }, 150));
    el.querySelector('[data-chips]').addEventListener('click', function (e) {
      var b = e.target.closest('[data-filter]');
      if (!b || !S.loaded) return;
      S.filter = b.getAttribute('data-filter');
      draw();
    });
    el.querySelector('[data-reload]').addEventListener('click', load);
    await load();
  }

  A.registerSection({ id: 'restock', label: 'Restock', icon: ICON, order: 6.5, render: render });
})();
