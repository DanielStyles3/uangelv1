/* U Angel Foods admin — Payments received outside the app (public.offline_payments, from
 * supabase/hide-and-payments.sql). Bank transfers straight into the account, cash and POS:
 * the admin records them here so they show with sales. Linking one to an unpaid order marks
 * that order as paid (admin_record_payment). Also exposes Admin.openRecordPayment(opts) for
 * the Orders and Requests detail panels. Styles: css/manage.css (cu-, pp-) and admin.css. */
(function () {
  'use strict';
  var A = window.Admin;
  if (!A || !A.registerSection) return;
  var esc = A.escapeHtml;
  var I = A.icons;
  var METHODS = [['bank_transfer', 'Bank transfer'], ['cash', 'Cash'], ['pos', 'POS'], ['other', 'Other']];
  var METHOD_LABEL = { bank_transfer: 'Bank transfer', cash: 'Cash', pos: 'POS', other: 'Other' };
  var PERIODS = [['all', 'Any time'], ['month', 'This month'], ['lastmonth', 'Last month'], ['30d', 'Last 30 days'], ['custom', 'Pick dates…']];
  var IMG_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  var NEED_SQL = 'Payments need supabase/hide-and-payments.sql. Run it in the Supabase SQL Editor, then refresh.';

  var S;

  /* ---------------- Helpers ---------------- */

  function errMsg(e) { return (e && (e.message || e.error_description)) || 'Something went wrong'; }
  function isMissing(e) {
    var m = errMsg(e) + ' ' + ((e && (e.code || '')) || '') + ' ' + ((e && (e.details || e.hint)) || '');
    return /offline_payments|admin_record_payment|paid_offline|does not exist|schema cache|42P01|PGRST202|PGRST205/i.test(m);
  }
  function plural(n, one, many) { return A.formatNumber(n) + ' ' + (n === 1 ? one : (many || one + 's')); }
  function orderNo(id) { return '#' + A.shortId(id); }
  function methodLabel(m) { return METHOD_LABEL[m] || A.statusLabel(m); }
  function parseAmount(v) {
    var s = String(v == null ? '' : v).replace(/[,\s₦]/g, '');
    if (!s) return null;
    var n = Number(s);
    return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }
  function cleanTerm(t) { return String(t || '').replace(/[,()"\\*%]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function uuidFromHex(hex) {
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20, 32);
  }
  function profName(p) { return (p && (p.name || p.email || p.phone)) || ''; }
  function monthKey(offset) {
    var k = A.lagosDateKey(new Date()), y = Number(k.slice(0, 4)), m = Number(k.slice(5, 7)) - 1 + (offset || 0);
    while (m < 0) { m += 12; y--; }
    while (m > 11) { m -= 12; y++; }
    return y + '-' + (m < 9 ? '0' : '') + (m + 1);
  }
  function chunks(list, size) { var out = []; for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; }

  /** Fetch rows of `table` whose id is in ids (chunked). Returns Map id → row; failures → empty. */
  async function fetchByIds(table, cols, ids) {
    var map = new Map();
    var uniq = Array.from(new Set((ids || []).filter(Boolean)));
    await Promise.all(chunks(uniq, 100).map(function (c) {
      return A.sb.from(table).select(cols).in('id', c).then(function (res) {
        if (!res.error) (res.data || []).forEach(function (r) { map.set(r.id, r); });
      }, function () {});
    }));
    return map;
  }

  /* ---------------- Page ---------------- */

  function customerOf(r) { return r.customer_id ? S.profiles.get(r.customer_id) : null; }

  function inPeriod(r) {
    var d = String(r.received_on || '').slice(0, 10);
    switch (S.period) {
      case 'month': return d.slice(0, 7) === monthKey(0);
      case 'lastmonth': return d.slice(0, 7) === monthKey(-1);
      case '30d': return d >= A.lagosDateKey(A.startOfLagosDay(-29));
      case 'custom': return (!S.from || d >= S.from) && (!S.to || d <= S.to);
      default: return true;
    }
  }
  function matchesSearch(r) {
    if (!S.q) return true;
    var p = customerOf(r) || {};
    var q = r.request_id ? S.requests.get(r.request_id) : null;
    return [r.payer_name, r.reference, r.note, p.name, p.email, p.phone,
      r.order_id ? orderNo(r.order_id) : '', q ? (q.full_name || '') + ' ' + (q.event_type || '') : '']
      .join(' ').toLowerCase().indexOf(S.q) !== -1;
  }
  function filtered(ignoreMethod) {
    return S.rows.filter(function (r) {
      return (ignoreMethod || S.method === 'all' || r.method === S.method) && inPeriod(r) && matchesSearch(r);
    });
  }
  function sum(list) { return list.reduce(function (s, r) { return s + (Number(r.amount) || 0); }, 0); }

  function tilesHtml() {
    var mk = monthKey(0), d30 = A.lagosDateKey(A.startOfLagosDay(-29));
    var month = S.rows.filter(function (r) { return String(r.received_on || '').slice(0, 7) === mk; });
    var last30 = S.rows.filter(function (r) { return String(r.received_on || '').slice(0, 10) >= d30; });
    var unlinked = month.filter(function (r) { return !r.order_id; });
    function tile(label, v, sub) { return '<div class="card cu-tile"><span>' + esc(label) + '</span><b>' + esc(v) + '</b><small>' + esc(sub) + '</small></div>'; }
    return tile('Received this month', A.formatNaira(sum(month)), plural(month.length, 'payment') + (unlinked.length ? ' · ' + A.formatNaira(sum(unlinked)) + ' not linked to an order' : '')) +
      tile('Last 30 days', A.formatNaira(sum(last30)), plural(last30.length, 'payment')) +
      tile('All time', A.formatNaira(sum(S.rows)), 'Since you started recording') +
      tile('Payments recorded', A.formatNumber(S.rows.length), S.rows.filter(function (r) { return r.order_id; }).length + ' linked to an order');
  }

  function chipsHtml() {
    var base = filtered(true);
    return [['all', 'All']].concat(METHODS).map(function (m) {
      var n = m[0] === 'all' ? base.length : base.filter(function (r) { return r.method === m[0]; }).length;
      return '<button type="button" class="chip" data-method="' + m[0] + '" aria-pressed="' + (S.method === m[0]) + '">' + esc(m[1]) + ' <span class="count">' + n + '</span></button>';
    }).join('');
  }

  function linkHtml(r) {
    if (r.order_id) {
      var o = S.orders.get(r.order_id);
      return '<a href="#/orders?order=' + encodeURIComponent(r.order_id) + '" class="strong mono" title="Open this order">Order ' + esc(orderNo(r.order_id)) + '</a>' +
        (o ? '<div class="cell-sub">' + esc(A.formatNaira(o.total)) + ' · ' + esc(A.statusLabel(o.payment_status)) + (o.paid_offline ? ' outside the app' : '') + '</div>' : '');
    }
    if (r.request_id) {
      var q = S.requests.get(r.request_id);
      return '<a href="#/requests?request=' + encodeURIComponent(r.request_id) + '" class="strong" title="Open this request">' + esc(q ? (q.event_type || q.service || 'Request') : 'Request') + '</a>' +
        (q ? '<div class="cell-sub">' + esc([q.full_name, q.quote_amount != null ? 'Quote ' + A.formatNaira(q.quote_amount) : ''].filter(Boolean).join(' · ')) + '</div>' : '');
    }
    return '<span class="muted">—</span>';
  }

  function rowHtml(r) {
    var p = customerOf(r);
    var by = r.recorded_by ? S.profiles.get(r.recorded_by) : null;
    var cust = p ? profName(p) : '';
    var main = r.payer_name || cust || 'Unknown payer';
    var sub = [r.payer_name && cust && cust !== r.payer_name ? 'Customer: ' + cust : '', p && p.phone].filter(Boolean).join(' · ');
    return '<tr data-id="' + esc(r.id) + '">' +
      '<td class="tc-date nowrap">' + esc(A.formatDate(r.received_on)) + '<div class="cell-sub">Added ' + esc(A.timeAgo(r.created_at)) + '</div></td>' +
      '<td class="num strong tc-total nowrap">' + esc(A.formatNaira(r.amount)) + '</td>' +
      '<td class="tc-badge nowrap">' + A.badge(r.method === 'bank_transfer' ? 'info' : r.method === 'cash' ? 'success' : r.method === 'pos' ? 'confirmed' : 'neutral', methodLabel(r.method)) + '</td>' +
      '<td class="tc-main"><div class="cell-main">' + esc(main) + '</div>' +
        (sub ? '<div class="cell-sub">' + esc(sub) + '</div>' : '') + '</td>' +
      '<td class="tc-line">' + linkHtml(r) + '</td>' +
      '<td class="tc-line">' + (r.reference ? '<div class="mono small" style="word-break:break-all">' + esc(r.reference) + '</div>' : '') +
        (r.note ? '<div class="cell-sub" style="white-space:pre-wrap">' + esc(r.note) + '</div>' : '') + (!r.reference && !r.note ? '<span class="muted">—</span>' : '') + '</td>' +
      '<td class="tc-inline">' + (r.proof_url
        ? '<a href="' + esc(r.proof_url) + '" target="_blank" rel="noopener" title="Open proof of payment"><img src="' + esc(r.proof_url) + '" alt="Proof of payment" loading="lazy" style="width:44px;height:44px;object-fit:cover;border-radius:8px;display:block"></a>'
        : '<span class="muted small">No proof</span>') + '</td>' +
      '<td class="tc-inline small">' + esc(profName(by) || '—') + '</td>' +
      '<td class="tc-inline nowrap"><div class="row" style="gap:6px;flex-wrap:nowrap">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-edit="' + esc(r.id) + '" aria-label="Edit payment of ' + esc(A.formatNaira(r.amount)) + '">' + I.edit + 'Edit</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-del="' + esc(r.id) + '" style="color:var(--red)" aria-label="Delete payment of ' + esc(A.formatNaira(r.amount)) + '">' + I.trash + '</button></div></td>' +
      '</tr>';
  }

  function draw() {
    if (!S || !S.el.isConnected) return;
    S.el.querySelector('[data-tiles]').innerHTML = tilesHtml();
    S.el.querySelector('[data-chips]').innerHTML = chipsHtml();
    var list = filtered(false);
    var box = S.el.querySelector('[data-table]');
    if (!list.length) {
      box.innerHTML = S.rows.length
        ? A.emptyState('No matching payments', 'Try a different search, method or date.', I.search)
        : A.emptyState('No payments recorded yet', 'When a customer pays by transfer to the account, in cash or by POS, tap “Record payment”.', I.money);
      return;
    }
    box.innerHTML = '<div class="table-wrap"><table class="table table-cards"><thead><tr>' +
        '<th>Date</th><th class="num">Amount</th><th>Method</th><th>Payer / customer</th><th>Linked to</th><th>Reference / note</th><th>Proof</th><th>Recorded by</th><th><span class="sr-only">Actions</span></th>' +
      '</tr></thead><tbody>' + list.map(rowHtml).join('') + '</tbody></table></div>' +
      '<div class="table-foot"><span>Showing ' + A.formatNumber(list.length) + ' of ' + A.formatNumber(S.rows.length) + ' · ' + esc(A.formatNaira(sum(list))) + '</span></div>';
  }

  async function load() {
    var box = S.el.querySelector('[data-table]');
    box.innerHTML = '<div style="padding:16px">' + A.skeletonBlocks(4, 'line') + '</div>';
    var res = await A.sb.from('offline_payments').select('*')
      .order('received_on', { ascending: false }).order('created_at', { ascending: false }).limit(5000);
    if (!S.el.isConnected) return;
    if (res.error) {
      S.missing = isMissing(res.error);
      box.innerHTML = '';
      S.el.querySelector('[data-tiles]').innerHTML = '';
      box.appendChild(A.errorState(S.missing ? NEED_SQL : A.errMessage(res.error), load));
      return;
    }
    S.missing = false;
    S.rows = res.data || [];
    var ids = [];
    S.rows.forEach(function (r) { ids.push(r.customer_id, r.recorded_by); });
    var extra = await Promise.all([
      A.fetchProfiles(ids).catch(function () { return new Map(); }),
      fetchByIds('orders', 'id, total, payment_status, status, paid_offline', S.rows.map(function (r) { return r.order_id; }))
        .then(function (m) { return m.size ? m : fetchByIds('orders', 'id, total, payment_status, status', S.rows.map(function (r) { return r.order_id; })); }),
      fetchByIds('service_requests', 'id, full_name, event_type, service, quote_amount', S.rows.map(function (r) { return r.request_id; }))
    ]);
    if (!S.el.isConnected) return;
    S.profiles = extra[0]; S.orders = extra[1]; S.requests = extra[2];
    S.loaded = true;
    draw();
  }

  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",;\r\n]|^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /** The payments in view as a UTF-8 CSV (with BOM so Excel reads ₦ and accents correctly). */
  function exportCsv() {
    var list = filtered(false);
    if (!list.length) { A.toast('Nothing to export with these filters.', 'error'); return; }
    var head = ['received_on', 'amount', 'method', 'payer_name', 'customer', 'customer_email', 'customer_phone', 'order', 'request', 'reference', 'note', 'proof_url', 'recorded_by', 'created_at'];
    var lines = [head.join(',')].concat(list.map(function (r) {
      var p = customerOf(r) || {}, by = r.recorded_by ? S.profiles.get(r.recorded_by) : null, q = r.request_id ? S.requests.get(r.request_id) : null;
      return [String(r.received_on || '').slice(0, 10), Number(r.amount) || 0, methodLabel(r.method), r.payer_name || '', p.name || '', p.email || '', p.phone || '',
        r.order_id ? orderNo(r.order_id) : '', q ? [q.event_type || q.service, q.full_name].filter(Boolean).join(' – ') : (r.request_id ? r.request_id : ''),
        r.reference || '', r.note || '', r.proof_url || '', profName(by), r.created_at ? A.formatDateTime(r.created_at) : ''].map(csvCell).join(',');
    }));
    var blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'u-angel-payments-' + A.lagosDateKey() + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    A.toast('Exported ' + plural(list.length, 'payment') + '.', 'success');
  }

  async function removePayment(r) {
    var ok = await A.confirm('Delete the ' + A.formatNaira(r.amount) + ' payment from ' + (r.received_on ? A.formatDate(r.received_on) : 'this date') + '?' +
      (r.order_id ? '\n\nThis does NOT mark order ' + orderNo(r.order_id) + ' as unpaid again. It stays paid.' : '') + '\n\nThis can’t be undone.',
      { danger: true, title: 'Delete this payment?', confirmLabel: 'Delete payment' });
    if (!ok) return;
    var res = await A.sb.from('offline_payments').delete().eq('id', r.id);
    if (res.error) { A.toast('Couldn’t delete: ' + A.errMessage(res.error), 'error'); return; }
    S.rows = S.rows.filter(function (x) { return x.id !== r.id; });
    A.toast('Payment deleted', 'success');
    draw();
  }

  async function render(el) {
    S = { el: el, rows: [], profiles: new Map(), orders: new Map(), requests: new Map(), method: 'all', period: 'all', from: '', to: '', q: '', loaded: false, missing: false };
    el.innerHTML =
      '<div class="page-head"><div><h1>Payments received</h1><p>Money paid straight into the bank account, in cash or by POS. Record it here so it shows with your sales. Linking it to an unpaid order marks that order as paid.</p></div>' +
        '<div class="actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-export>' + I.upload + 'Export CSV</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-reload>' + I.refresh + 'Refresh</button>' +
          '<button type="button" class="btn btn-primary" data-record>' + I.plus + 'Record payment</button></div></div>' +
      '<div class="cu-tiles" data-tiles>' + A.skeletonBlocks(4, 'stat-sk') + '</div>' +
      '<div class="toolbar"><label class="search"><span class="sr-only">Search payments</span>' + I.search +
          '<input class="input" type="search" data-search placeholder="Payer, customer, reference or note" autocomplete="off"></label>' +
        '<select class="select" data-period aria-label="When received">' + PERIODS.map(function (p) { return '<option value="' + p[0] + '">' + esc(p[1]) + '</option>'; }).join('') + '</select>' +
        '<span class="row" data-range hidden><label class="sr-only" for="pay-from">From</label><input id="pay-from" class="input" type="date" data-from style="width:auto">' +
          '<span class="muted small">to</span><label class="sr-only" for="pay-to">To</label><input id="pay-to" class="input" type="date" data-to style="width:auto"></span></div>' +
      '<div class="toolbar"><div class="chips" role="group" aria-label="Filter by method" data-chips></div></div>' +
      '<div class="card flush" data-table></div>';

    el.querySelector('[data-search]').addEventListener('input', A.debounce(function (e) { S.q = e.target.value.trim().toLowerCase(); if (S.loaded) draw(); }, 150));
    el.querySelector('[data-period]').addEventListener('change', function (e) {
      S.period = e.target.value;
      el.querySelector('[data-range]').hidden = S.period !== 'custom';
      if (S.loaded) draw();
    });
    el.querySelector('[data-from]').addEventListener('change', function (e) { S.from = e.target.value; if (S.loaded) draw(); });
    el.querySelector('[data-to]').addEventListener('change', function (e) { S.to = e.target.value; if (S.loaded) draw(); });
    el.querySelector('[data-chips]').addEventListener('click', function (e) {
      var b = e.target.closest('[data-method]');
      if (!b || !S.loaded) return;
      S.method = b.getAttribute('data-method');
      draw();
    });
    el.querySelector('[data-reload]').addEventListener('click', load);
    el.querySelector('[data-export]').addEventListener('click', function () { if (S.loaded) exportCsv(); });
    el.querySelector('[data-record]').addEventListener('click', function () {
      openRecordPayment({ onSaved: function () { if (S && S.el.isConnected) load(); } });
    });
    el.querySelector('[data-table]').addEventListener('click', function (e) {
      var b = e.target.closest('[data-edit], [data-del]');
      if (!b) return;
      var id = b.getAttribute('data-edit') || b.getAttribute('data-del');
      var r = S.rows.find(function (x) { return x.id === id; });
      if (!r) return;
      if (b.hasAttribute('data-del')) removePayment(r);
      else openRecordPayment({ payment: r, onSaved: function () { if (S && S.el.isConnected) load(); } });
    });
    await load();
  }

  /* ---------------- Record / edit payment (also used by Orders and Requests) ---------------- */

  /**
   * opts: { order (object or id), customer (user id), amount, request (object or id), payer (name),
   *         payment (an existing offline_payments row = edit), onSaved() }
   */
  function openRecordPayment(opts) {
    opts = opts || {};
    var editing = opts.payment || null;
    var uid = 'rp' + Math.random().toString(36).slice(2, 8);
    var st = {
      customerId: editing ? editing.customer_id : (opts.customer || (opts.order && opts.order.user_id) || (opts.request && opts.request.user_id) || null),
      customer: null,
      linkKind: editing ? (editing.order_id ? 'order' : editing.request_id ? 'request' : 'none') : (opts.order ? 'order' : opts.request ? 'request' : 'none'),
      order: editing ? (editing.order_id ? { id: editing.order_id } : null) : (opts.order ? (typeof opts.order === 'object' ? opts.order : { id: opts.order }) : null),
      request: editing ? (editing.request_id ? { id: editing.request_id } : null) : (opts.request ? (typeof opts.request === 'object' ? opts.request : { id: opts.request }) : null),
      unpaid: null, requests: null, markPaid: true, markTouched: false,
      file: null, upload: null, objUrl: null, proofUrl: editing ? editing.proof_url : null
    };
    var preAmount = editing ? editing.amount : opts.amount;

    var form = document.createElement('form');
    form.className = 'cg-form';
    form.noValidate = true;
    form.innerHTML =
      '<div class="form-grid">' +
        '<div class="field"><label for="' + uid + '-amt">Amount received <span class="cg-req" aria-hidden="true">*</span></label>' +
          '<div class="pp-money"><span aria-hidden="true">₦</span><input id="' + uid + '-amt" name="amount" class="input" inputmode="decimal" autocomplete="off" placeholder="e.g. 45000" required value="' +
            (preAmount != null && Number(preAmount) > 0 ? esc(String(Number(preAmount))) : '') + '"></div>' +
          '<span class="cg-err" data-err="amount" role="alert"></span></div>' +
        '<div class="field"><label for="' + uid + '-date">Date received</label>' +
          '<input id="' + uid + '-date" name="received_on" class="input" type="date" max="' + esc(A.lagosDateKey()) + '" value="' + esc(editing ? String(editing.received_on || '').slice(0, 10) : A.lagosDateKey()) + '"></div>' +
        '<div class="field"><label for="' + uid + '-method">Method</label>' +
          '<select id="' + uid + '-method" name="method" class="select">' + METHODS.map(function (m) {
            return '<option value="' + m[0] + '"' + ((editing ? editing.method : 'bank_transfer') === m[0] ? ' selected' : '') + '>' + esc(m[1]) + '</option>';
          }).join('') + '</select></div>' +
        '<div class="field"><label for="' + uid + '-payer">Payer name <span class="cg-opt">(as on the bank alert)</span></label>' +
          '<input id="' + uid + '-payer" name="payer_name" class="input" maxlength="120" autocomplete="off" value="' + esc(editing ? (editing.payer_name || '') : (opts.payer || '')) + '"></div>' +
      '</div>' +
      '<div class="field"><span class="cg-lbl">Customer <span class="cg-opt">(optional)</span></span><div data-cust></div></div>' +
      '<div class="field"><span class="cg-lbl">Link to <span class="cg-opt">(optional)</span></span><div data-link></div></div>' +
      '<div data-mark></div>' +
      '<div class="form-grid">' +
        '<div class="field"><label for="' + uid + '-ref">Reference <span class="cg-opt">(optional)</span></label>' +
          '<input id="' + uid + '-ref" name="reference" class="input" maxlength="120" autocomplete="off" placeholder="e.g. bank transaction ID" value="' + esc(editing ? (editing.reference || '') : '') + '"></div>' +
        '<div class="field"><span class="cg-lbl">Proof <span class="cg-opt">(photo or screenshot, optional)</span></span><div class="row" data-proof></div>' +
          '<input type="file" id="' + uid + '-file" class="cg-file" accept="image/jpeg,image/png,image/webp" data-proof-file></div>' +
      '</div>' +
      '<div class="field"><label for="' + uid + '-note">Note <span class="cg-opt">(optional)</span></label>' +
        '<textarea id="' + uid + '-note" name="note" class="textarea" rows="2" maxlength="500">' + esc(editing ? (editing.note || '') : '') + '</textarea></div>' +
      '<div class="alert alert-error" data-form-err role="alert" hidden></div>' +
      '<button type="submit" hidden aria-hidden="true" tabindex="-1"></button>';

    var $ = function (s) { return form.querySelector(s); };
    var amountIn = $('[name="amount"]');

    /* --- Customer picker --- */
    var searchSeq = 0;
    function paintCustomer() {
      var box = $('[data-cust]');
      if (editing) {
        box.innerHTML = '<p class="cg-help" style="margin:0">' + esc(st.customer ? profName(st.customer) + (st.customer.phone ? ' · ' + st.customer.phone : '') : st.customerId ? 'Customer' : 'No customer linked') + '</p>';
        return;
      }
      if (st.customerId) {
        var p = st.customer;
        box.innerHTML = '<div class="row"><span class="chip" style="cursor:default">' + I.user + esc(p ? profName(p) : 'Loading…') +
          (p && p.phone ? ' <span class="count">' + esc(p.phone) + '</span>' : '') + '</span>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-cust-clear>Change</button></div>';
        return;
      }
      box.innerHTML = '<label class="search"><span class="sr-only">Find a customer</span>' + I.search +
          '<input class="input" type="search" data-cust-q placeholder="Search by name, phone or email" autocomplete="off"></label>' +
        '<div data-cust-results class="stack" style="gap:6px;margin-top:6px"></div>';
      var q = $('[data-cust-q]');
      q.addEventListener('input', A.debounce(function () { searchCustomers(q.value); }, 250));
      q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); searchCustomers(q.value); } });
    }
    async function searchCustomers(term) {
      var t = cleanTerm(term), seq = ++searchSeq;
      var out = $('[data-cust-results]');
      if (!out) return;
      if (t.length < 2) { out.innerHTML = ''; return; }
      out.innerHTML = '<p class="cg-help" style="margin:0">Searching…</p>';
      var like = '"*' + t + '*"';
      var res = await A.sb.from('profiles').select('id, name, email, phone')
        .or('name.ilike.' + like + ',email.ilike.' + like + ',phone.ilike.' + like).limit(8);
      if (seq !== searchSeq || !out.isConnected) return;
      if (res.error) { out.innerHTML = '<p class="cg-err">' + esc(A.errMessage(res.error)) + '</p>'; return; }
      var list = res.data || [];
      out.innerHTML = list.length ? list.map(function (p) {
        return '<button type="button" class="btn btn-ghost btn-sm" data-pick-cust="' + esc(p.id) + '" style="justify-content:flex-start;text-align:left">' +
          esc(profName(p)) + ' <span class="muted small">' + esc([p.phone, p.email !== p.name ? p.email : ''].filter(Boolean).join(' · ')) + '</span></button>';
      }).join('') : '<p class="cg-help" style="margin:0">No customers found.</p>';
      out._list = list;
    }
    function setCustomer(p) {
      st.customerId = p ? p.id : null;
      st.customer = p || null;
      st.unpaid = null; st.requests = null;
      if (st.order && st.order.user_id && st.customerId && st.order.user_id !== st.customerId) st.order = null;
      if (st.request && st.request.user_id && st.customerId && st.request.user_id !== st.customerId) st.request = null;
      if (p && !$('[name="payer_name"]').value.trim() && p.name) $('[name="payer_name"]').value = p.name;
      paintCustomer();
      paintLink();
      if (st.customerId) loadCustomerLinks();
    }
    async function loadCustomer() {
      if (!st.customerId) return;
      var m = await A.fetchProfiles([st.customerId]).catch(function () { return new Map(); });
      st.customer = m.get(st.customerId) || { id: st.customerId, name: 'Customer' };
      if (form.isConnected) paintCustomer();
    }
    async function loadCustomerLinks() {
      var id = st.customerId;
      if (!id || editing) return;
      var res = await Promise.all([
        A.sb.from('orders').select('id, total, payment_status, status, created_at, user_id').eq('user_id', id)
          .neq('payment_status', 'paid').neq('status', 'cancelled').order('created_at', { ascending: false }).limit(20),
        A.sb.from('service_requests').select('id, full_name, event_type, service, quote_amount, status, created_at, user_id').eq('user_id', id)
          .neq('status', 'cancelled').order('created_at', { ascending: false }).limit(20)
      ]);
      if (id !== st.customerId) return;
      st.unpaid = res[0].error ? [] : (res[0].data || []);
      st.requests = res[1].error ? [] : (res[1].data || []);
      if (form.isConnected) paintLink();
    }

    /* --- Link to an order or a request --- */
    function orderLine(o) {
      return orderNo(o.id) + (o.total != null ? ' · ' + A.formatNaira(o.total) : '') + (o.created_at ? ' · ' + A.formatDate(o.created_at) : '') +
        (o.payment_status ? ' · ' + A.statusLabel(o.payment_status) : '');
    }
    function requestLine(q) {
      return (q.event_type || q.service || 'Request') + (q.full_name ? ' · ' + q.full_name : '') + (q.quote_amount != null ? ' · quote ' + A.formatNaira(q.quote_amount) : '');
    }
    function paintLink() {
      var box = $('[data-link]');
      if (editing) {
        box.innerHTML = '<p class="cg-help" style="margin:0">' + (st.order ? 'Order ' + esc(orderNo(st.order.id)) : st.request ? 'Request: ' + esc(st.request.full_name ? requestLine(st.request) : 'linked request') : 'Not linked') +
          '. To link it differently, delete this payment and record it again.</p>';
        paintMark();
        return;
      }
      var seg = [['none', 'Nothing'], ['order', 'An order'], ['request', 'A request (quote)']].map(function (k) {
        var on = st.linkKind === k[0];
        return '<button type="button" class="chip" data-link-kind="' + k[0] + '" aria-pressed="' + on + '">' + esc(k[1]) + '</button>';
      }).join('');
      var inner = '';
      if (st.linkKind === 'order') {
        if (st.order) {
          inner = '<div class="row"><span class="chip" style="cursor:default">' + esc(orderLine(st.order)) + '</span>' +
            (opts.order ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-unlink>Change</button>') + '</div>';
        } else {
          inner = (st.customerId
              ? (st.unpaid === null ? '<p class="cg-help" style="margin:0">Loading their unpaid orders…</p>'
                : st.unpaid.length ? '<span class="cg-help">Their unpaid orders:</span><div class="stack" style="gap:6px">' + st.unpaid.map(function (o) {
                    return '<button type="button" class="btn btn-ghost btn-sm" data-pick-order="' + esc(o.id) + '" style="justify-content:flex-start">' + esc(orderLine(o)) + '</button>';
                  }).join('') + '</div>'
                : '<p class="cg-help" style="margin:0">This customer has no unpaid orders.</p>')
              : '<p class="cg-help" style="margin:0">Pick the customer above to see their unpaid orders, or find the order by its number.</p>') +
            '<div class="row" style="margin-top:6px"><input class="input" data-order-q placeholder="Order number, e.g. #1A2B3C4D" autocomplete="off" style="flex:1;min-width:160px">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-order-find>' + I.search + 'Find</button></div>' +
            '<div data-order-results class="stack" style="gap:6px;margin-top:6px"></div>';
        }
      } else if (st.linkKind === 'request') {
        if (st.request) {
          inner = '<div class="row"><span class="chip" style="cursor:default">' + esc(st.request.full_name || st.request.event_type ? requestLine(st.request) : 'Linked request') + '</span>' +
            (opts.request ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-unlink>Change</button>') + '</div>';
        } else {
          inner = (st.customerId && st.requests && st.requests.length
              ? '<span class="cg-help">Their requests:</span><div class="stack" style="gap:6px">' + st.requests.map(function (q) {
                  return '<button type="button" class="btn btn-ghost btn-sm" data-pick-req="' + esc(q.id) + '" style="justify-content:flex-start">' + esc(requestLine(q)) + '</button>';
                }).join('') + '</div>'
              : '') +
            '<div class="row" style="margin-top:6px"><input class="input" data-req-q placeholder="Search requests by name or phone" autocomplete="off" style="flex:1;min-width:160px">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-req-find>' + I.search + 'Find</button></div>' +
            '<div data-req-results class="stack" style="gap:6px;margin-top:6px"></div>';
        }
      }
      box.innerHTML = '<div class="chips" role="group" aria-label="Link this payment to">' + seg + '</div>' + (inner ? '<div style="margin-top:8px">' + inner + '</div>' : '');
      paintMark();
    }
    async function findOrders() {
      var input = $('[data-order-q]'), out = $('[data-order-results]');
      if (!input || !out) return;
      var hex = String(input.value || '').trim().replace(/^#/, '').replace(/-/g, '').toLowerCase();
      if (!/^[0-9a-f]{4,32}$/.test(hex)) { out.innerHTML = '<p class="cg-err">Type at least 4 characters of the order number (e.g. 1A2B3C4D).</p>'; return; }
      out.innerHTML = '<p class="cg-help" style="margin:0">Searching…</p>';
      var lo = uuidFromHex(hex + '0'.repeat(32 - hex.length)), hi = uuidFromHex(hex + 'f'.repeat(32 - hex.length));
      var res = await A.sb.from('orders').select('id, total, payment_status, status, created_at, user_id').gte('id', lo).lte('id', hi).order('created_at', { ascending: false }).limit(10);
      if (!out.isConnected) return;
      if (res.error) { out.innerHTML = '<p class="cg-err">' + esc(A.errMessage(res.error)) + '</p>'; return; }
      var list = res.data || [];
      out._list = list;
      out.innerHTML = list.length ? list.map(function (o) {
        return '<button type="button" class="btn btn-ghost btn-sm" data-pick-order="' + esc(o.id) + '" style="justify-content:flex-start">' + esc(orderLine(o)) +
          (o.status === 'cancelled' ? ' · cancelled' : '') + '</button>';
      }).join('') : '<p class="cg-help" style="margin:0">No order with that number.</p>';
    }
    async function findRequests() {
      var input = $('[data-req-q]'), out = $('[data-req-results]');
      if (!input || !out) return;
      var t = cleanTerm(input.value);
      if (t.length < 2) { out.innerHTML = '<p class="cg-err">Type at least 2 characters.</p>'; return; }
      out.innerHTML = '<p class="cg-help" style="margin:0">Searching…</p>';
      var like = '"*' + t + '*"';
      var res = await A.sb.from('service_requests').select('id, full_name, event_type, service, quote_amount, status, created_at, user_id')
        .or('full_name.ilike.' + like + ',phone.ilike.' + like + ',email.ilike.' + like).order('created_at', { ascending: false }).limit(10);
      if (!out.isConnected) return;
      if (res.error) { out.innerHTML = '<p class="cg-err">' + esc(A.errMessage(res.error)) + '</p>'; return; }
      var list = res.data || [];
      out._list = list;
      out.innerHTML = list.length ? list.map(function (q) {
        return '<button type="button" class="btn btn-ghost btn-sm" data-pick-req="' + esc(q.id) + '" style="justify-content:flex-start">' + esc(requestLine(q)) + '</button>';
      }).join('') : '<p class="cg-help" style="margin:0">No requests found.</p>';
    }
    function pickOrder(o) {
      st.order = o;
      st.markTouched = false;
      if (o.user_id && !st.customerId) { st.customerId = o.user_id; st.customer = null; paintCustomer(); loadCustomer(); }
      if (!amountIn.value.trim() && o.total != null && o.payment_status !== 'paid') amountIn.value = String(Number(o.total));
      paintLink();
    }
    function pickRequest(q) {
      st.request = q;
      if (q.user_id && !st.customerId) { st.customerId = q.user_id; st.customer = null; paintCustomer(); loadCustomer(); }
      if (!amountIn.value.trim() && q.quote_amount != null && Number(q.quote_amount) > 0) amountIn.value = String(Number(q.quote_amount));
      if (!$('[name="payer_name"]').value.trim() && q.full_name) $('[name="payer_name"]').value = q.full_name;
      paintLink();
    }

    /* --- Mark the order paid --- */
    function linkedOrderUnpaid() { return !editing && st.linkKind === 'order' && st.order && st.order.payment_status && st.order.payment_status !== 'paid'; }
    function paintMark() {
      var box = $('[data-mark]');
      if (!box) return;
      if (!editing && st.linkKind === 'order' && st.order && st.order.payment_status === 'paid') {
        box.innerHTML = '<p class="cg-help" style="margin:0">Order ' + esc(orderNo(st.order.id)) + ' is already paid. The payment is recorded against it; nothing else changes.</p>';
        return;
      }
      if (!linkedOrderUnpaid()) { box.innerHTML = ''; return; }
      if (!st.markTouched) st.markPaid = true;
      var amt = parseAmount(amountIn.value), total = Number(st.order.total);
      var diff = st.markPaid && amt != null && !isNaN(amt) && isFinite(total) && Math.abs(amt - total) >= 0.01;
      box.innerHTML = '<label class="check"><input type="checkbox" data-mark-paid' + (st.markPaid ? ' checked' : '') + '> Mark this order as paid</label>' +
        '<p class="cg-help" style="margin:4px 0 0">The order moves to “Received” for the kitchen like a Paystack payment, and shows as paid outside the app.' +
        (st.order.status === 'cancelled' ? ' It was cancelled, so it will be reopened.' : '') + '</p>' +
        (diff ? '<div class="cg-warn" role="status" style="margin-top:6px">The order total is ' + esc(A.formatNaira(total)) + '; you entered ' + esc(A.formatNaira(amt)) + '.</div>' : '');
    }

    /* --- Proof photo --- */
    function paintProof() {
      var box = $('[data-proof]');
      var src = st.objUrl || st.proofUrl;
      box.innerHTML = (src ? '<a href="' + esc(src) + '" target="_blank" rel="noopener"><img src="' + esc(src) + '" alt="Proof of payment" style="width:56px;height:56px;object-fit:cover;border-radius:10px;display:block"></a>' : '') +
        '<label class="btn btn-ghost btn-sm" for="' + uid + '-file" tabindex="0" role="button" data-proof-pick>' + I.upload + (src ? 'Replace' : 'Add photo') + '</label>' +
        (src ? '<button type="button" class="btn btn-ghost btn-sm" data-proof-remove style="color:var(--red)">' + I.trash + '</button>' : '') +
        '<span class="cg-err" data-proof-err role="alert"></span>';
    }
    function takeProof(file) {
      var err = $('[data-proof-err]');
      if (!file) return;
      if (IMG_TYPES.indexOf(String(file.type).toLowerCase()) === -1) { if (err) err.textContent = 'Please choose a JPEG, PNG or WebP image.'; return; }
      if (st.objUrl) URL.revokeObjectURL(st.objUrl);
      st.file = file; st.objUrl = URL.createObjectURL(file);
      st.upload = A.uploadImage(file, 'payments');   // starts now so Save is quick
      st.upload.catch(function () {});
      paintProof();
    }
    function dispose() { if (st.objUrl) URL.revokeObjectURL(st.objUrl); }

    /* --- Events --- */
    form.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || !form.contains(b)) return;
      var v;
      if (b.hasAttribute('data-cust-clear')) { setCustomer(null); var q = $('[data-cust-q]'); if (q) q.focus(); return; }
      if ((v = b.getAttribute('data-pick-cust'))) {
        var list = ($('[data-cust-results]') || {})._list || [];
        var p = list.find(function (x) { return x.id === v; });
        if (p) setCustomer(p);
        return;
      }
      if ((v = b.getAttribute('data-link-kind'))) { st.linkKind = v; paintLink(); return; }
      if (b.hasAttribute('data-unlink')) { if (st.linkKind === 'order') st.order = null; else st.request = null; paintLink(); return; }
      if (b.hasAttribute('data-order-find')) { findOrders(); return; }
      if (b.hasAttribute('data-req-find')) { findRequests(); return; }
      if ((v = b.getAttribute('data-pick-order'))) {
        var pool = (st.unpaid || []).concat(($('[data-order-results]') || {})._list || []);
        var o = pool.find(function (x) { return x.id === v; });
        if (o) pickOrder(o);
        return;
      }
      if ((v = b.getAttribute('data-pick-req'))) {
        var rpool = (st.requests || []).concat(($('[data-req-results]') || {})._list || []);
        var rq = rpool.find(function (x) { return x.id === v; });
        if (rq) pickRequest(rq);
        return;
      }
      if (b.hasAttribute('data-proof-remove')) {
        if (st.objUrl) URL.revokeObjectURL(st.objUrl);
        st.file = null; st.upload = null; st.objUrl = null; st.proofUrl = null;
        paintProof();
      }
    });
    form.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      if (e.target.matches('[data-order-q]')) { e.preventDefault(); findOrders(); }
      else if (e.target.matches('[data-req-q]')) { e.preventDefault(); findRequests(); }
      else if (e.target.matches('[data-proof-pick]')) { e.preventDefault(); $('[data-proof-file]').click(); }
    });
    form.addEventListener('change', function (e) {
      if (e.target.matches('[data-mark-paid]')) { st.markPaid = e.target.checked; st.markTouched = true; paintMark(); }
      if (e.target.matches('[data-proof-file]')) { takeProof(e.target.files && e.target.files[0]); e.target.value = ''; }
    });
    amountIn.addEventListener('input', function () { var er = $('[data-err="amount"]'); if (er) er.textContent = ''; paintMark(); });

    /* --- Save --- */
    var busy = false, m;
    function formError(msg) { var a = $('[data-form-err]'); a.textContent = msg || ''; a.hidden = !msg; }
    async function save() {
      if (busy) return;
      formError('');
      var amount = parseAmount(amountIn.value);
      if (amount == null || isNaN(amount) || amount <= 0) {
        $('[data-err="amount"]').textContent = 'Enter the amount received, e.g. 45000.';
        amountIn.focus(); return;
      }
      var date = $('[name="received_on"]').value || A.lagosDateKey();
      if (date > A.lagosDateKey()) { formError('The date received can’t be in the future.'); return; }
      if (!editing && st.linkKind === 'order' && !st.order) { formError('Pick the order, or choose “Nothing” under Link to.'); return; }
      if (!editing && st.linkKind === 'request' && !st.request) { formError('Pick the request, or choose “Nothing” under Link to.'); return; }

      busy = true;
      var saveBtn = m.el.querySelector('.modal-actions .btn-primary');
      A.setLoading(saveBtn, true, 'Saving…');
      try {
        var proof;
        try {
          proof = st.file ? await (st.upload || A.uploadImage(st.file, 'payments')) : (st.proofUrl || null);
        } catch (e) { st.upload = null; formError('Proof photo upload failed: ' + errMsg(e)); return; }
        var f = {
          amount: amount, received_on: date, method: $('[name="method"]').value,
          payer_name: $('[name="payer_name"]').value.trim() || null,
          reference: $('[name="reference"]').value.trim() || null,
          note: $('[name="note"]').value.trim() || null,
          proof_url: proof
        };
        var markPaid = false;
        if (editing) {
          var up = await A.sb.from('offline_payments').update(f).eq('id', editing.id).select('*');
          if (up.error) { formError(isMissing(up.error) ? NEED_SQL : 'Couldn’t save: ' + A.errMessage(up.error)); return; }
          if (!up.data || !up.data.length) { formError('The payment wasn’t updated. It may have been deleted.'); return; }
          Object.assign(editing, up.data[0]);
        } else {
          var order = st.linkKind === 'order' ? st.order : null;
          var request = st.linkKind === 'request' ? st.request : null;
          markPaid = !!(order && linkedOrderUnpaid() && st.markPaid);
          var res = await A.sb.rpc('admin_record_payment', {
            p_amount: f.amount, p_received_on: f.received_on, p_method: f.method, p_payer_name: f.payer_name,
            p_customer: st.customerId || null, p_order: order ? order.id : null, p_request: request ? request.id : null,
            p_reference: f.reference, p_note: f.note, p_proof_url: f.proof_url, p_mark_paid: markPaid
          });
          if (res.error) { formError(isMissing(res.error) ? NEED_SQL : 'Couldn’t save: ' + A.errMessage(res.error)); return; }
        }
        dispose();
        m.close();
        A.toast(editing ? 'Payment updated' : markPaid ? 'Payment recorded. Order ' + orderNo(st.order.id) + ' is now paid.' : 'Payment of ' + A.formatNaira(amount) + ' recorded', 'success');
        if (markPaid) A.refreshBadges();
        if (typeof opts.onSaved === 'function') { try { opts.onSaved(); } catch (e) { console.warn(e); } }
      } catch (e) {
        formError('Couldn’t save: ' + errMsg(e));
      } finally {
        busy = false;
        if (m.isOpen()) A.setLoading(saveBtn, false);
      }
    }
    form.addEventListener('submit', function (e) { e.preventDefault(); save(); });

    m = A.modal({
      title: editing ? 'Edit payment' : 'Record payment received',
      body: form,
      className: 'cg-drawer',
      onClose: dispose,
      actions: [
        { label: 'Cancel', variant: 'ghost', onClick: function (close) { dispose(); close(); } },
        { label: editing ? 'Save changes' : 'Record payment', variant: 'primary', onClick: function () { save(); } }
      ]
    });

    paintCustomer();
    paintLink();
    paintProof();
    if (st.customerId) { loadCustomer(); loadCustomerLinks(); }
    // Fill in what we don't know yet about a linked order / request (e.g. from an id, or when editing).
    if (st.order && (st.order.total == null || !st.order.payment_status)) {
      A.sb.from('orders').select('id, total, payment_status, status, created_at, user_id').eq('id', st.order.id).maybeSingle().then(function (r) {
        if (!r.error && r.data && st.order && st.order.id === r.data.id) { st.order = r.data; if (form.isConnected) paintLink(); }
      });
    }
    if (st.request && !st.request.full_name && !st.request.event_type) {
      A.sb.from('service_requests').select('id, full_name, event_type, service, quote_amount, user_id').eq('id', st.request.id).maybeSingle().then(function (r) {
        if (!r.error && r.data && st.request && st.request.id === r.data.id) { st.request = r.data; if (form.isConnected) paintLink(); }
      });
    }
    // Before supabase/hide-and-payments.sql there's nowhere to save: say so up front.
    A.sb.from('offline_payments').select('id', { head: true, count: 'exact' }).limit(1).then(function (r) {
      if (r.error && isMissing(r.error) && form.isConnected) formError(NEED_SQL);
    }, function () {});
    return m;
  }
  A.openRecordPayment = openRecordPayment;

  A.registerSection({ id: 'payments', label: 'Payments received', icon: I.money, order: 2.5, render: render });
})();
