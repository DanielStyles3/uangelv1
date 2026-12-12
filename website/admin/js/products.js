/* U Angel Foods admin: Products section.
 * Photo grid with search, category → subcategory filters, quick filters (sold out, missing photo,
 * best sellers), an in-stock switch on every card, a side-panel editor (category first, then its
 * subcategories) with an app preview, and an Add-ons tab. Styles: css/manage.css (pp-) and the
 * shared editor styles in css/categories.css (cg-). Uses only the window.Admin contract. */
(function () {
  'use strict';
  if (!window.Admin || typeof window.Admin.registerSection !== 'function') return;
  var A = window.Admin;
  var I = A.icons;
  var GIFT = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>';
  var DOWNLOAD = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>';

  var IMG_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  var MAX_BYTES = 15 * 1024 * 1024;   // big camera photos are fine: they're shrunk before upload
  var PAGE = 48;
  // Product tools columns (supabase/product-tools.sql): sale, more photos, stock count, badges, order, Featured.
  var TOOL_COLS = ',sale_price,sale_ends_at,images,stock_qty,badges,sort_order,is_featured';
  var BASE_COLS = 'id,name,description,image_url,emoji,price,hide_price,rating,calories,protein,is_available,is_campaign,category_id,delivery_fee,delivery_note,affiliate_rate,created_at';
  var MENU_COLS = BASE_COLS + TOOL_COLS;
  var TOOL_KEYS = ['sale_price', 'sale_ends_at', 'images', 'stock_qty', 'badges', 'sort_order', 'is_featured'];
  var MAX_PHOTOS = 8, MAX_BADGES = 4, BADGE_LEN = 20;
  var BADGE_PRESETS = ['New', 'Best seller', 'Popular', 'Spicy', 'Vegetarian', 'Limited'];
  /** True when the database doesn't have the product tools columns yet (product-tools.sql not run). */
  function missingToolCols(e) { return /sale_price|sale_ends_at|images|stock_qty|badges|sort_order|is_featured/.test(errMsg(e)) && /column|schema cache/i.test(errMsg(e)); }
  // When it arrives (menu.delivery_note). '' = use the category's note.
  var DELIVERY_TIMES = ['', 'Same-day delivery', 'Next-day delivery', 'Delivery varies'];
  /** The category's standard fee (same rule as delivery_fee_for in the database). */
  function standardFee(mainName) { return /^(Groceries & Essentials|The Local Market)$/.test(mainName || '') ? 5000 : 2000; }

  var S = null, root = null;
  // sel: ids ticked for bulk actions; reorder: { catId, ids } while "Reorder" mode is on.
  var ui = { tab: 'products', q: '', main: '', sub: '', chip: '', sort: 'order', limit: PAGE, sel: new Set(), reorder: null };

  function esc(s) { return A.escapeHtml(s == null ? '' : String(s)); }
  function naira(n) { return A.formatNaira(Number(n) || 0); }
  function norm(s) { return String(s || '').trim().toLowerCase(); }
  function errMsg(e) { return (e && (e.message || e.error_description)) || 'Something went wrong'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function sortCats(a, b) { return (a.sort_order == null ? 1e9 : a.sort_order) - (b.sort_order == null ? 1e9 : b.sort_order) || String(a.name).localeCompare(String(b.name)); }
  function missingColumn(e) { return /is_available/.test(errMsg(e)); }

  async function fetchAll(make) {
    var out = [], from = 0, step = 1000;
    for (;;) {
      var res = await make().range(from, from + step - 1);
      if (res.error) throw res.error;
      out = out.concat(res.data || []);
      if (!res.data || res.data.length < step) break;
      from += step;
    }
    return out;
  }

  async function load() {
    var sb = A.sb;
    var since = A.startOfLagosDay(-29).toISOString();
    var menuQuery = function (cols) { return fetchAll(function () { return sb.from('menu').select(cols).order('name'); }).then(function (rows) { usedCols = cols; return rows; }); };
    var usedCols = MENU_COLS;
    var r = await Promise.all([
      // is_hidden comes with supabase/hide-and-payments.sql; before that, nothing is hidden.
      fetchAll(function () { return sb.from('categories').select('id,name,parent_id,color,image_url,sort_order,kind,is_hidden').order('sort_order', { ascending: true }).order('name'); })
        .catch(function () { return fetchAll(function () { return sb.from('categories').select('id,name,parent_id,color,image_url,sort_order,kind').order('sort_order', { ascending: true }).order('name'); }); }),
      // Works before product-tools.sql (no sale/stock/badges…) and before schema.sql adds is_available.
      menuQuery(MENU_COLS).catch(function (e) {
        if (missingToolCols(e)) return menuQuery(BASE_COLS).catch(function (e2) { if (missingColumn(e2)) return menuQuery(BASE_COLS.replace(',is_available', '')); throw e2; });
        if (missingColumn(e)) return menuQuery(MENU_COLS.replace(',is_available', ''));
        throw e;
      }),
      fetchAll(function () { return sb.from('customizations').select('id,name,price,type,max_qty').order('name'); }),
      fetchAll(function () { return sb.from('menu_customizations').select('menu_id,customization_id').order('menu_id'); }),
      // Customer options per product (cakes). Missing table (schema.sql not run yet) = none.
      fetchAll(function () { return sb.from('option_groups').select('id,menu_id,name,required').order('sort_order'); }).catch(function () { return []; }),
      fetchAll(function () {
        return sb.from('order_items').select('menu_id,quantity,orders!inner(payment_status,paid_at)')
          .eq('orders.payment_status', 'paid').gte('orders.paid_at', since).order('id');
      }).catch(function () { return []; }),
      // Bulk packs and extra categories (supabase/bulk-and-categories.sql). Missing tables = none.
      fetchAll(function () { return sb.from('bulk_packs').select('id,menu_id,name,price,sort_order').order('sort_order').order('created_at'); }).catch(function () { return []; }),
      fetchAll(function () { return sb.from('menu_categories').select('menu_id,category_id').order('menu_id'); }).catch(function () { return []; })
    ]);
    var cats = r[0], catById = {}, subsBy = {};
    cats.forEach(function (c) { catById[c.id] = c; });
    cats.forEach(function (c) { if (c.parent_id) (subsBy[c.parent_id] = subsBy[c.parent_id] || []).push(c); });
    Object.keys(subsBy).forEach(function (k) { subsBy[k].sort(sortCats); });
    var sold = {};
    r[5].forEach(function (it) { if (it.menu_id) sold[it.menu_id] = (sold[it.menu_id] || 0) + (Number(it.quantity) || 0); });
    S = {
      cats: cats, catById: catById, subsBy: subsBy,
      mains: cats.filter(function (c) { return !c.parent_id && c.kind !== 'service'; }).sort(sortCats),
      products: r[1].map(normProduct),
      customs: r[2], links: r[3], sold: sold, optGroups: r[4] || [],
      packs: r[6] || [], extraCats: r[7] || [],
      cols: usedCols, noTools: usedCols.indexOf('sale_price') === -1
    };
  }
  /** Fills in defaults so the rest of the page can rely on every field being there. */
  function normProduct(p) {
    if (p.is_available === undefined) p.is_available = true;
    if (!Array.isArray(p.images)) p.images = [];
    if (!Array.isArray(p.badges)) p.badges = [];
    if (p.sort_order == null) p.sort_order = 0;
    p.is_featured = !!p.is_featured;
    if (p.stock_qty === undefined) p.stock_qty = null;
    if (p.sale_price === undefined) p.sale_price = null;
    if (p.sale_ends_at === undefined) p.sale_ends_at = null;
    return p;
  }
  /** Drops the product tools fields from a payload when the database doesn't have them yet. */
  function fitPayload(row) {
    if (S && S.noTools) TOOL_KEYS.forEach(function (k) { delete row[k]; });
    return row;
  }
  function toolsWarning() { A.toast('Sale price, stock, badges, photos and Featured need supabase/product-tools.sql to be run first.', 'error'); }

  /** The sale is on: a sale price below the price, and its end hasn't passed. */
  function saleOn(p) {
    if (p.sale_price == null || p.sale_price === '') return false;
    var s = Number(p.sale_price), pr = Number(p.price);
    if (!isFinite(s) || !(s < pr)) return false;
    return !p.sale_ends_at || new Date(p.sale_ends_at).getTime() > Date.now();
  }
  function salePct(price, sale) { price = Number(price); sale = Number(sale); return price > 0 ? Math.round((1 - sale / price) * 100) : 0; }
  /** Sold out: switched off, or the stock count reached 0. */
  function soldOut(p) { return p.is_available === false || p.stock_qty === 0; }
  /** "2026-12-24" → the end of that day in Lagos (UTC+1, no DST), as an ISO time. */
  function endOfLagosDay(key) { return new Date(key + 'T23:59:59.999+01:00').toISOString(); }
  /** Display order within a category: sort_order (lower first), then name. */
  function byShopOrder(a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || String(a.name).localeCompare(String(b.name)); }
  /** "Main > Sub > Group": every level, the main category included (CSV). */
  function catPath(c) {
    var names = [];
    for (var i = 0; c && i < 10; i++) { names.unshift(c.name); c = c.parent_id ? S.catById[c.parent_id] : null; }
    return names.join(' > ');
  }
  /** A name no other product has: "Jollof (copy)", "Jollof (copy 2)"… */
  function freeName(base) {
    var taken = {};
    S.products.forEach(function (x) { taken[norm(x.name)] = true; });
    if (!taken[norm(base)]) return base;
    for (var n = 2; n < 1000; n++) { var s = base.replace(/\)$/, ' ' + n + ')'); if (!taken[norm(s)]) return s; }
    return base + ' ' + Date.now();
  }
  /** Runs async jobs a few at a time; resolves with their results in order. */
  async function inBatches(items, size, fn) {
    var out = [];
    for (var i = 0; i < items.length; i += size) out = out.concat(await Promise.all(items.slice(i, i + size).map(fn)));
    return out;
  }
  function chunks(list, size) { var out = []; for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; }

  function subOf(p) { return S.catById[p.category_id] || null; }
  /** The top category of a branch (any depth: Local Market › Fruits & Vegetables › Fruits › Bananas). */
  function rootCat(c) { for (var i = 0; c && c.parent_id && i < 10; i++) c = S.catById[c.parent_id] || null; return c || null; }
  function mainOf(p) { return rootCat(subOf(p)); }
  /** True when the category or any category it sits in is hidden from customers (categories.is_hidden). */
  function catHidden(id) {
    for (var c = id && S.catById[id], i = 0; c && i < 12; i++, c = c.parent_id && S.catById[c.parent_id]) if (c.is_hidden) return true;
    return false;
  }
  /** Every category inside a main one, depth-first in display order: [{ c, depth }] (depth 1 = subcategory). */
  function branchOf(mainId) {
    var out = [];
    (function walk(id, depth) {
      (S.subsBy[id] || []).forEach(function (c) { out.push({ c: c, depth: depth }); walk(c.id, depth + 1); });
    })(mainId, 1);
    return out;
  }
  /** "Fruits & Vegetables › Fruits › Bananas" (below the main category). */
  function pathName(c) {
    var names = [];
    for (var i = 0; c && c.parent_id && i < 10; i++) { names.unshift(c.name); c = S.catById[c.parent_id]; }
    return names.join(' › ');
  }
  /** <option>s for a whole branch, indented by depth. */
  function branchOptions(mainId, selected) {
    return branchOf(mainId).map(function (x) {
      return '<option value="' + esc(x.c.id) + '"' + (selected === x.c.id ? ' selected' : '') + '>' +
        (x.depth > 1 ? '    '.repeat(x.depth - 1) + '└ ' : '') + esc(x.c.name) + '</option>';
    }).join('');
  }
  function inBranch(catId, topId) {
    for (var c = S.catById[catId], i = 0; c && i < 10; i++, c = c.parent_id ? S.catById[c.parent_id] : null) if (c.id === topId) return true;
    return false;
  }
  /** Groups inside this level that hold products (the app shows them as buttons, e.g. Juice | Malt). */
  function liveGroups(catId) {
    return (S.subsBy[catId] || []).filter(function (g) {
      return S.products.some(function (p) { return !p.is_campaign && inBranch(p.category_id, g.id); });
    });
  }
  /** Warning under "Where it goes" when the chosen level has groups: products put here are easy to miss. */
  function levelWarning(catId) {
    var c = catId && S.catById[catId], groups = c ? liveGroups(catId) : [];
    if (!groups.length) return '';
    return '⚠ ' + esc(c.name) + ' has groups inside (' + groups.map(function (g) { return esc(g.name); }).join(', ') + '). ' +
      'A product put straight here only shows under a “More ' + esc(c.name) + '” button at the end, so customers may miss it. ' +
      'Pick one of the groups below it, or add a new group (e.g. “Fizzy Drinks”) on the Categories page.';
  }
  /** Show the "Sizes & options" shortcut on cakes and on anything that already has options. */
  function hasOptionsUI(p) {
    if ((S.optGroups || []).some(function (g) { return g.menu_id === p.id; })) return true;
    var m = mainOf(p);
    return !!(m && /cake/i.test(m.name));
  }
  function colorOf(p) { var m = mainOf(p); return (m && m.color) || '#FE8C00'; }
  function photoOf(p) { var s = subOf(p); return p.image_url || (s && s.image_url) || null; }
  function linksFor(id) { return S.links.filter(function (l) { return l.menu_id === id; }).map(function (l) { return l.customization_id; }); }
  /** Extra categories the product also shows in (menu_categories), never the main one. */
  function extraFor(p) {
    return S.extraCats.filter(function (l) { return l.menu_id === p.id && l.category_id !== p.category_id && S.catById[l.category_id]; })
      .map(function (l) { return l.category_id; });
  }
  /** The product's bulk packs (bulk_packs), in the order customers see them. */
  function packsFor(id) {
    return S.packs.filter(function (k) { return k.menu_id === id; })
      .sort(function (a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0); });
  }
  /** "Food › Small Chops": the whole path, main category included. */
  function fullPath(c) {
    if (!c) return '';
    var r = rootCat(c);
    return r && r.id !== c.id ? r.name + ' › ' + pathName(c) : c.name;
  }
  /** Every shop category (any level), in display order: what "Also show in" can pick from. */
  function allShopCats() {
    var out = [];
    S.mains.forEach(function (m) { out.push(m); branchOf(m.id).forEach(function (x) { out.push(x.c); }); });
    return out;
  }
  var MAX_PACKS = 12;
  /** "₦1,100 per kg" / "₦1,500 each" when the pack name says how much is in it ("Half bag 25kg", "Carton of 12"). */
  function packHint(name, priceRaw) {
    var price = Number(String(priceRaw).replace(/[,\s₦]/g, ''));
    if (!String(priceRaw).trim() || !isFinite(price) || price <= 0) return '';
    var s = String(name || ''), mt;
    if ((mt = s.match(/(\d+(?:\.\d+)?)\s*(kg|kilo|kilos|kilograms?)\b/i))) return per(Number(mt[1]), 'kg');
    if ((mt = s.match(/(\d+(?:\.\d+)?)\s*(l|litres?|liters?|ltrs?)\b/i))) return per(Number(mt[1]), 'litre');
    if ((mt = s.match(/\b(?:of|x)\s*(\d+)\b/i) || s.match(/\b(\d+)\s*(?:pcs|pieces?|units?|bottles?|cans?|packs?|tubers?|eggs?)\b/i))) return per(Number(mt[1]), '');
    return '';
    function per(n, unit) { return n > 0 ? naira(Math.round(price / n)) + (unit ? ' per ' + unit : ' each') : ''; }
  }
  function bestIds() {
    return Object.keys(S.sold).sort(function (a, b) { return S.sold[b] - S.sold[a]; }).slice(0, 10);
  }

  /* ---------------- Page ---------------- */

  function renderAll() {
    if (!root) return;
    var shop = shopProducts(), xmas = xmasProducts();
    var off = shop.filter(soldOut).length;
    var nophoto = shop.filter(function (p) { return !p.image_url; }).length;
    var feat = shop.filter(function (p) { return p.is_featured; }).length;
    var onSale = shop.filter(saleOn).length;
    root.innerHTML =
      '<div class="page-head pp-head"><div><h1>Products</h1><p class="pp-sub">' + plural(shop.length, 'product') + ' · ' + plural(xmas.length, 'pre-order package') + ' · ' + plural(S.customs.length, 'add-on') + '</p></div>' +
        '<div class="actions">' +
          (ui.tab === 'xmas'
            ? '<button type="button" class="btn btn-primary" data-new-xmas>' + I.plus + 'New pre-order package</button>'
            : ui.tab === 'products'
            ? '<button type="button" class="btn btn-ghost" data-export title="Download every product as a spreadsheet (CSV) for Excel">' + DOWNLOAD + 'Export</button>' +
              '<button type="button" class="btn btn-ghost" data-import title="Update or add products from a CSV spreadsheet">' + I.upload + 'Import</button>' +
              '<button type="button" class="btn btn-primary" data-new>' + I.plus + 'New product</button>'
            : '<button type="button" class="btn btn-primary" data-new-addon>' + I.plus + 'New add-on</button>') +
        '</div></div>' +
      '<div class="pp-tabs" role="tablist">' +
        '<button type="button" role="tab" aria-selected="' + (ui.tab === 'products') + '" data-tab="products">Products</button>' +
        '<button type="button" role="tab" aria-selected="' + (ui.tab === 'addons') + '" data-tab="addons">Add-ons &amp; extras</button>' +
        '<button type="button" role="tab" aria-selected="' + (ui.tab === 'xmas') + '" data-tab="xmas" class="pp-tab-xmas">' + GIFT + 'Christmas pre-order <b>' + xmas.length + '</b></button></div>' +
      (ui.tab === 'products'
        ? '<div class="toolbar pp-toolbar">' +
            '<label class="search"><span class="sr-only">Search products</span>' + I.search + '<input class="input" type="search" data-q placeholder="Search products" value="' + esc(ui.q) + '" autocomplete="off"></label>' +
            '<select class="select" data-main aria-label="Category"><option value="">All categories</option>' +
              S.mains.map(function (m) { return '<option value="' + esc(m.id) + '"' + (ui.main === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') + '</select>' +
            '<select class="select" data-sub aria-label="Subcategory"' + (ui.main ? '' : ' disabled') + '><option value="">' + (ui.main ? 'All subcategories' : 'Pick a category first') + '</option>' +
              (ui.main ? branchOptions(ui.main, ui.sub) : '') + '</select>' +
            '<select class="select" data-sort aria-label="Sort">' +
              [['order', 'Shop order'], ['name', 'Name A–Z'], ['sold', 'Best selling (30 days)'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low'], ['newest', 'Newest first']].map(function (o) {
                return '<option value="' + o[0] + '"' + (ui.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
              }).join('') + '</select></div>' +
          '<div class="pp-chips" role="group" aria-label="Quick filters">' +
            chip('', 'All', shop.length) + chip('off', 'Sold out', off, true) + chip('nophoto', 'Missing photo', nophoto, true) + chip('best', 'Best sellers', bestIds().length) +
            chip('feat', '★ Featured', feat) + chip('sale', 'On sale', onSale) +
          '</div><div data-results></div><div data-bulk></div>'
        : ui.tab === 'xmas' ? '<div data-xmas></div>' : '<div data-addons></div>');
    if (ui.tab === 'products') renderResults(); else if (ui.tab === 'xmas') renderXmas(); else renderAddons();
  }

  /* ---------------- Christmas pre-order ---------------- */

  // Pre-order packages (menu.is_campaign) live on their own tab, separate from the normal shop.
  function shopProducts() { return S.products.filter(function (p) { return !p.is_campaign; }); }
  function xmasProducts() { return S.products.filter(function (p) { return p.is_campaign; }).sort(function (a, b) { return (Number(a.price) || 0) - (Number(b.price) || 0); }); }

  async function renderXmas() {
    var box = root.querySelector('[data-xmas]');
    if (!box) return;
    var list = xmasProducts();
    var live = list.filter(function (p) { return p.is_available !== false; }).length;
    box.innerHTML =
      '<div class="xm-hero"><div class="xm-hero-txt">' +
          '<span class="xm-eyebrow">' + GIFT + 'Christmas 2026 · 10,000 pre-orders by 25 December</span>' +
          '<h2>Pre-order packages</h2>' +
          '<p>Everything here shows only on the app’s Christmas page, never in the normal menu. Customers pay online, with <b>no delivery fee and no address</b>, and every package bought counts toward the 10,000 goal.</p>' +
        '</div><div class="xm-progress" data-xm-progress><b>…</b><span>pre-orders paid</span><div class="xm-bar"><i style="width:0"></i></div><small>Goal: 10,000</small></div></div>' +
      (list.length
        ? '<p class="pp-sub" style="margin:4px 0 12px">' + plural(list.length, 'package') + ' · ' + live + ' showing in the app · cheapest shows first</p>' +
          '<div class="pp-grid">' + list.map(cardHtml).join('') +
          '<button type="button" class="pp-new xm-new" data-new-xmas><span>+</span>New pre-order package</button></div>'
        : A.emptyState('No pre-order packages yet', 'Create a package (e.g. “Christmas Food Pack”, “Family Giving Box”). Set its name, price, photo and description, and it appears on the app’s Christmas page.', I.box) +
          '<div style="text-align:center;margin-top:12px"><button type="button" class="btn btn-primary" data-new-xmas>' + I.plus + 'New pre-order package</button></div>');
    try {
      var r = await A.sb.rpc('campaign_progress');
      var n = Number(r.data) || 0, el = box.querySelector('[data-xm-progress]');
      if (el && !r.error) {
        el.querySelector('b').textContent = A.formatNumber(n);
        el.querySelector('.xm-bar i').style.width = Math.max(2, Math.min(100, n / 100)) + '%';
      }
    } catch (e) { /* progress is a nice-to-have */ }
  }
  function chip(id, label, n, warn) {
    return '<button type="button" class="pp-chip' + (warn ? ' warn' : '') + (ui.chip === id ? ' on' : '') + '" data-chip="' + id + '" aria-pressed="' + (ui.chip === id) + '">' + esc(label) + ' <b>' + n + '</b></button>';
  }

  function filtered() {
    var q = norm(ui.q), best = ui.chip === 'best' ? bestIds() : null;
    var list = shopProducts().filter(function (p) {
      if (q && norm(p.name).indexOf(q) === -1 && norm(p.description).indexOf(q) === -1) return false;
      // Main category or any of its extra categories ("Also show in").
      if (ui.main || ui.sub) {
        var ids = [p.category_id].concat(extraFor(p));
        var hit = ids.some(function (id) {
          if (ui.sub) return inBranch(id, ui.sub);   // the group and everything inside it
          var m = rootCat(S.catById[id]); return !!m && m.id === ui.main;
        });
        if (!hit) return false;
      }
      if (ui.chip === 'off' && !soldOut(p)) return false;
      if (ui.chip === 'nophoto' && p.image_url) return false;
      if (ui.chip === 'feat' && !p.is_featured) return false;
      if (ui.chip === 'sale' && !saleOn(p)) return false;
      if (best && best.indexOf(p.id) === -1) return false;
      return true;
    });
    var by = {
      order: byShopOrder,
      name: function (a, b) { return String(a.name).localeCompare(String(b.name)); },
      sold: function (a, b) { return (S.sold[b.id] || 0) - (S.sold[a.id] || 0) || String(a.name).localeCompare(String(b.name)); },
      price_asc: function (a, b) { return (Number(a.price) || 0) - (Number(b.price) || 0); },
      price_desc: function (a, b) { return (Number(b.price) || 0) - (Number(a.price) || 0); },
      newest: function (a, b) { return String(b.created_at || '').localeCompare(String(a.created_at || '')); }
    }[ui.chip === 'best' ? 'sold' : ui.sort];
    return list.sort(by);
  }

  /** The category the list is narrowed to (for "Reorder"), or null. */
  function reorderCat() { var id = ui.sub || ui.main; return id && S.catById[id] ? S.catById[id] : null; }
  /** Products placed in that category (or inside it), in shop order. "Also show in" ones keep their own order. */
  function reorderList(catId) { return shopProducts().filter(function (p) { return inBranch(p.category_id, catId); }).sort(byShopOrder); }

  function renderResults() {
    var box = root.querySelector('[data-results]');
    if (!box) return;
    if (ui.reorder) { renderReorder(box); renderBulk(); return; }
    var list = filtered(), shown = list.slice(0, ui.limit);
    // Ticked products that are no longer in the list stay ticked (the count in the toolbar says how many).
    if (!list.length) {
      box.innerHTML = A.emptyState(S.products.length ? 'No products match' : 'No products yet',
        S.products.length ? 'Try a different search or clear the filters.' : 'Add your first product with “New product”.', I.box);
      renderBulk();
      return;
    }
    var allOn = list.every(function (p) { return ui.sel.has(p.id); });
    var rc = reorderCat();
    box.innerHTML =
      '<div class="pp-listbar"><label class="pp-selall"><input type="checkbox" data-sel-all' + (allOn ? ' checked' : '') + '> Select all shown <b>' + list.length + '</b></label>' +
        (rc ? '<button type="button" class="btn btn-ghost btn-sm" data-reorder title="Change the order products appear in ' + esc(fullPath(rc)) + '">↕ Reorder ' + esc(rc.name) + '</button>' : '<span class="pp-listbar-tip">Pick a category to change the order products show in.</span>') +
      '</div>' +
      '<div class="pp-grid">' + shown.map(cardHtml).join('') +
      (!ui.chip && !ui.q ? '<button type="button" class="pp-new" data-new><span>+</span>New product</button>' : '') + '</div>' +
      (shown.length < list.length ? '<div class="pp-more"><span>Showing ' + shown.length + ' of ' + list.length + '</span><button type="button" class="btn btn-ghost btn-sm" data-more>Show more</button></div>' : '');
    renderBulk();
  }

  /* ---------------- Product order ("Reorder") ---------------- */

  function startReorder() {
    var c = reorderCat();
    if (!c) return;
    if (S.noTools) { toolsWarning(); return; }
    var list = reorderList(c.id);
    if (list.length < 2) { A.toast('There’s nothing to reorder in ' + c.name + ' yet.', 'info'); return; }
    ui.reorder = { catId: c.id, ids: list.map(function (p) { return p.id; }), start: list.map(function (p) { return p.id; }).join(',') };
    ui.sel.clear();
    renderResults();
    var first = root.querySelector('[data-ro-save]'); if (first) first.focus();
  }
  function renderReorder(box) {
    var R = ui.reorder, c = S.catById[R.catId], byId = {};
    S.products.forEach(function (p) { byId[p.id] = p; });
    R.ids = R.ids.filter(function (id) { return byId[id]; });
    var n = R.ids.length, changed = R.ids.join(',') !== R.start;
    box.innerHTML =
      '<div class="pp-ro-head"><div><b>Order in ' + esc(c ? fullPath(c) : 'this category') + '</b>' +
          '<small>Drag the rows, or use ↑ ↓. Customers see the products in this order (top first). Products that only show here through “Also show in” keep their own order.</small></div>' +
        '<div class="pp-ro-acts"><button type="button" class="btn btn-ghost btn-sm" data-ro-az>Sort A–Z</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-ro-cancel>Cancel</button>' +
          '<button type="button" class="btn btn-primary btn-sm" data-ro-save' + (changed ? '' : ' disabled') + '>Save order</button></div></div>' +
      '<ol class="pp-ro" aria-label="Product order">' + R.ids.map(function (id, i) {
        var p = byId[id], photo = photoOf(p);
        return '<li class="pp-ro-row" draggable="true" data-ro-id="' + esc(id) + '">' +
          '<span class="pp-ro-grip" aria-hidden="true">⋮⋮</span><span class="pp-ro-n">' + (i + 1) + '</span>' +
          '<span class="pp-ro-img" style="background:' + esc(colorOf(p)) + '1a">' + (photo ? '<img src="' + esc(photo) + '" alt="" loading="lazy" data-pid="' + esc(p.id) + '">' : '') + '</span>' +
          '<span class="pp-ro-name"><b>' + esc(p.name) + '</b><small>' + esc(pathName(subOf(p)) || '') + '</small></span>' +
          '<button type="button" class="cg-icon sm" data-ro-move="' + i + '" data-dir="-1" aria-label="Move ' + esc(p.name) + ' up"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="cg-icon sm" data-ro-move="' + i + '" data-dir="1" aria-label="Move ' + esc(p.name) + ' down"' + (i === n - 1 ? ' disabled' : '') + '>↓</button></li>';
      }).join('') + '</ol>';
  }
  function moveReorder(from, to, focusDir) {
    var ids = ui.reorder.ids;
    if (to < 0 || to >= ids.length || from === to) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    renderResults();
    if (focusDir) {
      var b = root.querySelector('[data-ro-move="' + to + '"][data-dir="' + focusDir + '"]');
      if (!b || b.disabled) b = root.querySelector('[data-ro-move="' + to + '"]:not([disabled])');
      if (b) b.focus();
    }
  }
  async function saveReorder(btn) {
    var ids = ui.reorder.ids, byId = {};
    S.products.forEach(function (p) { byId[p.id] = p; });
    var todo = ids.map(function (id, i) { return { id: id, order: (i + 1) * 10 }; })
      .filter(function (x) { return byId[x.id] && Number(byId[x.id].sort_order) !== x.order; });
    A.setLoading(btn, true, 'Saving…');
    var res = await inBatches(todo, 10, function (x) {
      return A.sb.from('menu').update({ sort_order: x.order }).eq('id', x.id).then(function (r) { if (!r.error) byId[x.id].sort_order = x.order; return r; });
    });
    var bad = res.filter(function (r) { return r.error; });
    if (bad.length) { A.setLoading(btn, false); A.toast('Couldn’t save the order of ' + plural(bad.length, 'product') + ': ' + errMsg(bad[0].error), 'error'); return; }
    ui.reorder = null;
    ui.sort = 'order';
    A.toast('Order saved', 'success');
    renderAll();
  }
  var dragId = null;
  function onDragStart(e) {
    var li = e.target.closest && e.target.closest('[data-ro-id]');
    if (!li || !ui.reorder) return;
    dragId = li.getAttribute('data-ro-id');
    li.classList.add('dragging');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); } catch (x) { /* ignore */ }
  }
  function onDragOver(e) {
    if (!dragId) return;
    var li = e.target.closest && e.target.closest('[data-ro-id]');
    if (!li) return;
    e.preventDefault();
    root.querySelectorAll('.pp-ro-row.over').forEach(function (x) { if (x !== li) x.classList.remove('over'); });
    li.classList.add('over');
  }
  function onDrop(e) {
    if (!dragId) return;
    var li = e.target.closest && e.target.closest('[data-ro-id]');
    e.preventDefault();
    var ids = ui.reorder ? ui.reorder.ids : [];
    var from = ids.indexOf(dragId), to = li ? ids.indexOf(li.getAttribute('data-ro-id')) : -1;
    dragId = null;
    if (from !== -1 && to !== -1) moveReorder(from, to); else renderResults();
  }
  function onDragEnd() { if (dragId) { dragId = null; if (ui.reorder) renderResults(); } }

  function cardHtml(p) {
    var sub = subOf(p), main = mainOf(p), photo = photoOf(p), on = p.is_available !== false, n = S.sold[p.id] || 0;
    var out = soldOut(p), sale = !p.hide_price && saleOn(p), shop = !p.is_campaign;
    var tag = out ? '<span class="pp-tag out">Sold out</span>' : !p.image_url ? '<span class="pp-tag warn" title="Showing the subcategory photo">No own photo</span>' : '';
    var left = (p.is_featured && shop ? '<span class="pp-tag feat" title="Shows in Featured on the app’s Home">★ Featured</span>' : '') +
      (sale ? '<span class="pp-tag sale">−' + salePct(p.price, p.sale_price) + '%</span>' : '') +
      (p.rating ? '<span class="pp-tag">★ ' + Number(p.rating).toFixed(1) + '</span>' : '');
    var picked = shop && ui.sel.has(p.id);
    return '<article class="pp-card' + (out ? ' off' : '') + (shop ? ' pickable' : '') + (picked ? ' picked' : '') + '">' +
      (shop ? '<label class="pp-pick" title="Select for bulk actions"><input type="checkbox" data-pick-id="' + esc(p.id) + '"' + (picked ? ' checked' : '') + ' aria-label="Select ' + esc(p.name) + '"></label>' : '') +
      '<button type="button" class="pp-img" data-edit="' + esc(p.id) + '" aria-label="Edit ' + esc(p.name) + '" style="background:' + esc(colorOf(p)) + '1a">' +
        (photo ? '<img src="' + esc(photo) + '" alt="" loading="lazy"' + (p.image_url ? '' : ' class="fallback"') + ' data-pid="' + esc(p.id) + '">' : '<span class="pp-noimg">' + esc((p.name || '?').charAt(0)) + '</span>') +
        '<span class="pp-badges"><span class="pp-tags-l">' + left + '</span>' + tag + '</span>' +
        (p.images && p.images.length ? '<span class="pp-tag pp-morepics" title="' + plural(p.images.length, 'more photo') + '">+' + p.images.length + ' photo' + (p.images.length === 1 ? '' : 's') + '</span>' : '') +
      '</button>' +
      '<div class="pp-body"><b>' + esc(p.name) + '</b>' +
        (p.is_campaign
          ? '<small style="color:#C8102E;font-weight:700">Christmas pre-order · no delivery</small>'
          : '<small>' + esc(main ? main.name : 'No category') + (sub && sub.parent_id ? ' › ' + esc(sub.name) : '') +
              (catHidden(p.category_id) ? ' <span class="pp-tag" style="position:static;display:inline-block;background:#E4E4EA;color:#4A4B57" title="Its category (or one it sits in) is hidden, so customers can’t see this product">Hidden</span>' : '') + '</small>') +
        (shop && p.badges && p.badges.length ? '<div class="pp-bdgs">' + p.badges.map(function (b) { return '<span>' + esc(b) + '</span>'; }).join('') + '</div>' : '') +
        '<div class="pp-row"><span class="pp-price">' + (p.hide_price ? 'Price on request'
          : sale ? '<s>' + esc(naira(p.price)) + '</s> ' + esc(naira(p.sale_price)) : esc(naira(p.price))) + '</span><span class="pp-sold">' + n + ' sold · 30d</span></div>' +
        (sale && p.sale_ends_at ? '<small class="pp-saleend">Sale ends ' + esc(A.formatDate(p.sale_ends_at)) + '</small>' : '') +
        (shop && p.stock_qty != null ? '<small class="pp-stockn' + (p.stock_qty === 0 ? ' zero' : p.stock_qty <= 5 ? ' low' : '') + '">' + (p.stock_qty === 0 ? 'Sold out · 0 left' : esc(A.formatNumber(p.stock_qty)) + ' in stock') + '</small>' : '') +
        (!p.is_campaign && (p.delivery_fee != null || p.delivery_note || p.affiliate_rate != null)
          ? '<div class="pp-custom">' +
              (p.delivery_fee != null ? '<span>Delivery ' + esc(naira(p.delivery_fee)) + '</span>' : '') +
              (p.delivery_note ? '<span>' + esc(p.delivery_note.replace(/ delivery$/i, '')) + '</span>' : '') +
              (p.affiliate_rate != null ? '<span>Affiliate ' + esc(String(Math.round(Number(p.affiliate_rate) * 1000) / 10)) + '%</span>' : '') +
            '</div>'
          : '') +
        (function () {
          if (p.is_campaign) return '';
          var extra = extraFor(p);
          if (!extra.length) return '';
          return '<div class="pp-custom pp-extra">' +
            extra.map(function (id) { var c = S.catById[id]; return '<span title="Also shows in ' + esc(fullPath(c)) + '">+ ' + esc(c.name) + '</span>'; }).join('') +
            '</div>';
        })() +
        '<div class="pp-row"><button type="button" class="pp-switch" role="switch" aria-checked="' + on + '" data-stock="' + esc(p.id) + '" aria-label="' + esc(p.name) + ' in stock"><i></i>' + (on ? 'In stock' : 'Sold out') + '</button>' +
          '<span class="pp-card-acts">' + (shop ? '<button type="button" class="cg-icon sm" data-dup="' + esc(p.id) + '" aria-label="Duplicate ' + esc(p.name) + '" title="Duplicate">⧉</button>' : '') +
          '<button type="button" class="btn btn-ghost btn-sm" data-edit="' + esc(p.id) + '">Edit</button></span></div>' +
        (hasOptionsUI(p) ? '<button type="button" class="btn btn-ghost btn-sm pp-optbtn" data-options="' + esc(p.id) + '" style="margin-top:6px;width:100%;justify-content:center">Sizes &amp; options</button>' : '') +
        '</div></article>';
  }

  function onImgError(e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-pid')) return;
    var span = document.createElement('span'); span.className = 'pp-noimg'; span.textContent = '•';
    img.replaceWith(span);
  }

  async function toggleStock(p, btn) {
    var next = p.is_available === false;
    btn.disabled = true;
    var res = await A.sb.from('menu').update({ is_available: next }).eq('id', p.id).select('id,is_available').single();
    btn.disabled = false;
    if (res.error) {
      A.toast(missingColumn(res.error) ? 'Run the updated supabase/schema.sql first to turn on “Sold out”.' : 'Couldn’t update: ' + errMsg(res.error), 'error');
      return;
    }
    p.is_available = res.data.is_available;
    A.toast(next ? p.name + ' is back in stock' : p.name + ' now shows as sold out in the app', 'success');
    renderAll();
  }

  /* ---------------- Clicks ---------------- */

  function onClick(e) {
    var b = e.target.closest('button');
    if (!b || !root.contains(b) || b.disabled) return;
    var v;
    if ((v = b.getAttribute('data-tab'))) { ui.tab = v; ui.reorder = null; renderAll(); return; }
    if (b.hasAttribute('data-export')) return exportCsv();
    if (b.hasAttribute('data-import')) return pickImport();
    if ((v = b.getAttribute('data-dup'))) { var pd = S.products.find(function (x) { return x.id === v; }); if (pd) duplicateProduct(pd, b); return; }
    if ((v = b.getAttribute('data-bulk-do'))) return bulkAction(v, b);
    if (b.hasAttribute('data-sel-clear')) { ui.sel.clear(); renderResults(); return; }
    if (b.hasAttribute('data-reorder')) return startReorder();
    if (b.hasAttribute('data-ro-cancel')) { ui.reorder = null; renderResults(); return; }
    if (b.hasAttribute('data-ro-save')) return saveReorder(b);
    if (b.hasAttribute('data-ro-az')) {
      var byN = {}; S.products.forEach(function (x) { byN[x.id] = x.name; });
      ui.reorder.ids.sort(function (a, c) { return String(byN[a]).localeCompare(String(byN[c])); });
      renderResults(); return;
    }
    if ((v = b.getAttribute('data-ro-move'))) { moveReorder(Number(v), Number(v) + Number(b.getAttribute('data-dir')), b.getAttribute('data-dir')); return; }
    if (b.hasAttribute('data-new')) return openProduct(null);
    if (b.hasAttribute('data-new-xmas')) return openProduct(null, { giving: true });
    if (b.hasAttribute('data-new-addon')) return openAddon(null);
    if ((v = b.getAttribute('data-edit'))) { var p = S.products.find(function (x) { return x.id === v; }); if (p) openProduct(p); return; }
    if ((v = b.getAttribute('data-stock'))) { var ps = S.products.find(function (x) { return x.id === v; }); if (ps) toggleStock(ps, b); return; }
    if ((v = b.getAttribute('data-options'))) { var po = S.products.find(function (x) { return x.id === v; }); if (po) openOptions(po, function () { renderResults(); }); return; }
    if (b.hasAttribute('data-chip')) { ui.chip = b.getAttribute('data-chip'); ui.limit = PAGE; ui.reorder = null; renderAll(); return; }
    if (b.hasAttribute('data-more')) { ui.limit += PAGE; renderResults(); return; }
    if ((v = b.getAttribute('data-aedit'))) { var c = S.customs.find(function (x) { return x.id === v; }); if (c) openAddon(c); return; }
    if ((v = b.getAttribute('data-adel'))) { var cd = S.customs.find(function (x) { return x.id === v; }); if (cd) deleteAddon(cd); return; }
  }
  function onInput(e) {
    if (e.target.matches('[data-q]')) { ui.q = e.target.value; ui.limit = PAGE; ui.reorder = null; renderResultsSoon(); }
  }
  var renderResultsSoon = A.debounce(function () { if (root && root.querySelector('[data-results]')) renderResults(); }, 150);
  function onChange(e) {
    var t = e.target;
    if (t.matches('[data-main]')) { ui.main = t.value; ui.sub = ''; ui.limit = PAGE; ui.reorder = null; renderAll(); var m = root.querySelector('[data-main]'); if (m) m.focus(); }
    else if (t.matches('[data-sub]')) { ui.sub = t.value; ui.limit = PAGE; ui.reorder = null; renderResults(); }
    else if (t.matches('[data-sort]')) { ui.sort = t.value; renderResults(); }
    else if (t.matches('[data-pick-id]')) {
      var id = t.getAttribute('data-pick-id');
      if (t.checked) ui.sel.add(id); else ui.sel['delete'](id);
      var card = t.closest('.pp-card'); if (card) card.classList.toggle('picked', t.checked);
      var all = root.querySelector('[data-sel-all]');
      if (all) all.checked = filtered().every(function (p) { return ui.sel.has(p.id); });
      renderBulk();
    }
    else if (t.matches('[data-sel-all]')) {
      filtered().forEach(function (p) { if (t.checked) ui.sel.add(p.id); else ui.sel['delete'](p.id); });
      root.querySelectorAll('[data-pick-id]').forEach(function (c) { c.checked = ui.sel.has(c.getAttribute('data-pick-id')); var cd = c.closest('.pp-card'); if (cd) cd.classList.toggle('picked', c.checked); });
      renderBulk();
    }
  }

  /* ---------------- Bulk actions ---------------- */

  function selectedProducts() {
    var out = [];
    S.products.forEach(function (p) { if (ui.sel.has(p.id) && !p.is_campaign) out.push(p); });
    // Forget ids that are gone (deleted elsewhere).
    if (out.length !== ui.sel.size) ui.sel = new Set(out.map(function (p) { return p.id; }));
    return out;
  }
  function renderBulk() {
    var box = root && root.querySelector('[data-bulk]');
    if (!box) return;
    var n = ui.reorder ? 0 : selectedProducts().length;
    if (!n) { box.innerHTML = ''; return; }
    var B = function (act, label, extra) { return '<button type="button" class="btn btn-ghost btn-sm" data-bulk-do="' + act + '"' + (extra || '') + '>' + label + '</button>'; };
    box.innerHTML = '<div class="pp-bulk" role="region" aria-label="Bulk actions">' +
      '<span class="pp-bulk-n" aria-live="polite"><b>' + n + '</b> selected</span>' +
      '<button type="button" class="btn btn-ghost btn-sm pp-bulk-clear" data-sel-clear>Clear</button>' +
      '<span class="pp-bulk-acts">' +
        B('instock', 'Mark in stock') + B('soldout', 'Mark sold out') + B('feature', '★ Feature') + B('unfeature', 'Unfeature') +
        B('move', 'Move to category…') + B('price', 'Change price…') + B('stock', 'Set stock…') +
        B('delete', 'Delete…', ' style="color:var(--red)"') +
      '</span></div>';
  }
  /** Same change for many products: .in('id', …) in chunks of 100. Returns { done: ids, error }. */
  async function bulkUpdate(ids, patch) {
    var done = [], error = null;
    for (var i = 0, parts = chunks(ids, 100); i < parts.length; i++) {
      var res = await A.sb.from('menu').update(patch).in('id', parts[i]);
      if (res.error) { error = res.error; break; }
      done = done.concat(parts[i]);
    }
    var byId = {}; done.forEach(function (id) { byId[id] = true; });
    S.products.forEach(function (p) { if (byId[p.id]) Object.assign(p, patch); });
    return { done: done, error: error };
  }
  function finishBulk(r, okMsg, total) {
    if (r.error) A.toast((r.done.length ? 'Updated ' + r.done.length + ' of ' + total + '. ' : '') + 'Couldn’t update the rest: ' + errMsg(r.error), 'error');
    else A.toast(okMsg, 'success');
    if (!r.error) ui.sel.clear();
    renderAll();
  }
  async function bulkAction(act, btn) {
    var list = selectedProducts(), ids = list.map(function (p) { return p.id; }), n = ids.length;
    if (!n) return;
    var needTools = ['feature', 'unfeature', 'stock'].indexOf(act) !== -1;
    if (needTools && S.noTools) { toolsWarning(); return; }
    var r;
    if (act === 'instock' || act === 'soldout') {
      var on = act === 'instock';
      A.setLoading(btn, true, 'Saving…');
      r = await bulkUpdate(ids, { is_available: on });
      var zero = on ? list.filter(function (p) { return p.stock_qty === 0; }).length : 0;
      finishBulk(r, on ? plural(n, 'product') + ' marked in stock' + (zero ? '. ' + plural(zero, 'product') + ' still show Sold out because their stock count is 0: use “Set stock…”.' : '') : plural(n, 'product') + ' marked sold out', n);
      return;
    }
    if (act === 'feature' || act === 'unfeature') {
      A.setLoading(btn, true, 'Saving…');
      r = await bulkUpdate(ids, { is_featured: act === 'feature' });
      finishBulk(r, act === 'feature' ? plural(n, 'product') + ' now in Featured on the app’s Home' : plural(n, 'product') + ' removed from Featured', n);
      return;
    }
    if (act === 'move') return bulkMove(list);
    if (act === 'price') return bulkPrice(list);
    if (act === 'stock') return bulkStock(list);
    if (act === 'delete') return bulkDelete(list);
  }
  function bulkMove(list) {
    var f = document.createElement('form'); f.className = 'cg-form'; f.noValidate = true;
    f.innerHTML = '<div class="field"><label for="pp-bm-cat">Move ' + plural(list.length, 'product') + ' to</label>' +
      '<select id="pp-bm-cat" class="select" name="cat"><option value="">Choose a category…</option>' +
        allShopCats().map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(fullPath(c)) + '</option>'; }).join('') + '</select>' +
      '<span class="cg-help">This becomes their main category. “Also show in” categories stay as they are.</span>' +
      '<span class="cg-err" data-err="cat" role="alert"></span></div><button type="submit" hidden></button>';
    var warn = function () {
      var id = f.elements.cat.value, el = f.querySelector('[data-err="cat"]');
      el.innerHTML = id && levelWarning(id) ? levelWarning(id) : '';
      el.style.color = '#B45309';
    };
    f.elements.cat.addEventListener('change', warn);
    async function go(close) {
      var id = f.elements.cat.value;
      if (!id) { f.elements.cat.focus(); return; }
      var r = await bulkUpdate(list.map(function (p) { return p.id; }), { category_id: id });
      close();
      finishBulk(r, plural(r.done.length, 'product') + ' moved to ' + fullPath(S.catById[id]), list.length);
    }
    var mm = A.modal({ title: 'Move to category', body: f, actions: [
      { label: 'Cancel', variant: 'ghost', onClick: function (close) { close(); } },
      { label: 'Move', variant: 'primary', loadingLabel: 'Moving…', onClick: function (close) { return go(close); } }
    ] });
    f.addEventListener('submit', function (e) { e.preventDefault(); mm.el.querySelector('.modal-actions .btn-primary').click(); });
  }
  function bulkPrice(list) {
    var f = document.createElement('form'); f.className = 'cg-form'; f.noValidate = true;
    f.innerHTML =
      '<div class="field"><span class="cg-lbl" id="pp-bp-l">How to change the price of ' + plural(list.length, 'product') + '</span>' +
        '<div class="pp-bp-modes" role="radiogroup" aria-labelledby="pp-bp-l">' +
          [['set', 'Set to ₦'], ['pct_up', 'Raise by %'], ['pct_down', 'Lower by %'], ['amt_up', 'Raise by ₦'], ['amt_down', 'Lower by ₦']].map(function (o, i) {
            return '<label class="pp-addon"><input type="radio" name="mode" value="' + o[0] + '"' + (i === 0 ? ' checked' : '') + '> ' + o[1] + '</label>';
          }).join('') + '</div></div>' +
      '<div class="field"><label for="pp-bp-v">Amount</label><input id="pp-bp-v" name="val" class="input" inputmode="decimal" autocomplete="off" placeholder="e.g. 3500">' +
        '<span class="cg-help">Prices are rounded to whole naira and never go below ₦0. A sale price that would no longer be below the new price is removed.</span>' +
        '<span class="cg-err" data-err="val" role="alert"></span></div>' +
      '<div class="field"><span class="cg-lbl">Preview</span><div class="pp-bp-prev" data-prev aria-live="polite"><span class="cg-help">Enter an amount.</span></div></div>' +
      '<button type="submit" hidden></button>';
    function newPrice(p) {
      var mode = f.elements.mode.value, raw = String(f.elements.val.value).replace(/[,\s₦%]/g, ''), v = Number(raw);
      if (!raw || !isFinite(v) || v < 0) return null;
      var old = Number(p.price) || 0, x;
      if (mode === 'set') x = v;
      else if (mode === 'pct_up') x = old * (1 + v / 100);
      else if (mode === 'pct_down') x = old * (1 - v / 100);
      else if (mode === 'amt_up') x = old + v;
      else x = old - v;
      return Math.max(0, Math.round(x));
    }
    function paint() {
      var box = f.querySelector('[data-prev]'), sample = list.slice(0, 4);
      if (newPrice(list[0]) == null) { box.innerHTML = '<span class="cg-help">Enter an amount.</span>'; return; }
      var drops = list.filter(function (p) { var np = newPrice(p); return p.sale_price != null && Number(p.sale_price) >= np; }).length;
      box.innerHTML = sample.map(function (p) {
        return '<div><span>' + esc(p.name) + '</span><b>' + esc(naira(p.price)) + ' → ' + esc(naira(newPrice(p))) + '</b></div>';
      }).join('') + (list.length > sample.length ? '<small>…and ' + plural(list.length - sample.length, 'more product') + '</small>' : '') +
        (drops ? '<small class="pp-bp-warn">' + plural(drops, 'sale') + ' will be removed (sale price no longer below the price).</small>' : '');
    }
    f.addEventListener('input', function () { f.querySelector('[data-err="val"]').textContent = ''; paint(); });
    f.addEventListener('change', paint);
    async function go(close) {
      if (newPrice(list[0]) == null) { f.querySelector('[data-err="val"]').textContent = 'Enter an amount, e.g. 3500 or 10.'; f.elements.val.focus(); return; }
      var rows = list.map(function (p) {
        var np = newPrice(p), patch = { price: np };
        if (p.sale_price != null && Number(p.sale_price) >= np) { patch.sale_price = null; patch.sale_ends_at = null; }
        return { p: p, patch: fitPayload(patch) };
      }).filter(function (x) { return Number(x.p.price) !== x.patch.price || 'sale_price' in x.patch; });
      // Each product gets its own price: small parallel batches of single-row updates.
      var res = await inBatches(rows, 10, function (x) {
        return A.sb.from('menu').update(x.patch).eq('id', x.p.id).then(function (r) { if (!r.error) Object.assign(x.p, x.patch); return r; });
      });
      var bad = res.filter(function (r) { return r.error; });
      close();
      if (bad.length) A.toast('Updated ' + (rows.length - bad.length) + ' of ' + rows.length + '. Couldn’t update the rest: ' + errMsg(bad[0].error), 'error');
      else { A.toast(rows.length ? 'New prices saved for ' + plural(rows.length, 'product') : 'No prices changed', 'success'); ui.sel.clear(); }
      renderAll();
    }
    var mm = A.modal({ title: 'Change price', body: f, actions: [
      { label: 'Cancel', variant: 'ghost', onClick: function (close) { close(); } },
      { label: 'Apply', variant: 'primary', loadingLabel: 'Saving…', onClick: function (close) { return go(close); } }
    ] });
    f.addEventListener('submit', function (e) { e.preventDefault(); mm.el.querySelector('.modal-actions .btn-primary').click(); });
  }
  function bulkStock(list) {
    var f = document.createElement('form'); f.className = 'cg-form'; f.noValidate = true;
    f.innerHTML =
      '<div class="field"><label for="pp-bs-v">Stock for ' + plural(list.length, 'product') + '</label>' +
        '<input id="pp-bs-v" name="qty" class="input" inputmode="numeric" autocomplete="off" placeholder="e.g. 20">' +
        '<span class="cg-err" data-err="qty" role="alert"></span></div>' +
      '<label style="display:flex;gap:8px;align-items:center;font-weight:700"><input type="checkbox" name="none"> Not counted (no stock limit)</label>' +
      '<span class="cg-help">The count goes down by itself when orders are paid. At 0 the app shows Sold out.</span>' +
      '<button type="submit" hidden></button>';
    f.elements.none.addEventListener('change', function () { f.elements.qty.disabled = this.checked; });
    async function go(close) {
      var none = f.elements.none.checked, raw = f.elements.qty.value.replace(/[,\s]/g, ''), q = Number(raw);
      if (!none && (!raw || !isFinite(q) || q < 0 || Math.round(q) !== q)) { f.querySelector('[data-err="qty"]').textContent = 'Enter a whole number, 0 or more, or tick “Not counted”.'; f.elements.qty.focus(); return; }
      var r = await bulkUpdate(list.map(function (p) { return p.id; }), { stock_qty: none ? null : q });
      close();
      finishBulk(r, none ? 'Stock no longer counted for ' + plural(r.done.length, 'product') : 'Stock set to ' + q + ' for ' + plural(r.done.length, 'product'), list.length);
    }
    var mm = A.modal({ title: 'Set stock', body: f, actions: [
      { label: 'Cancel', variant: 'ghost', onClick: function (close) { close(); } },
      { label: 'Save', variant: 'primary', loadingLabel: 'Saving…', onClick: function (close) { return go(close); } }
    ] });
    f.addEventListener('submit', function (e) { e.preventDefault(); mm.el.querySelector('.modal-actions .btn-primary').click(); });
  }
  async function bulkDelete(list) {
    var names = list.slice(0, 8).map(function (p) { return '<li>' + esc(p.name) + '</li>'; }).join('') + (list.length > 8 ? '<li>…and ' + (list.length - 8) + ' more</li>' : '');
    var ok = await A.confirm('<p>Delete <b>' + plural(list.length, 'product') + '</b>? They disappear from the app. Past orders keep their details. This can’t be undone.</p>' +
      '<ul class="pp-del-list">' + names + '</ul><p class="cg-help">Tip: to hide them for a while, use “Mark sold out” instead.</p>',
      { html: true, danger: true, confirmLabel: 'Delete ' + plural(list.length, 'product') });
    if (!ok) return;
    var ids = list.map(function (p) { return p.id; }), done = [], error = null;
    for (var i = 0, parts = chunks(ids, 100); i < parts.length; i++) {
      var res = await A.sb.from('menu').delete().in('id', parts[i]);
      if (res.error) { error = res.error; break; }
      done = done.concat(parts[i]);
    }
    var gone = {}; done.forEach(function (id) { gone[id] = true; ui.sel['delete'](id); });
    S.products = S.products.filter(function (x) { return !gone[x.id]; });
    S.links = S.links.filter(function (l) { return !gone[l.menu_id]; });
    S.packs = S.packs.filter(function (k) { return !gone[k.menu_id]; });
    S.extraCats = S.extraCats.filter(function (l) { return !gone[l.menu_id]; });
    S.optGroups = S.optGroups.filter(function (g) { return !gone[g.menu_id]; });
    if (error) A.toast((done.length ? 'Deleted ' + done.length + ' of ' + ids.length + '. ' : '') + 'Couldn’t delete the rest: ' + errMsg(error), 'error');
    else { A.toast('Deleted ' + plural(done.length, 'product'), 'success'); ui.sel.clear(); }
    renderAll();
  }

  /* ---------------- Duplicate ---------------- */

  /** Copies a product with its options, add-ons and extra categories, then opens the copy. */
  async function duplicateProduct(p, btn) {
    if (btn) A.setLoading(btn, true, '…');
    var problems = [];
    try {
      var row = {};
      Object.keys(p).forEach(function (k) { if (k !== 'id' && k !== 'created_at') row[k] = p[k]; });
      row.name = freeName(p.name + ' (copy)');
      row.is_featured = false;
      row.images = (p.images || []).slice();
      row.badges = (p.badges || []).slice();
      if (S.cols.indexOf('is_available') === -1) delete row.is_available;
      fitPayload(row);
      var ins = await A.sb.from('menu').insert(row).select(S.cols).single();
      if (ins.error) { A.toast('Couldn’t duplicate: ' + errMsg(ins.error), 'error'); return; }
      var copy = normProduct(ins.data);
      S.products.push(copy);

      // Customer options (option_groups + their option_values).
      var src = await A.sb.from('option_groups').select('name,kind,required,max_length,placeholder,sort_order,max_select,min_days,option_values(name,price,hint,swatch,sort_order,max_qty)').eq('menu_id', p.id).order('sort_order');
      if (src.error) { if (!/option_groups/.test(errMsg(src.error))) problems.push('options'); }
      else {
        for (var k = 0; k < src.data.length; k++) {
          var sg = src.data[k];
          var gi = await A.sb.from('option_groups').insert({ menu_id: copy.id, name: sg.name, kind: sg.kind, required: sg.required, max_length: sg.max_length, placeholder: sg.placeholder, sort_order: sg.sort_order, max_select: sg.max_select == null ? null : sg.max_select, min_days: sg.min_days == null ? null : sg.min_days }).select('id,menu_id,name,required').single();
          if (gi.error) { problems.push('options'); break; }
          S.optGroups.push(gi.data);
          if ((sg.option_values || []).length) {
            var vi = await A.sb.from('option_values').insert(sg.option_values.map(function (ov) { return { group_id: gi.data.id, name: ov.name, price: ov.price, hint: ov.hint, swatch: ov.swatch, sort_order: ov.sort_order, max_qty: ov.max_qty || 10 }; }));
            if (vi.error) { problems.push('option choices'); break; }
          }
        }
      }
      // Add-ons.
      var links = linksFor(p.id).map(function (cid) { return { menu_id: copy.id, customization_id: cid }; });
      if (links.length) {
        var li = await A.sb.from('menu_customizations').insert(links);
        if (li.error) problems.push('add-ons'); else S.links = S.links.concat(links);
      }
      // "Also show in" (every menu_categories row of the original).
      var cats = S.extraCats.filter(function (l) { return l.menu_id === p.id; }).map(function (l) { return { menu_id: copy.id, category_id: l.category_id }; });
      if (cats.length) {
        var ci = await A.sb.from('menu_categories').insert(cats);
        if (ci.error) problems.push('“Also show in” categories'); else S.extraCats = S.extraCats.concat(cats);
      }
      if (problems.length) A.toast('Copied “' + p.name + '”, but its ' + problems.join(' and ') + ' couldn’t be copied. Add them in the editor.', 'error');
      else A.toast('Made a copy: “' + copy.name + '”', 'success');
      renderAll();
      openProduct(copy);
    } catch (e) {
      A.toast('Couldn’t duplicate: ' + errMsg(e), 'error');
    } finally {
      if (btn && btn.isConnected) A.setLoading(btn, false);
    }
  }

  /* ---------------- Product editor ---------------- */

  function openProduct(p, preset) {
    var editing = !!p;
    var startSub = editing ? subOf(p) : null;
    var draft = {
      name: editing ? p.name : '',
      price: editing ? String(Number(p.price) || '') : '',
      main: startSub ? rootCat(startSub).id : (ui.main || ''),
      sub: startSub && startSub.parent_id ? startSub.id : (!editing && ui.sub ? ui.sub : ''),
      description: editing ? (p.description || '') : '',
      on: editing ? p.is_available !== false : true,
      // "Price on request": the app hides the price and customers enquire instead of paying.
      hidePrice: editing ? !!p.hide_price : false,
      hideTouched: editing,
      giving: editing ? !!p.is_campaign : !!(preset && preset.giving),
      fee: editing && p.delivery_fee != null && !p.is_campaign ? String(Number(p.delivery_fee)) : '',
      when: editing ? (p.delivery_note || '') : '',
      rate: editing && p.affiliate_rate != null ? String(Math.round(Number(p.affiliate_rate) * 1000) / 10) : '',
      rating: editing && p.rating != null ? String(p.rating) : '',
      calories: editing && p.calories != null ? String(p.calories) : '',
      protein: editing && p.protein != null ? String(p.protein) : '',
      addons: editing ? linksFor(p.id) : [],
      // "Also show in" (menu_categories) and bulk packs (bulk_packs); prices kept as typed text.
      extras: editing ? extraFor(p) : [],
      packs: editing ? packsFor(p.id).map(function (k) { return { id: k.id, name: k.name, price: String(Number(k.price)) }; }) : [],
      // Product tools: sale (price kept as typed text, end as a Lagos calendar day), stock count, badges,
      // Featured and the extra photos ({ url } saved, or { objUrl, upload } while a new one goes up).
      sale: editing && p.sale_price != null ? String(Number(p.sale_price)) : '',
      saleEnds: editing && p.sale_price != null && p.sale_ends_at ? A.lagosDateKey(p.sale_ends_at) : '',
      stock: editing && p.stock_qty != null ? String(p.stock_qty) : '',
      badges: editing ? (p.badges || []).slice(0, MAX_BADGES) : [],
      featured: editing ? !!p.is_featured : false,
      pics: editing ? (p.images || []).map(function (u) { return { url: u }; }) : [],
      file: null, objUrl: null, removed: false
    };
    var startSaleEnds = draft.saleEnds;
    /** Everything the admin can change, to tell whether there are unsaved changes. */
    function snapshot() {
      return JSON.stringify([draft.name, draft.price, draft.main, draft.sub, draft.description, draft.on, draft.hidePrice, draft.giving,
        draft.fee, draft.when, draft.rate, draft.rating, draft.calories, draft.protein, draft.addons.slice().sort(),
        draft.extras.slice().sort(), draft.packs.map(function (k) { return [k.id || '', k.name, k.price]; }), !!draft.file, draft.removed,
        draft.sale, draft.saleEnds, draft.stock, draft.badges, draft.featured, draft.pics.map(function (x) { return x.url || x.objUrl || ''; })]);
    }
    var initialSnap = snapshot();
    function isDirty() { return snapshot() !== initialSnap; }
    var currentUrl = editing ? p.image_url : null;
    var uid = 'pp' + Math.random().toString(36).slice(2, 8);
    // Sale, photos, stock, badges and Featured are for normal products, not Christmas pre-orders.
    var hideN = draft.giving ? ' style="display:none"' : '';
    var form = document.createElement('form');
    form.className = 'cg-form';
    form.noValidate = true;

    function mainOptions() {
      return '<option value="">Choose a category</option>' + S.mains.map(function (m) {
        return '<option value="' + esc(m.id) + '"' + (draft.main === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>';
      }).join('');
    }
    function subOptions() {
      if (!draft.main) return '<option value="">Choose a category first</option>';
      // Every level inside the category (subcategory › group › section), indented.
      if (!(S.subsBy[draft.main] || []).length) return '<option value="">This category has no subcategories yet</option>';
      return '<option value="">Choose where it goes</option>' + branchOptions(draft.main, draft.sub);
    }
    function addonChips(type) {
      var list = S.customs.filter(function (c) { return c.type === type; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      if (!list.length) return '<span class="cg-help">None yet.</span>';
      return list.map(function (c) {
        var on = draft.addons.indexOf(c.id) !== -1;
        return '<button type="button" class="pp-addon" aria-pressed="' + on + '" data-addon="' + esc(c.id) + '">' + esc(c.name) + ' <small>' + (Number(c.price) ? '+' + esc(naira(c.price)) : 'free') + '</small></button>';
      }).join('');
    }

    form.innerHTML =
      '<div class="field"><span class="cg-lbl" id="' + uid + '-pl">Photo</span>' +
        '<div class="pp-up" role="group" aria-labelledby="' + uid + '-pl"><div class="pp-up-prev" data-prev></div>' +
          '<div class="cg-drop" data-drop><span>Drag a photo here or choose one. A clear photo on a plain background sells best.</span>' +
            '<div class="cg-drop-btns"><label class="btn btn-ghost btn-sm" for="' + uid + '-file" tabindex="0" role="button">Choose photo</label>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-remove>Remove</button></div>' +
            '<input type="file" id="' + uid + '-file" class="cg-file" accept="image/jpeg,image/png,image/webp">' +
            '<span class="cg-help">If you skip this, the app shows the subcategory photo.</span>' +
            '<span class="cg-err" data-photo-err role="alert"></span></div></div></div>' +
      '<div class="field" data-normal' + hideN + '><span class="cg-lbl" id="' + uid + '-gl">More photos <span class="cg-opt">(optional, up to ' + MAX_PHOTOS + ')</span></span>' +
        '<div class="pp-gal" role="list" aria-labelledby="' + uid + '-gl" data-gal></div>' +
        '<input type="file" id="' + uid + '-gfile" class="cg-file" accept="image/jpeg,image/png,image/webp" multiple data-gal-file>' +
        '<span class="cg-help">Customers swipe through these after the main photo. Use ◀ ▶ to change their order.</span>' +
        '<span class="cg-err" data-gal-err role="alert"></span></div>' +
      '<div class="field"><label for="' + uid + '-name">Name <span class="cg-req" aria-hidden="true">*</span></label>' +
        '<input id="' + uid + '-name" name="name" class="input" maxlength="120" autocomplete="off" autofocus placeholder="e.g. Chapman – 50cl Bottle" value="' + esc(draft.name) + '">' +
        '<span class="cg-err" data-err="name" role="alert"></span></div>' +
      '<div class="field"><label for="' + uid + '-price">Price <span class="cg-req" aria-hidden="true" data-price-req' + (draft.hidePrice ? ' hidden' : '') + '>*</span></label>' +
        '<div class="pp-money"><span aria-hidden="true">₦</span><input id="' + uid + '-price" name="price" class="input" inputmode="decimal" autocomplete="off" value="' + esc(draft.price) + '"></div>' +
        '<span class="cg-help" data-price-help' + (draft.hidePrice ? '' : ' hidden') + '>Not shown to customers while “Price on request” is on. You can leave it empty.</span>' +
        '<span class="cg-err" data-err="price" role="alert"></span></div>' +
      '<div class="pp-avail"><div><b>Price on request</b>' +
        '<small>Hide the price everywhere in the app. Customers can’t pay online; they send an enquiry (cakes) or ask on WhatsApp, and you agree the price with them. Works without a new app build.</small></div>' +
        '<button type="button" class="pp-switch" role="switch" aria-checked="' + draft.hidePrice + '" data-hide-price aria-label="Price on request"><i></i></button></div>' +
      '<fieldset class="pp-dlv" data-normal' + hideN + '><legend>Sale</legend>' +
        '<div class="pp-two">' +
          '<div class="field"><label for="' + uid + '-sale">Sale price <span class="cg-opt">(optional)</span></label>' +
            '<div class="pp-money"><span aria-hidden="true">₦</span><input id="' + uid + '-sale" name="sale" class="input" inputmode="decimal" autocomplete="off" placeholder="No sale" value="' + esc(draft.sale) + '" aria-describedby="' + uid + '-salenote"></div>' +
            '<span class="cg-err" data-err="sale" role="alert"></span></div>' +
          '<div class="field"><label for="' + uid + '-ends">Sale ends <span class="cg-opt">(optional)</span></label>' +
            '<input id="' + uid + '-ends" name="saleEnds" type="date" class="input" value="' + esc(draft.saleEnds) + '" aria-describedby="' + uid + '-salenote">' +
            '<span class="cg-err" data-err="saleEnds" role="alert"></span></div>' +
        '</div>' +
        '<div class="pp-sale-note"><span class="cg-help" id="' + uid + '-salenote" data-sale-note aria-live="polite"></span>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-sale-clear>Remove sale</button></div>' +
      '</fieldset>' +
      // Delivery and affiliate commission for this product (hidden for Christmas pre-orders: no delivery, no commission).
      '<fieldset class="pp-dlv" data-dlv' + (draft.giving ? ' style="display:none"' : '') + '><legend>Delivery &amp; affiliate</legend>' +
        '<div class="pp-three">' +
          '<div class="field"><label for="' + uid + '-fee">Delivery fee</label>' +
            '<div class="pp-money"><span aria-hidden="true">₦</span><input id="' + uid + '-fee" name="fee" class="input" inputmode="decimal" autocomplete="off" value="' + esc(draft.fee) + '" data-fee-ph></div>' +
            '<span class="cg-help" data-fee-help></span><span class="cg-err" data-err="fee" role="alert"></span></div>' +
          '<div class="field"><label for="' + uid + '-when">When it arrives</label>' +
            '<select id="' + uid + '-when" name="when" class="select">' + DELIVERY_TIMES.map(function (t) {
              return '<option value="' + esc(t) + '"' + (draft.when === t ? ' selected' : '') + '>' + (t ? esc(t) : 'Same as its category') + '</option>';
            }).join('') + (draft.when && DELIVERY_TIMES.indexOf(draft.when) === -1 ? '<option value="' + esc(draft.when) + '" selected>' + esc(draft.when) + '</option>' : '') + '</select></div>' +
          '<div class="field"><label for="' + uid + '-rate">Affiliate earns</label>' +
            '<div class="pp-money pp-pct"><input id="' + uid + '-rate" name="rate" class="input" inputmode="decimal" autocomplete="off" placeholder="5" value="' + esc(draft.rate) + '"><span aria-hidden="true">%</span></div>' +
            '<span class="cg-help">Empty = standard 5%. 0 = no commission.</span><span class="cg-err" data-err="rate" role="alert"></span></div>' +
        '</div>' +
        '<span class="cg-help">An order pays the highest delivery fee of the products in it.</span>' +
      '</fieldset>' +
      '<div class="pp-avail" style="border:1.5px solid #F5C2C7;background:#FFF5F5"><div><b>Christmas pre-order product</b>' +
        '<small>For the Christmas campaign: shown on the app’s Christmas page (not in the normal menu), no delivery fee or address, and every one bought counts toward the 10,000 goal.</small></div>' +
        '<button type="button" class="pp-switch" role="switch" aria-checked="' + draft.giving + '" data-giving aria-label="Christmas pre-order product"><i></i></button></div>' +
      '<div class="pp-two" data-cats' + (draft.giving ? ' style="display:none"' : '') + '>' +
        '<div class="field"><label for="' + uid + '-main">Category <span class="cg-req" aria-hidden="true">*</span></label>' +
          '<select id="' + uid + '-main" name="main" class="select">' + mainOptions() + '</select>' +
          '<span class="cg-err" data-err="main" role="alert"></span></div>' +
        '<div class="field"><label for="' + uid + '-sub">Where it goes <span class="cg-req" aria-hidden="true">*</span></label>' +
          '<select id="' + uid + '-sub" name="sub" class="select"' + (draft.main ? '' : ' disabled') + '>' + subOptions() + '</select>' +
          '<span class="cg-help">Pick the most specific place, e.g. Fruits & Vegetables › Fruits › Bananas. Add new ones on the Categories page.</span>' +
          '<span class="cg-help" data-level-warn style="color:#B45309;font-weight:600"' + (levelWarning(draft.sub) ? '' : ' hidden') + '>' + levelWarning(draft.sub) + '</span>' +
          '<span class="cg-err" data-err="sub" role="alert"></span></div>' +
      '</div>' +
      '<div class="field" data-extra-wrap' + (draft.giving ? ' style="display:none"' : '') + '><label for="' + uid + '-extra">Also show in <span class="cg-opt">(optional)</span></label>' +
        '<div class="pp-addons" data-extra-chips></div>' +
        '<select id="' + uid + '-extra" class="select" data-extra-add></select>' +
        '<span class="cg-help">Other categories this product also appears in. The category above stays its main one (delivery, price on request, where its page sits).</span></div>' +
      '<div class="field"><label for="' + uid + '-desc">Description <span class="cg-opt">(optional)</span></label>' +
        '<textarea id="' + uid + '-desc" name="description" class="textarea" rows="3" maxlength="1000" placeholder="What it is, size, what makes it special">' + esc(draft.description) + '</textarea></div>' +
      '<div class="pp-avail"><div><b>In stock</b><small>Turn off to show “Sold out” in the app without deleting the product.</small></div>' +
        '<button type="button" class="pp-switch" role="switch" aria-checked="' + draft.on + '" data-on aria-label="In stock"><i></i></button></div>' +
      '<div class="field" data-normal' + hideN + '><label for="' + uid + '-stock">Stock quantity <span class="cg-opt">(optional)</span></label>' +
        '<input id="' + uid + '-stock" name="stock" class="input pp-stock-in" inputmode="numeric" autocomplete="off" placeholder="Not counted" value="' + esc(draft.stock) + '" aria-describedby="' + uid + '-stockhelp">' +
        '<span class="cg-help" id="' + uid + '-stockhelp">Leave empty if you don’t count this product. With a number, it goes down by itself when orders are paid (and back up if an order is cancelled or refunded). At 0 the app shows “Sold out”.</span>' +
        '<span class="cg-err" data-err="stock" role="alert"></span></div>' +
      '<div class="field" data-normal' + hideN + '><span class="cg-lbl" id="' + uid + '-bl">Badges <span class="cg-opt">(optional, up to ' + MAX_BADGES + ')</span></span>' +
        '<div class="pp-addons" role="group" aria-labelledby="' + uid + '-bl" data-badges></div>' +
        '<div class="pp-badge-add"><input class="input" data-badge-input maxlength="' + BADGE_LEN + '" autocomplete="off" placeholder="Add your own, e.g. Halal" aria-label="Your own badge (up to ' + BADGE_LEN + ' characters)">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-badge-add>' + I.plus + 'Add</button></div>' +
        '<span class="cg-err" data-badge-err role="alert"></span></div>' +
      '<div class="pp-avail" data-normal' + hideN + '><div><b>Featured</b><small>Show in Featured on the app’s Home.</small></div>' +
        '<button type="button" class="pp-switch" role="switch" aria-checked="' + draft.featured + '" data-featured aria-label="Show in Featured on the app’s Home"><i></i></button></div>' +
      '<div class="field"><span class="cg-lbl">Add-ons customers can pick <span class="cg-opt">(optional)</span></span>' +
        '<div class="pp-addons" data-group="topping"><span class="pp-addons-h">Add-ons</span>' + addonChips('topping') + '</div>' +
        '<div class="pp-addons" data-group="side"><span class="pp-addons-h">Extras</span>' + addonChips('side') + '</div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-add-addon style="align-self:flex-start">' + I.plus + 'New add-on</button></div>' +
      '<div class="field"><span class="cg-lbl">Customer options <span class="cg-opt">(e.g. cake size, flavour, message)</span></span>' +
        (editing
          ? '<div class="pp-optsum" data-optsum>' + optSummary(p.id) + '</div>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-edit-options style="align-self:flex-start">Edit sizes &amp; options</button>'
          : '<span class="cg-help">Save the product first, then you can add options like size and flavour.</span>') +
      '</div>' +
      '<details class="pp-more-fields"' + (draft.rating || draft.calories || draft.protein ? ' open' : '') + '><summary>Rating &amp; nutrition (optional)</summary><div class="pp-three">' +
        '<div class="field"><label for="' + uid + '-rating">Rating (0–5)</label><input id="' + uid + '-rating" name="rating" class="input" inputmode="decimal" value="' + esc(draft.rating) + '"><span class="cg-err" data-err="rating" role="alert"></span></div>' +
        '<div class="field"><label for="' + uid + '-cal">Calories</label><input id="' + uid + '-cal" name="calories" class="input" inputmode="numeric" value="' + esc(draft.calories) + '"><span class="cg-err" data-err="calories" role="alert"></span></div>' +
        '<div class="field"><label for="' + uid + '-pro">Protein (g)</label><input id="' + uid + '-pro" name="protein" class="input" inputmode="numeric" value="' + esc(draft.protein) + '"><span class="cg-err" data-err="protein" role="alert"></span></div>' +
      '</div></details>' +
      '<div class="field"><span class="cg-lbl">How it looks in the app</span><div class="pp-preview" data-preview></div></div>' +
      '<button type="submit" hidden aria-hidden="true" tabindex="-1"></button>';

    var $ = function (s) { return form.querySelector(s); };
    var input = $('.cg-file'), drop = $('[data-drop]'), errEl = $('[data-photo-err]');
    function chosenSub() { return draft.sub ? S.catById[draft.sub] : null; }
    function color() { var m = S.catById[draft.main]; return (m && m.color) || '#FE8C00'; }
    function previewSrc() {
      if (draft.objUrl) return draft.objUrl;
      if (!draft.removed && currentUrl) return currentUrl;
      var s = chosenSub(); return s && s.image_url ? s.image_url : null;
    }
    function paintPhoto() {
      var own = draft.objUrl || (!draft.removed && currentUrl);
      var src = previewSrc();
      $('[data-prev]').style.background = color() + '1a';
      $('[data-prev]').innerHTML = src ? '<img src="' + esc(src) + '" alt=""' + (own ? '' : ' class="fallback"') + '>' + (own ? '' : '<span class="pp-fb-note">Subcategory photo</span>') : '<span class="pp-noimg">' + esc((draft.name || '?').charAt(0)) + '</span>';
      $('[data-remove]').hidden = !own;
      paintPreview();
    }
    function numOf(v) { var s = String(v == null ? '' : v).replace(/[,\s₦]/g, ''); return s && isFinite(Number(s)) ? Number(s) : null; }
    /** The sale as it would be saved: { sale, pct } when a valid sale price is entered, else null. */
    function draftSale() {
      if (draft.giving || draft.hidePrice) return null;
      var pr = numOf(draft.price), sv = numOf(draft.sale);
      if (pr == null || sv == null || sv < 0 || !(sv < pr)) return null;
      if (draft.saleEnds && draft.saleEnds < A.lagosDateKey()) return null;
      return { sale: sv, pct: salePct(pr, sv) };
    }
    function paintSale() {
      var note = $('[data-sale-note]'), pr = numOf(draft.price), sv = numOf(draft.sale), ds = draftSale();
      var t;
      if (!String(draft.sale).trim()) t = 'No sale. Enter a lower price to put it on sale; clear it to end the sale.';
      else if (draft.hidePrice) t = 'Turn off “Price on request” to use a sale price.';
      else if (sv == null || sv < 0) t = 'Enter the sale price as a number, e.g. 3000.';
      else if (pr != null && !(sv < pr)) t = 'The sale price must be lower than the price (' + naira(pr) + ').';
      else if (draft.saleEnds && draft.saleEnds < A.lagosDateKey()) t = 'This sale ended on ' + A.formatDate(draft.saleEnds) + '. Pick a new end date or clear the sale price.';
      else if (ds) t = '−' + ds.pct + '% · customers pay ' + naira(ds.sale) + ' instead of ' + naira(pr) + (draft.saleEnds ? ', until the end of ' + A.formatDate(draft.saleEnds) + ' (Lagos time).' : ', until you remove the sale.');
      else t = '';
      note.textContent = t;
      note.classList.toggle('pp-sale-on', !!ds);
      $('[data-sale-clear]').hidden = !String(draft.sale).trim() && !draft.saleEnds;
    }
    function paintPreview() {
      var src = previewSrc(), price = Number(String(draft.price).replace(/[^\d.]/g, '')) || 0, s = chosenSub(), m = S.catById[draft.main];
      var on = draft.on && !(!draft.giving && String(draft.stock).trim() === '0'), ds = draftSale();
      $('[data-preview]').innerHTML =
        '<div class="pp-app' + (on ? '' : ' sold') + '"><div class="pp-app-img" style="background:' + color() + '1a">' + (src ? '<img src="' + esc(src) + '" alt="">' : '') +
          (draft.rating ? '<span class="pp-app-r">★ ' + esc(Number(draft.rating).toFixed(1)) + '</span>' : '') + (on ? '' : '<span class="pp-app-sold">Sold out</span>') + '</div>' +
          '<b>' + esc(draft.name.trim() || 'Product name') + '</b><div class="pp-app-f"><span>' + (draft.hidePrice ? 'Price on request'
            : ds ? esc(naira(ds.sale)) + ' <s>' + esc(naira(price)) + '</s>' : esc(naira(price))) + '</span>' + (on ? '<i>+</i>' : '') + '</div></div>' +
        '<p>' + (on
          ? (draft.giving ? 'Appears on the app’s Christmas pre-order page (not in the normal menu).'
            : m ? 'Appears in the ' + esc(m.name) + ' row on Home' + (s ? ' and on the ' + esc(s.name) + ' page' : '') + '.' : 'Choose a category to see where it appears.')
          : 'Customers can still see it but can’t add it to their cart.') + '</p>';
    }
    function fieldError(name, msg) {
      var ctl = form.querySelector('[name="' + name + '"]'), err = form.querySelector('[data-err="' + name + '"]');
      if (err) err.textContent = msg || '';
      if (ctl) { ctl.classList.toggle('cg-invalid', !!msg); if (msg) ctl.setAttribute('aria-invalid', 'true'); else ctl.removeAttribute('aria-invalid'); }
    }
    function take(file) {
      errEl.textContent = '';
      if (!file) return;
      if (IMG_TYPES.indexOf(file.type) === -1) { errEl.textContent = 'Please choose a JPEG, PNG or WebP image.'; return; }
      if (file.size > MAX_BYTES) { errEl.textContent = 'That image is larger than 15 MB.'; return; }
      if (draft.objUrl) URL.revokeObjectURL(draft.objUrl);
      draft.file = file; draft.removed = false; draft.objUrl = URL.createObjectURL(file);
      // Start shrinking + uploading now, while the admin fills in the rest, so Save is instant.
      draft.upload = A.uploadImage(file, 'products');
      draft.upload.catch(function () {});
      paintPhoto();
    }
    function setHidePrice(v) {
      if (draft.hidePrice === v) return;
      draft.hidePrice = v;
      $('[data-hide-price]').setAttribute('aria-checked', String(v));
      $('[data-price-req]').hidden = v;
      $('[data-price-help]').hidden = !v;
      if (v) fieldError('price', '');
      fieldError('sale', '');
      paintSale();
      paintPreview();
    }
    function dispose() {
      if (draft.objUrl) URL.revokeObjectURL(draft.objUrl);
      draft.pics.forEach(function (x) { if (x.objUrl) URL.revokeObjectURL(x.objUrl); });
    }

    // ---- More photos (menu.images) ----
    function paintGal() {
      var n = draft.pics.length;
      $('[data-gal]').innerHTML = draft.pics.map(function (x, i) {
        var label = 'photo ' + (i + 2);
        return '<div class="pp-gal-item" role="listitem"><img src="' + esc(x.objUrl || x.url) + '" alt="More photo ' + (i + 1) + '">' +
          (x.url ? '' : '<span class="pp-gal-up">Uploading…</span>') +
          '<div class="pp-gal-btns">' +
            '<button type="button" data-gal-move="' + i + '" data-dir="-1" aria-label="Move ' + label + ' left"' + (i === 0 ? ' disabled' : '') + '>◀</button>' +
            '<button type="button" data-gal-move="' + i + '" data-dir="1" aria-label="Move ' + label + ' right"' + (i === n - 1 ? ' disabled' : '') + '>▶</button>' +
            '<button type="button" data-gal-del="' + i + '" aria-label="Remove ' + label + '">×</button></div></div>';
      }).join('') +
        (n < MAX_PHOTOS ? '<label class="pp-gal-add" for="' + uid + '-gfile" tabindex="0" role="button" data-gal-addbtn><span aria-hidden="true">+</span>Add photos<small>' + (MAX_PHOTOS - n) + ' left</small></label>' : '');
    }
    function addPics(files) {
      var errEl2 = $('[data-gal-err]'), msgs = [];
      errEl2.textContent = '';
      Array.prototype.forEach.call(files || [], function (file) {
        if (draft.pics.length >= MAX_PHOTOS) { msgs.push('Up to ' + MAX_PHOTOS + ' more photos.'); return; }
        if (IMG_TYPES.indexOf(file.type) === -1) { msgs.push(file.name + ': please choose a JPEG, PNG or WebP image.'); return; }
        if (file.size > MAX_BYTES) { msgs.push(file.name + ' is larger than 15 MB.'); return; }
        var item = { url: null, objUrl: URL.createObjectURL(file) };
        // Same uploader as the main photo; starts now so Save is quick.
        item.upload = A.uploadImage(file, 'products').then(function (url) {
          item.url = url;
          if (form.isConnected) paintGal();
          return url;
        }, function (e) {
          var k = draft.pics.indexOf(item);
          if (k !== -1) draft.pics.splice(k, 1);
          URL.revokeObjectURL(item.objUrl);
          if (form.isConnected) { paintGal(); $('[data-gal-err]').textContent = 'A photo couldn’t upload and was removed: ' + errMsg(e); }
          throw e;
        });
        item.upload.catch(function () {});
        draft.pics.push(item);
      });
      errEl2.textContent = msgs.filter(function (m, i, a) { return a.indexOf(m) === i; }).join(' ');
      paintGal();
    }

    // ---- Badges ----
    function paintBadges() {
      var full = draft.badges.length >= MAX_BADGES;
      var has = function (b) { return draft.badges.some(function (x) { return norm(x) === norm(b); }); };
      var custom = draft.badges.filter(function (b) { return !BADGE_PRESETS.some(function (pb) { return norm(pb) === norm(b); }); });
      $('[data-badges]').innerHTML = BADGE_PRESETS.map(function (b) {
        var on = has(b);
        return '<button type="button" class="pp-addon" aria-pressed="' + on + '" data-badge="' + esc(b) + '"' + (!on && full ? ' disabled title="Up to ' + MAX_BADGES + ' badges"' : '') + '>' + esc(b) + '</button>';
      }).join('') + custom.map(function (b) {
        return '<span class="pp-addon" aria-pressed="true">' + esc(b) +
          ' <button type="button" class="pp-x" data-badge-del="' + esc(b) + '" aria-label="Remove badge ' + esc(b) + '">×</button></span>';
      }).join('');
      var inp = $('[data-badge-input]'), addB = $('[data-badge-add]');
      inp.disabled = full; addB.disabled = full;
      inp.placeholder = full ? 'Up to ' + MAX_BADGES + ' badges: remove one to add another' : 'Add your own, e.g. Halal';
    }
    function addBadge(text) {
      var errB = $('[data-badge-err]'), b = String(text || '').trim().replace(/\s+/g, ' ');
      errB.textContent = '';
      if (!b) return false;
      if (b.length > BADGE_LEN) { errB.textContent = 'Keep badges to ' + BADGE_LEN + ' characters.'; return false; }
      if (draft.badges.some(function (x) { return norm(x) === norm(b); })) { errB.textContent = '“' + b + '” is already on.'; return false; }
      if (draft.badges.length >= MAX_BADGES) { errB.textContent = 'Up to ' + MAX_BADGES + ' badges.'; return false; }
      draft.badges.push(b);
      paintBadges();
      return true;
    }

    // ---- "Also show in" ----
    function paintExtras() {
      // The main category ("Where it goes") is never an extra one.
      draft.extras = draft.extras.filter(function (id, i, a) { return id !== draft.sub && S.catById[id] && a.indexOf(id) === i; });
      $('[data-extra-chips]').innerHTML = draft.extras.length
        ? draft.extras.map(function (id) {
            var c = S.catById[id];
            return '<span class="pp-addon" aria-pressed="true">' + esc(fullPath(c)) +
              ' <button type="button" class="pp-x" data-extra-del="' + esc(id) + '" aria-label="Remove ' + esc(fullPath(c)) + '">×</button></span>';
          }).join('')
        : '<span class="cg-help" style="margin:0">Only in its main category.</span>';
      $('[data-extra-add]').innerHTML = '<option value="">Add a category…</option>' + allShopCats().filter(function (c) {
        return c.id !== draft.sub && draft.extras.indexOf(c.id) === -1;
      }).map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(fullPath(c)) + '</option>'; }).join('');
    }

    // ---- Bulk packs ----
    function paintPacks() {
      var n = draft.packs.length;
      $('[data-packs]').innerHTML = n ? draft.packs.map(function (k, i) {
        var hint = packHint(k.name, k.price);
        return '<div class="pp-pack">' +
          '<input class="input" data-pk-name="' + i + '" maxlength="80" autocomplete="off" placeholder="e.g. Half bag 25kg" aria-label="Pack ' + (i + 1) + ' name" value="' + esc(k.name) + '">' +
          '<div class="pp-money"><span aria-hidden="true">₦</span><input class="input" data-pk-price="' + i + '" inputmode="decimal" autocomplete="off" placeholder="28000" aria-label="Pack ' + (i + 1) + ' price" value="' + esc(k.price) + '"></div>' +
          '<button type="button" class="cg-icon sm" data-pk-move="' + i + '" data-dir="-1" aria-label="Move pack ' + (i + 1) + ' up"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="cg-icon sm" data-pk-move="' + i + '" data-dir="1" aria-label="Move pack ' + (i + 1) + ' down"' + (i === n - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="cg-icon sm" data-pk-del="' + i + '" aria-label="Remove pack ' + (i + 1) + '">×</button>' +
          '<small class="pp-pk-hint" data-pk-hint="' + i + '"' + (hint ? '' : ' hidden') + '>' + esc(hint) + '</small>' +
          '<span class="cg-err" data-pk-err="' + i + '" role="alert"></span></div>';
      }).join('') : '<span class="cg-help" style="margin:0">No bulk packs: customers buy it one at a time.</span>';
      var add = $('[data-pk-add]');
      add.disabled = n >= MAX_PACKS;
      add.title = n >= MAX_PACKS ? 'Up to ' + MAX_PACKS + ' packs' : '';
    }
    function packError(i, msg) {
      var err = form.querySelector('[data-pk-err="' + i + '"]');
      if (err) err.textContent = msg || '';
      [form.querySelector('[data-pk-name="' + i + '"]'), form.querySelector('[data-pk-price="' + i + '"]')].forEach(function (ctl) {
        if (!ctl) return;
        var on = !!msg && (ctl.hasAttribute('data-pk-name') ? /name/i.test(msg) : /price/i.test(msg));
        ctl.classList.toggle('cg-invalid', on);
        if (on) ctl.setAttribute('aria-invalid', 'true'); else ctl.removeAttribute('aria-invalid');
      });
    }
    /** Checks the packs; returns [{ name, price, sort_order, id? }] or null (errors shown). */
    function readPacks() {
      var out = [], firstBad = null;
      draft.packs.forEach(function (k, i) {
        packError(i, '');
        var name = String(k.name || '').trim().replace(/\s+/g, ' ');
        var raw = String(k.price || '').replace(/[,\s₦]/g, ''), price = Number(raw);
        var msg = !name ? 'Enter a pack name, e.g. Half bag 25kg.'
          : name.length > 80 ? 'Keep the pack name under 80 characters.'
          : !raw || !isFinite(price) || price < 0 ? 'Enter the pack price, e.g. 28000.' : '';
        if (msg) { packError(i, msg); if (!firstBad) firstBad = form.querySelector(/price/.test(msg) ? '[data-pk-price="' + i + '"]' : '[data-pk-name="' + i + '"]'); return; }
        var row = { name: name, price: Math.round(price * 100) / 100, sort_order: i };
        if (k.id) row.id = k.id;
        out.push(row);
      });
      if (draft.packs.length > MAX_PACKS) { A.toast('Up to ' + MAX_PACKS + ' bulk packs per product.', 'error'); return { bad: $('[data-pk-add]') }; }
      return firstBad ? { bad: firstBad } : { rows: out };
    }
    paintExtras();
    $('[data-extra-add]').addEventListener('change', function () {
      if (this.value && draft.extras.indexOf(this.value) === -1) draft.extras.push(this.value);
      paintExtras();
      $('[data-extra-add]').focus();
    });

    paintGal(); paintBadges(); paintSale();
    var galInput = $('[data-gal-file]');
    galInput.addEventListener('change', function () { addPics(galInput.files); galInput.value = ''; });
    form.addEventListener('keydown', function (e) {
      if (e.target.hasAttribute('data-gal-addbtn') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); galInput.click(); }
      if (e.target.hasAttribute('data-badge-input') && e.key === 'Enter') {
        e.preventDefault();   // don't submit the form
        if (addBadge(e.target.value)) { e.target.value = ''; var bi = $('[data-badge-input]'); if (!bi.disabled) bi.focus(); }
      }
    });
    input.addEventListener('change', function () { take(input.files && input.files[0]); input.value = ''; });
    form.querySelector('label[for="' + uid + '-file"]').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    $('[data-remove]').addEventListener('click', function () { if (draft.objUrl) URL.revokeObjectURL(draft.objUrl); draft.file = null; draft.upload = null; draft.objUrl = null; draft.removed = true; paintPhoto(); });
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { take(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]); });
    drop.addEventListener('click', function (e) { if (!e.target.closest('label, button, input')) input.click(); });

    form.addEventListener('input', function (e) {
      var pk = e.target.getAttribute('data-pk-name'), pp = e.target.getAttribute('data-pk-price');
      if (pk != null || pp != null) {
        var ix = Number(pk != null ? pk : pp), k = draft.packs[ix];
        if (!k) return;
        if (pk != null) k.name = e.target.value; else k.price = e.target.value;
        packError(ix, '');
        var hEl = form.querySelector('[data-pk-hint="' + ix + '"]'), hint = packHint(k.name, k.price);
        if (hEl) { hEl.textContent = hint; hEl.hidden = !hint; }
        return;
      }
      var n = e.target.name;
      if (n && draft.hasOwnProperty(n) && n !== 'main' && n !== 'sub') { draft[n] = e.target.value; fieldError(n, ''); }
      // New wedding cakes start as "Price on request" (until the admin flips the switch themselves).
      if (n === 'name' && !draft.hideTouched) setHidePrice(/wedding/i.test(draft.name));
      if (n === 'price' || n === 'sale' || n === 'saleEnds') { fieldError('sale', ''); fieldError('saleEnds', ''); paintSale(); }
      if (n === 'name' || n === 'price' || n === 'rating' || n === 'sale' || n === 'saleEnds' || n === 'stock') paintPreview();
      if (n === 'name' && !previewSrc()) paintPhoto();
    });
    $('[name="main"]').addEventListener('change', function () {
      draft.main = this.value; draft.sub = ''; fieldError('main', ''); fieldError('sub', '');
      var sel = $('[name="sub"]'); sel.innerHTML = subOptions(); sel.disabled = !draft.main;
      paintLevelWarn();
      paintExtras();
      paintPhoto();
      if (draft.main) sel.focus();
    });
    function paintLevelWarn() { var w = $('[data-level-warn]'), t = levelWarning(draft.sub); w.innerHTML = t; w.hidden = !t; }
    $('[name="sub"]').addEventListener('change', function () { draft.sub = this.value; fieldError('sub', ''); paintLevelWarn(); paintExtras(); paintPhoto(); });
    // Placeholder/help shows the category's standard fee, so an empty box is self-explanatory.
    function paintFeeHint() {
      var m = S.catById[draft.main], std = standardFee(m && m.name);
      $('[data-fee-ph]').placeholder = String(std);
      $('[data-fee-help]').textContent = 'Empty = standard ' + naira(std) + (m ? ' for ' + m.name : '') + '.';
    }
    paintFeeHint();
    $('[name="main"]').addEventListener('change', paintFeeHint);
    $('[name="when"]').addEventListener('change', function () { draft.when = this.value; });
    form.addEventListener('click', function (e) {
      var gm = e.target.closest('[data-gal-move]');
      if (gm) {
        var gf = Number(gm.getAttribute('data-gal-move')), gt = gf + Number(gm.getAttribute('data-dir'));
        if (gt < 0 || gt >= draft.pics.length) return;
        draft.pics.splice(gt, 0, draft.pics.splice(gf, 1)[0]);
        paintGal();
        var gAgain = form.querySelector('[data-gal-move="' + gt + '"][data-dir="' + gm.getAttribute('data-dir') + '"]');
        if (!gAgain || gAgain.disabled) gAgain = form.querySelector('[data-gal-move="' + gt + '"]:not([disabled])');
        if (gAgain) gAgain.focus();
        return;
      }
      var gd = e.target.closest('[data-gal-del]');
      if (gd) {
        var gone = draft.pics.splice(Number(gd.getAttribute('data-gal-del')), 1)[0];
        if (gone && gone.objUrl) URL.revokeObjectURL(gone.objUrl);
        $('[data-gal-err]').textContent = '';
        paintGal();
        var nextG = form.querySelector('[data-gal-del]') || form.querySelector('[data-gal-addbtn]'); if (nextG) nextG.focus();
        return;
      }
      var bt = e.target.closest('[data-badge]');
      if (bt) {
        var bn = bt.getAttribute('data-badge'), bk = draft.badges.findIndex(function (x) { return norm(x) === norm(bn); });
        $('[data-badge-err]').textContent = '';
        if (bk !== -1) draft.badges.splice(bk, 1);
        else if (draft.badges.length < MAX_BADGES) draft.badges.push(bn);
        paintBadges();
        var bAgain = form.querySelector('[data-badge="' + bn + '"]'); if (bAgain) bAgain.focus();
        return;
      }
      var bdel = e.target.closest('[data-badge-del]');
      if (bdel) {
        var bdn = bdel.getAttribute('data-badge-del');
        draft.badges = draft.badges.filter(function (x) { return x !== bdn; });
        paintBadges();
        $('[data-badge-input]').focus();
        return;
      }
      if (e.target.closest('[data-badge-add]')) {
        var bin = $('[data-badge-input]');
        if (addBadge(bin.value)) bin.value = '';
        if (!bin.disabled) bin.focus();
        return;
      }
      if (e.target.closest('[data-featured]')) { draft.featured = !draft.featured; $('[data-featured]').setAttribute('aria-checked', String(draft.featured)); return; }
      if (e.target.closest('[data-sale-clear]')) {
        draft.sale = ''; draft.saleEnds = '';
        $('[name="sale"]').value = ''; $('[name="saleEnds"]').value = '';
        fieldError('sale', ''); fieldError('saleEnds', '');
        paintSale(); paintPreview();
        $('[name="sale"]').focus();
        return;
      }
      var xb = e.target.closest('[data-extra-del]');
      if (xb) {
        var xid = xb.getAttribute('data-extra-del');
        draft.extras = draft.extras.filter(function (id) { return id !== xid; });
        paintExtras(); $('[data-extra-add]').focus();
        return;
      }
      if (e.target.closest('[data-pk-add]')) {
        if (draft.packs.length >= MAX_PACKS) return;
        draft.packs.push({ id: null, name: '', price: '' });
        paintPacks();
        var last = form.querySelector('[data-pk-name="' + (draft.packs.length - 1) + '"]'); if (last) last.focus();
        return;
      }
      var mv = e.target.closest('[data-pk-move]');
      if (mv) {
        var from = Number(mv.getAttribute('data-pk-move')), to = from + Number(mv.getAttribute('data-dir'));
        if (to < 0 || to >= draft.packs.length) return;
        draft.packs.splice(to, 0, draft.packs.splice(from, 1)[0]);
        paintPacks();
        var again = form.querySelector('[data-pk-move="' + to + '"][data-dir="' + mv.getAttribute('data-dir') + '"]');
        if (again && !again.disabled) again.focus(); else { var nm = form.querySelector('[data-pk-name="' + to + '"]'); if (nm) nm.focus(); }
        return;
      }
      var del = e.target.closest('[data-pk-del]');
      if (del) {
        draft.packs.splice(Number(del.getAttribute('data-pk-del')), 1);
        paintPacks();
        $('[data-pk-add]').focus();
        return;
      }
      var a = e.target.closest('[data-addon]');
      if (a) {
        var id = a.getAttribute('data-addon'), k = draft.addons.indexOf(id);
        if (k === -1) draft.addons.push(id); else draft.addons.splice(k, 1);
        a.setAttribute('aria-pressed', String(k === -1));
        return;
      }
      if (e.target.closest('[data-edit-options]')) {
        openOptions(p, function () { var s = form.querySelector('[data-optsum]'); if (s) s.innerHTML = optSummary(p.id); });
        return;
      }
      if (e.target.closest('[data-hide-price]')) { draft.hideTouched = true; setHidePrice(!draft.hidePrice); return; }
      if (e.target.closest('[data-on]')) { draft.on = !draft.on; $('[data-on]').setAttribute('aria-checked', String(draft.on)); paintPreview(); return; }
      if (e.target.closest('[data-giving]')) {
        draft.giving = !draft.giving;
        $('[data-giving]').setAttribute('aria-checked', String(draft.giving));
        $('[data-cats]').style.display = draft.giving ? 'none' : '';
        $('[data-dlv]').style.display = draft.giving ? 'none' : '';
        $('[data-extra-wrap]').style.display = draft.giving ? 'none' : '';
        form.querySelectorAll('[data-normal]').forEach(function (el) { el.style.display = draft.giving ? 'none' : ''; });
        fieldError('main', ''); fieldError('sub', '');
        paintSale(); paintPreview();
        return;
      }
      if (e.target.closest('[data-add-addon]')) {
        openAddon(null, function (c) {
          draft.addons.push(c.id);
          ['topping', 'side'].forEach(function (t) { var g = form.querySelector('[data-group="' + t + '"]'); g.innerHTML = '<span class="pp-addons-h">' + (t === 'topping' ? 'Add-ons' : 'Extras') + '</span>' + addonChips(t); });
        });
      }
    });
    paintPhoto();

    var busy = false, m;
    async function save() {
      if (busy) return;
      ['name', 'price', 'main', 'sub', 'rating', 'calories', 'protein', 'fee', 'rate', 'sale', 'saleEnds', 'stock'].forEach(function (n) { fieldError(n, ''); });
      var name = draft.name.trim().replace(/\s+/g, ' ');
      var price = Number(String(draft.price).replace(/[,\s₦]/g, ''));
      var bad = [];
      if (!name) bad.push(['name', 'Enter a name.']);
      else if (S.products.some(function (x) { return norm(x.name) === norm(name) && (!editing || x.id !== p.id); })) bad.push(['name', 'A product with this name already exists.']);
      if (draft.hidePrice && !String(draft.price).trim()) price = 0;
      else if (!String(draft.price).trim() || !isFinite(price) || price < 0) bad.push(['price', 'Enter a price, e.g. 3500.']);
      // The Christmas Food Pack has no category on purpose (it's only reached from the Christmas page).
      var giving = draft.giving;
      if (giving) { /* no category needed */ }
      else if (!draft.main) bad.push(['main', 'Choose a category.']);
      else if (!draft.sub) bad.push(['sub', (S.subsBy[draft.main] || []).length ? 'Choose a subcategory.' : 'Add a subcategory to this category first (Categories page).']);
      function num(key, label, lo, hi, isInt) {
        var raw = String(draft[key]).trim();
        if (!raw) return null;
        var v = Number(raw);
        if (!isFinite(v) || v < lo || (hi != null && v > hi) || (isInt && Math.round(v) !== v)) { bad.push([key, label]); return null; }
        return v;
      }
      var rating = num('rating', 'Use a number from 0 to 5.', 0, 5, false);
      var calories = num('calories', 'Use a whole number.', 0, null, true);
      var protein = num('protein', 'Use a whole number.', 0, null, true);
      var feeRaw = String(draft.fee).replace(/[,\s₦]/g, '');
      draft.fee = feeRaw;
      var fee = giving ? 0 : num('fee', 'Enter an amount in naira, e.g. 3000, or leave empty.', 0, null, false);
      var ratePct = giving ? null : num('rate', 'Use a percentage from 0 to 50, e.g. 7.5, or leave empty.', 0, 50, false);
      // Sale: empty = no sale (the end date goes with it). The end is stored as the end of that day in Lagos.
      var saleVal = null, saleEndsIso = null, stockVal = null;
      if (!giving) {
        var saleRaw = String(draft.sale).replace(/[,\s₦]/g, '');
        if (saleRaw) {
          var sv = Number(saleRaw);
          if (!isFinite(sv) || sv < 0) bad.push(['sale', 'Enter the sale price, e.g. 3000, or leave empty for no sale.']);
          else if (draft.hidePrice) bad.push(['sale', 'Turn off “Price on request” to use a sale price, or clear it.']);
          else if (isFinite(price) && !(sv < price)) bad.push(['sale', 'The sale price must be lower than the price (' + naira(price) + ').']);
          else saleVal = Math.round(sv * 100) / 100;
          if (draft.saleEnds) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.saleEnds)) bad.push(['saleEnds', 'Pick a date.']);
            else if (draft.saleEnds < A.lagosDateKey() && draft.saleEnds !== startSaleEnds) bad.push(['saleEnds', 'That date has passed. Pick today or later, or clear the sale.']);
            else saleEndsIso = editing && draft.saleEnds === startSaleEnds && p.sale_ends_at ? p.sale_ends_at : endOfLagosDay(draft.saleEnds);
          }
        }
        var stockRaw = String(draft.stock).replace(/[,\s]/g, '');
        if (stockRaw) {
          var sq = Number(stockRaw);
          if (!isFinite(sq) || sq < 0 || Math.round(sq) !== sq) bad.push(['stock', 'Enter a whole number, 0 or more, or leave empty if you don’t count it.']);
          else stockVal = sq;
        }
      }
      // Bulk packs are retired (Export category instead): no longer edited here, existing rows are left alone.
      var packCheck = null;
      if (packCheck && packCheck.bad && !bad.length) { packCheck.bad.focus(); return; }
      if (bad.length) {
        bad.forEach(function (b) { fieldError(b[0], b[1]); });
        if (['rating', 'calories', 'protein'].indexOf(bad[0][0]) !== -1) form.querySelector('details').open = true;
        var first = form.querySelector('[name="' + bad[0][0] + '"]'); if (first) first.focus();
        return;
      }

      busy = true;
      var saveBtn = m.el.querySelector('.modal-actions .btn-primary');
      A.setLoading(saveBtn, true, 'Saving…');
      try {
        var imageUrl;
        try { imageUrl = draft.file ? await (draft.upload || A.uploadImage(draft.file, 'products')) : (draft.removed ? null : (currentUrl || null)); }
        catch (e) { draft.upload = null; A.toast('Photo upload failed: ' + errMsg(e), 'error'); return; }   // next Save tries the upload again
        var payload = {
          name: name, price: Math.round(price * 100) / 100, hide_price: !!draft.hidePrice, category_id: giving ? null : draft.sub,
          description: draft.description.trim() || null, image_url: imageUrl,
          rating: rating, calories: calories, protein: protein, is_available: draft.on,
          // Christmas pre-order products: no category, ₦0 delivery, no commission.
          is_campaign: giving,
          delivery_fee: giving ? 0 : fee,
          delivery_note: giving ? null : (draft.when || null),
          affiliate_rate: giving ? null : (ratePct == null ? null : Math.round(ratePct * 100) / 10000)
        };
        if (giving) {
          // Pre-orders never go on sale or into Featured.
          payload.sale_price = null; payload.sale_ends_at = null; payload.is_featured = false;
        } else {
          var picUrls;
          try { picUrls = await Promise.all(draft.pics.map(function (x) { return x.url || x.upload; })); }
          catch (e) { A.toast('A photo couldn’t upload and was removed. Check the photos, then save again.', 'error'); return; }
          payload.sale_price = saleVal;
          payload.sale_ends_at = saleVal == null ? null : saleEndsIso;
          payload.images = picUrls.filter(Boolean).slice(0, MAX_PHOTOS);
          payload.stock_qty = stockVal;
          payload.badges = draft.badges.slice(0, MAX_BADGES);
          payload.is_featured = !!draft.featured;
          if (!editing) {
            // New products go to the end of a category that has been put in order.
            var maxOrder = S.products.reduce(function (mx, x) { return x.category_id === draft.sub ? Math.max(mx, Number(x.sort_order) || 0) : mx; }, 0);
            payload.sort_order = maxOrder > 0 ? maxOrder + 10 : 0;
          }
        }
        if (S.noTools) {
          var usedTools = !giving && (saleVal != null || stockVal != null || draft.badges.length || draft.featured || draft.pics.length);
          fitPayload(payload);
          if (usedTools) toolsWarning();
        }
        var res = editing
          ? await A.sb.from('menu').update(payload).eq('id', p.id).select(S.cols).single()
          : await A.sb.from('menu').insert(payload).select(S.cols).single();
        if (res.error && missingColumn(res.error)) {
          // Database not updated yet: save without the stock switch.
          delete payload.is_available;
          var cols = S.cols.replace(',is_available', '');
          res = editing
            ? await A.sb.from('menu').update(payload).eq('id', p.id).select(cols).single()
            : await A.sb.from('menu').insert(payload).select(cols).single();
          if (!res.error) { res.data.is_available = true; if (!draft.on) A.toast('Saved. To use “Sold out”, run the updated supabase/schema.sql.', 'error'); }
        }
        if (res.error) {
          if (res.error.code === '23505') fieldError('name', 'A product with this name already exists.');
          else A.toast('Couldn’t save the product: ' + errMsg(res.error), 'error');
          return;
        }
        var saved = normProduct(res.data);
        if (editing) { var i = S.products.findIndex(function (x) { return x.id === p.id; }); S.products[i] = saved; }
        else S.products.push(saved);

        // Sync add-on links
        var before = editing ? linksFor(saved.id) : [];
        var toRemove = before.filter(function (id) { return draft.addons.indexOf(id) === -1; });
        var toAdd = draft.addons.filter(function (id) { return before.indexOf(id) === -1; });
        var linkErr = null;
        if (toRemove.length) {
          var d = await A.sb.from('menu_customizations').delete().eq('menu_id', saved.id).in('customization_id', toRemove);
          if (d.error) linkErr = d.error; else S.links = S.links.filter(function (l) { return !(l.menu_id === saved.id && toRemove.indexOf(l.customization_id) !== -1); });
        }
        if (toAdd.length) {
          var rows = toAdd.map(function (cid) { return { menu_id: saved.id, customization_id: cid }; });
          var ins = await A.sb.from('menu_customizations').insert(rows);
          if (ins.error) linkErr = ins.error; else S.links = S.links.concat(rows);
        }
        var extraErr = giving ? null : await syncExtras(saved, editing);
        var packErr = packCheck && packCheck.rows ? await syncPacks(saved, packCheck.rows, editing) : null;
        dispose();
        m.close();
        if (packErr) A.toast('Saved, but bulk packs couldn’t be updated: ' + errMsg(packErr), 'error');
        else if (extraErr) A.toast('Saved, but “Also show in” couldn’t be updated: ' + errMsg(extraErr), 'error');
        else if (linkErr) A.toast('Saved, but add-ons couldn’t be updated: ' + errMsg(linkErr), 'error');
        else A.toast(editing ? 'Saved “' + saved.name + '”' : 'Added “' + saved.name + '”', 'success');
        renderAll();
      } catch (e) {
        A.toast('Couldn’t save the product: ' + errMsg(e), 'error');
      } finally {
        busy = false;
        if (m.isOpen()) A.setLoading(saveBtn, false);
      }
    }
    /** menu_categories: add the new extra categories, delete the removed ones (never the main one). Returns an error or null. */
    async function syncExtras(saved, wasEditing) {
      var target = draft.extras.filter(function (id, i, a) { return id !== saved.category_id && S.catById[id] && a.indexOf(id) === i; });
      var before = wasEditing ? S.extraCats.filter(function (l) { return l.menu_id === saved.id; }).map(function (l) { return l.category_id; }) : [];
      var toDel = before.filter(function (id) { return target.indexOf(id) === -1; });
      var toAdd = target.filter(function (id) { return before.indexOf(id) === -1; });
      var err = null;
      if (toDel.length) {
        var d = await A.sb.from('menu_categories').delete().eq('menu_id', saved.id).in('category_id', toDel);
        if (d.error) err = d.error;
        else S.extraCats = S.extraCats.filter(function (l) { return !(l.menu_id === saved.id && toDel.indexOf(l.category_id) !== -1); });
      }
      if (toAdd.length) {
        var rows = toAdd.map(function (cid) { return { menu_id: saved.id, category_id: cid }; });
        var ins = await A.sb.from('menu_categories').insert(rows);
        if (ins.error) err = ins.error; else S.extraCats = S.extraCats.concat(rows);
      }
      return err;
    }
    /** bulk_packs: delete removed packs, update kept ones (by id), insert new ones. Returns an error or null. */
    async function syncPacks(saved, rows, wasEditing) {
      var PACK_COLS = 'id,menu_id,name,price,sort_order';
      var before = wasEditing ? packsFor(saved.id) : [];
      var keep = rows.filter(function (r) { return r.id; }).map(function (r) { return r.id; });
      var toDel = before.filter(function (k) { return keep.indexOf(k.id) === -1; }).map(function (k) { return k.id; });
      var changed = rows.filter(function (r) {
        if (!r.id) return false;
        var o = before.find(function (k) { return k.id === r.id; });
        return !o || o.name !== r.name || Number(o.price) !== r.price || Number(o.sort_order) !== r.sort_order;
      }).map(function (r) { return { id: r.id, menu_id: saved.id, name: r.name, price: r.price, sort_order: r.sort_order }; });
      var fresh = rows.filter(function (r) { return !r.id; }).map(function (r) { return { menu_id: saved.id, name: r.name, price: r.price, sort_order: r.sort_order }; });
      if (!toDel.length && !changed.length && !fresh.length) return null;
      var err = null, res;
      if (toDel.length) { res = await A.sb.from('bulk_packs').delete().eq('menu_id', saved.id).in('id', toDel); if (res.error) err = res.error; }
      if (!err && changed.length) { res = await A.sb.from('bulk_packs').upsert(changed, { onConflict: 'id' }); if (res.error) err = res.error; }
      if (!err && fresh.length) { res = await A.sb.from('bulk_packs').insert(fresh); if (res.error) err = res.error; }
      // Re-read this product's packs so the list matches the database (also after a partial failure).
      var again = await A.sb.from('bulk_packs').select(PACK_COLS).eq('menu_id', saved.id).order('sort_order');
      if (!again.error) S.packs = S.packs.filter(function (k) { return k.menu_id !== saved.id; }).concat(again.data || []);
      return err;
    }
    form.addEventListener('submit', function (e) { e.preventDefault(); save(); });

    // Unsaved changes: ask before Cancel throws them away, and before leaving the Products page.
    var prevGuard = A.leaveGuard;
    function guard() { return !m.isOpen() || !isDirty() || window.confirm('You have unsaved changes to this product. Leave without saving?'); }
    A.leaveGuard = guard;
    function onClosed() { dispose(); if (A.leaveGuard === guard) A.leaveGuard = prevGuard; }
    var actions = [];
    if (editing) actions.push({ label: 'Delete', variant: 'danger', onClick: function (close) { deleteProduct(p, close); } });
    if (editing && !p.is_campaign) actions.push({ label: 'Duplicate', variant: 'ghost', onClick: function (close) {
      if (isDirty()) { A.toast('Save or discard your changes first, then duplicate.', 'error'); return; }
      close();
      duplicateProduct(S.products.find(function (x) { return x.id === p.id; }) || p);
    } });
    actions.push({ label: 'Cancel', variant: 'ghost', onClick: function (close) {
      if (!isDirty()) { close(); return; }
      A.confirm('Discard your changes to this product?', { confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' }).then(function (ok) { if (ok) close(); });
    } });
    actions.push({ label: editing ? 'Save changes' : 'Add product', variant: 'primary', onClick: function () { save(); } });
    m = A.modal({ title: draft.giving ? (editing ? 'Edit pre-order package' : 'New pre-order package') : (editing ? 'Edit product' : 'New product'), body: form, className: 'cg-drawer', actions: actions, onClose: onClosed });
  }

  async function deleteProduct(p, closeEditor) {
    var ok = await A.confirm('Delete “' + p.name + '”? It disappears from the app. Past orders keep their details. This can’t be undone.\n\nTip: to hide it for a while, switch it to “Sold out” instead.',
      { danger: true, confirmLabel: 'Delete product' });
    if (!ok) return;
    var res = await A.sb.from('menu').delete().eq('id', p.id);
    if (res.error) { A.toast('Couldn’t delete: ' + errMsg(res.error), 'error'); return; }
    S.products = S.products.filter(function (x) { return x.id !== p.id; });
    S.links = S.links.filter(function (l) { return l.menu_id !== p.id; });
    // Packs and extra categories go with it (ON DELETE CASCADE).
    S.packs = S.packs.filter(function (k) { return k.menu_id !== p.id; });
    S.extraCats = S.extraCats.filter(function (l) { return l.menu_id !== p.id; });
    ui.sel['delete'](p.id);
    if (closeEditor) closeEditor();
    A.toast('Deleted “' + p.name + '”', 'success');
    renderAll();
  }

  /* ---------------- Add-ons ---------------- */

  /* ---------------- Customer options (cake size, flavour, message…) ---------------- */

  function optSummary(menuId) {
    var gs = (S.optGroups || []).filter(function (g) { return g.menu_id === menuId; });
    if (!gs.length) return '<span class="cg-help">None. Customers add it to the cart as it is.</span>';
    return gs.map(function (g) { return '<span class="pp-optchip">' + esc(g.name) + (g.required ? ' <b>*</b>' : '') + '</span>'; }).join('');
  }

  // Questions answered by picking from a list of choices.
  var CHOICE_KINDS = ['single', 'multi', 'qty'];
  // The question types the admin can add: [kind, button label, example].
  var QUESTION_TYPES = [
    ['single', 'Choose one', 'Size, flavour'],
    ['multi', 'Choose several', 'Fillings, toppings: up to a limit you set'],
    ['qty', 'How many (+ / −)', 'Extras or pieces: the customer taps + / −, each choice has a price (0 = free)'],
    ['text', 'Customer types', 'Message on the cake, a name'],
    ['number', 'Number on the cake', 'Number cakes: priced by digits'],
    ['date', 'Date', 'When they need it: with days of notice'],
    ['photo', 'Photo', 'A picture of the design they want'],
    ['yesno', 'Yes / No', 'Is it a surprise? Spicy?']
  ];
  function kindLabel(g) {
    if (g.kind === 'text') return 'Customer types (max ' + (g.max_length || 300) + ')';
    if (g.kind === 'number') return 'Customer types a number · priced by digits';
    if (g.kind === 'multi') return 'Choose several' + (g.max_select ? ' · up to ' + g.max_select : '');
    if (g.kind === 'qty') return 'How many (+ / −)';
    if (g.kind === 'date') return 'Date' + (g.min_days ? ' · ' + g.min_days + ' day' + (g.min_days === 1 ? '' : 's') + ' notice' : '');
    if (g.kind === 'photo') return 'Photo upload';
    if (g.kind === 'yesno') return 'Yes / No';
    return 'Choose one';
  }

  /** Window to manage the questions customers answer for one product. Saves straight away. */
  async function openOptions(p, onDone) {
    var body = document.createElement('div');
    body.className = 'cg-form';
    var groups = [];
    var m = A.modal({
      title: 'Customer options · ' + p.name, body: body, wide: true,
      onClose: function () { S.optGroups = (S.optGroups || []).filter(function (g) { return g.menu_id !== p.id; }).concat(groups.map(function (g) { return { id: g.id, menu_id: p.id, name: g.name, required: g.required }; })); if (onDone) onDone(); },
      actions: [{ label: 'Done', variant: 'primary', onClick: function (close) { close(); } }]
    });

    async function reload() {
      var res = await A.sb.from('option_groups').select('id,name,kind,required,max_length,placeholder,sort_order,max_select,min_days,option_values(id,name,price,hint,swatch,sort_order,max_qty)')
        .eq('menu_id', p.id).order('sort_order');
      if (res.error) {
        body.innerHTML = '';
        body.appendChild(A.errorState(/option_groups/.test(errMsg(res.error)) ? 'Customer options need the updated supabase/schema.sql.' : errMsg(res.error), reload));
        return;
      }
      groups = (res.data || []).map(function (g) { g.option_values = (g.option_values || []).sort(function (a, b) { return a.sort_order - b.sort_order; }); return g; });
      paint();
    }
    async function run(q, ok) {
      var res = await q;
      if (res.error) { A.toast('Couldn’t save: ' + errMsg(res.error), 'error'); return false; }
      if (ok) A.toast(ok, 'success', { duration: 1600 });
      await reload();
      return true;
    }

    function paint() {
      var others = S.products.filter(function (x) { return x.id !== p.id && (S.optGroups || []).some(function (g) { return g.menu_id === x.id; }); });
      body.innerHTML =
        '<p class="pp-note" style="margin:0">Questions customers answer before adding <b>' + esc(p.name) + '</b> to the cart, like <b>Size</b> or <b>Flavour</b>. Add any choices you want; each can add to the base price of <b>' + esc(naira(p.price)) + '</b>. Use ◀ ▶ to change the order customers see. Changes save straight away.</p>' +
        (groups.length ? groups.map(function (g, i) {
          return '<div class="pp-og">' +
            '<div class="pp-og-h"><b>' + esc(g.name) + '</b>' +
              '<span class="pp-optchip">' + esc(kindLabel(g)) + '</span>' +
              (CHOICE_KINDS.indexOf(g.kind) >= 0 && !g.option_values.length ? '<span class="pp-optchip req">No choices yet: hidden in the app</span>' : '') +
              (g.required ? '<span class="pp-optchip req">Required</span>' : '') +
              '<span class="pr-spacer"></span>' +
              '<button type="button" class="cg-icon sm" data-gmove="' + g.id + '" data-dir="-1" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
              '<button type="button" class="cg-icon sm" data-gmove="' + g.id + '" data-dir="1" aria-label="Move down"' + (i === groups.length - 1 ? ' disabled' : '') + '>↓</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-gedit="' + g.id + '">Edit</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-gdel="' + g.id + '" style="color:var(--red)">Delete</button></div>' +
            (g.kind === 'number'
              ? '<div class="pp-ov">' + g.option_values.map(function (v) {
                  var d = digitsOf(v.name);
                  return '<span class="pp-ovc"><b>' + (d === 1 ? 'Single digit' : d === 2 ? 'Two digits' : d + ' digits') + '</b>' +
                    ' <small>' + (d ? d + ' number-shaped cake' + (d === 1 ? '' : 's') + ' · ' : '') + (Number(v.price) ? '+' + esc(naira(v.price)) + ' = ' + esc(naira(Number(p.price) + Number(v.price))) : 'included') + '</small>' +
                    '<button type="button" data-vedit="' + v.id + '" data-g="' + g.id + '" aria-label="Edit price">✎</button>' +
                    '<button type="button" data-vdel="' + v.id + '" aria-label="Delete">×</button></span>';
                }).join('') + '<button type="button" class="btn btn-ghost btn-sm" data-vadd="' + g.id + '">' + I.plus + 'Price for more digits</button>' +
                '<p class="cg-help" style="margin:6px 0 0;flex-basis:100%">Customers type the number (e.g. 5 or 25). One number-shaped cake per digit; the price above is added for that many digits.</p></div>'
            : CHOICE_KINDS.indexOf(g.kind) >= 0
              ? '<div class="pp-ov">' + g.option_values.map(function (v, vi) {
                  var qty = g.kind === 'qty';
                  return '<span class="pp-ovc">' +
                    (g.option_values.length > 1 ? '<button type="button" data-vmove="' + v.id + '" data-g="' + g.id + '" data-dir="-1" aria-label="Move ' + esc(v.name) + ' left"' + (vi === 0 ? ' disabled' : '') + '>◀</button>' : '') +
                    (v.swatch ? '<i style="background:' + esc(v.swatch) + '"></i>' : '') + esc(cleanName(v.name)) +
                    ' <small>' + (qty
                      ? (Number(v.price) ? '+' + esc(naira(v.price)) + ' each' : 'free') + ' · up to ' + (Number(v.max_qty) || 10)
                      : (Number(v.price) ? '+' + esc(naira(v.price)) + ' = ' + esc(naira(Number(p.price) + Number(v.price))) : 'included')) + (v.hint ? ' · ' + esc(v.hint) : '') + '</small>' +
                    (g.option_values.length > 1 ? '<button type="button" data-vmove="' + v.id + '" data-g="' + g.id + '" data-dir="1" aria-label="Move ' + esc(v.name) + ' right"' + (vi === g.option_values.length - 1 ? ' disabled' : '') + '>▶</button>' : '') +
                    '<button type="button" data-vedit="' + v.id + '" data-g="' + g.id + '" aria-label="Edit ' + esc(v.name) + '">✎</button>' +
                    '<button type="button" data-vdel="' + v.id + '" aria-label="Delete ' + esc(v.name) + '">×</button></span>';
                }).join('') + '<button type="button" class="btn btn-ghost btn-sm" data-vadd="' + g.id + '">' + I.plus + 'Add choice</button></div>'
              : (g.placeholder ? '<p class="cg-help" style="margin:6px 0 0">Example shown to customers: “' + esc(g.placeholder) + '”</p>' : '')) +
          '</div>';
        }).join('') : '<p class="cg-help">No options yet.</p>') +
        '<div class="pp-og-add"><b style="flex-basis:100%;font-size:13px">Add a question</b>' +
          QUESTION_TYPES.map(function (t) {
            return '<button type="button" class="btn btn-ghost btn-sm" data-gadd="' + t[0] + '" title="' + esc(t[2]) + '">' + I.plus + esc(t[1]) + '</button>';
          }).join('') +
          (others.length && !groups.length ? '<select class="select" data-copy aria-label="Copy options from another product"><option value="">Copy options from…</option>' +
            others.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>'; }).join('') + '</select>' : '') +
        '</div>' +
        (groups.length ? '<div class="pp-og-add" style="border-top:1px solid var(--line, #E6E6EA);padding-top:14px"><button type="button" class="btn btn-ghost btn-sm" data-apply>Use these options on other products…</button>' +
          '<span class="cg-help" style="margin:0">e.g. give every cake the same sizes in one go.</span></div>' : '');
    }

    function ask(title, fields, initial) {
      return new Promise(function (resolve) {
        var f = document.createElement('form'); f.className = 'cg-form'; f.noValidate = true;
        f.innerHTML = fields.map(function (x) {
          if (x.type === 'swatch') {
            // Colour picker: preset dots, "any colour", or no colour. The value lives in a hidden input.
            var curV = /^#[0-9a-f]{6}$/i.test(initial[x.name] || '') ? initial[x.name].toUpperCase() : '';
            return '<div class="field"><span class="cg-lbl">' + esc(x.label) + '</span>' +
              '<input type="hidden" name="' + x.name + '" value="' + esc(curV) + '">' +
              '<div class="cg-swatches" role="radiogroup" aria-label="' + esc(x.label) + '" data-ovsw>' +
                '<button type="button" class="cg-sw ov-none' + (curV ? '' : ' on') + '" data-ovc="" title="No colour" aria-label="No colour">∅</button>' +
                OPTION_SWATCHES.map(function (s) {
                  return '<button type="button" class="cg-sw' + (curV === s[1] ? ' on' : '') + '" data-ovc="' + s[1] + '" style="background:' + s[1] + '" title="' + esc(s[0]) + '" aria-label="' + esc(s[0]) + '"></button>';
                }).join('') +
                '<label class="cg-sw cg-sw-custom' + (curV && !OPTION_SWATCHES.some(function (s) { return s[1] === curV; }) ? ' on' : '') + '" title="Pick any colour">' +
                  '<input type="color" value="' + esc((curV || '#FD652A').toLowerCase()) + '" aria-label="Pick any colour" data-ovcustom></label>' +
              '</div>' + (x.help ? '<span class="cg-help">' + esc(x.help) + '</span>' : '') + '</div>';
          }
          if (x.type === 'check') return '<label style="display:flex;gap:8px;align-items:center;font-weight:700"><input type="checkbox" name="' + x.name + '"' + (initial[x.name] ? ' checked' : '') + '> ' + esc(x.label) + '</label>';
          if (x.type === 'select') return '<div class="field"><label for="og-' + x.name + '">' + esc(x.label) + '</label><select id="og-' + x.name + '" name="' + x.name + '" class="select">' +
            x.options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (initial[x.name] === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>' +
            (x.help ? '<span class="cg-help">' + esc(x.help) + '</span>' : '') + '</div>';
          return '<div class="field"><label for="og-' + x.name + '">' + esc(x.label) + '</label><input id="og-' + x.name + '" name="' + x.name + '" class="input"' +
            (x.type === 'color' ? ' type="color"' : '') + (x.mode ? ' inputmode="' + x.mode + '"' : '') + ' placeholder="' + esc(x.ph || '') + '" value="' + esc(initial[x.name] == null ? '' : initial[x.name]) + '">' +
            (x.help ? '<span class="cg-help">' + esc(x.help) + '</span>' : '') + '</div>';
        }).join('') + '<button type="submit" hidden></button>';
        var done = false;
        function submit(close) {
          var out = {};
          fields.forEach(function (x) { var el = f.elements[x.name]; out[x.name] = x.type === 'check' ? el.checked : el.value.trim(); });
          if (fields[0] && !out[fields[0].name]) { f.elements[fields[0].name].focus(); return; }
          done = true; close(); resolve(out);
        }
        var mm = A.modal({ title: title, body: f, onClose: function () { if (!done) resolve(null); },
          actions: [{ label: 'Cancel', variant: 'ghost', onClick: function (close) { close(); } }, { label: 'Save', variant: 'primary', onClick: function (close) { submit(close); } }] });
        f.addEventListener('submit', function (e) { e.preventDefault(); submit(mm.close); });
        // Colour picker: choosing a dot (or any colour) sets the hidden value; typing a colour name pre-picks it.
        var swBox = f.querySelector('[data-ovsw]');
        if (swBox) {
          var hidden = swBox.previousElementSibling, touched = !!hidden.value;
          var setSw = function (val, custom) {
            hidden.value = val;
            swBox.querySelectorAll('.cg-sw').forEach(function (el) {
              el.classList.toggle('on', custom ? el.classList.contains('cg-sw-custom') : el.getAttribute('data-ovc') === val);
            });
          };
          swBox.addEventListener('click', function (e) {
            var bb = e.target.closest('[data-ovc]'); if (!bb) return;
            touched = true; setSw(bb.getAttribute('data-ovc'), false);
          });
          swBox.addEventListener('input', function (e) {
            if (!e.target.hasAttribute('data-ovcustom')) return;
            touched = true; var hv = e.target.value.toUpperCase();
            setSw(hv, !OPTION_SWATCHES.some(function (s) { return s[1] === hv; }));
          });
          var nameEl = f.elements[fields[0].name];
          nameEl.addEventListener('input', function () {
            if (touched) return;
            var guess = colourFromName(cleanName(nameEl.value));
            setSw(guess || '', false);
          });
        }
      });
    }
    // Colour choices: "🟢 Green" → "Green" with a green swatch, so every colour shows as a dot in the app.
    var COLOURS = [['vanilla cream', '#F5E6B8'], ['chocolate brown', '#8B5A3C'], ['baby blue', '#BFDBFE'], ['light blue', '#BFDBFE'],
      ['sky blue', '#7DD3FC'], ['navy blue', '#1E3A8A'], ['royal blue', '#2563EB'], ['baby pink', '#FBCFE8'], ['hot pink', '#EC4899'],
      ['light pink', '#FBCFE8'], ['rose gold', '#E8B4A0'], ['lilac', '#D8B4FE'], ['lavender', '#DDD6FE'], ['mint', '#A7F3D0'],
      ['teal', '#2DD4BF'], ['turquoise', '#5EEAD4'], ['peach', '#FDBA8C'], ['coral', '#FB7185'], ['maroon', '#9F1239'],
      ['burgundy', '#881337'], ['wine', '#7F1D1D'], ['navy', '#1E3A8A'], ['cream', '#FFF4D6'], ['ivory', '#FFFBEB'], ['beige', '#E7D7B8'],
      ['champagne', '#F3E5C0'], ['nude', '#E8C4A8'], ['brown', '#8B5A3C'], ['chocolate', '#7B4A2E'], ['caramel', '#C68A4E'],
      ['silver', '#CBD5E1'], ['grey', '#9CA3AF'], ['gray', '#9CA3AF'], ['gold', '#FBBF24'], ['white', '#FFFFFF'], ['black', '#1F2937'],
      ['red', '#F87171'], ['pink', '#F9A8C8'], ['orange', '#FB923C'], ['yellow', '#FDE047'], ['green', '#4ADE80'], ['blue', '#93C5FD'],
      ['purple', '#C4B5FD'], ['violet', '#A78BFA'], ['rainbow', '#FBBF24']].sort(function (a, b) { return b[0].length - a[0].length; });
    // The dots offered in the colour picker (name, colour).
    var OPTION_SWATCHES = [['White', '#FFFFFF'], ['Cream', '#FFF4D6'], ['Vanilla cream', '#F5E6B8'], ['Gold', '#FBBF24'], ['Yellow', '#FDE047'],
      ['Orange', '#FB923C'], ['Peach', '#FDBA8C'], ['Red', '#F87171'], ['Maroon', '#9F1239'], ['Pink', '#F9A8C8'], ['Baby pink', '#FBCFE8'],
      ['Rose gold', '#E8B4A0'], ['Purple', '#C4B5FD'], ['Lilac', '#D8B4FE'], ['Blue', '#93C5FD'], ['Royal blue', '#2563EB'], ['Navy', '#1E3A8A'],
      ['Teal', '#2DD4BF'], ['Mint', '#A7F3D0'], ['Green', '#4ADE80'], ['Brown', '#8B5A3C'], ['Silver', '#CBD5E1'], ['Black', '#1F2937']];
    function cleanName(n) { var s = String(n || '').replace(/^[^A-Za-z0-9À-ɏ]+/, '').trim(); return s || String(n || '').trim(); }
    function colourFromName(n) {
      var s = String(n || '').toLowerCase();
      var hit = COLOURS.find(function (c) { return new RegExp('\\b' + c[0] + '\\b').test(s); });
      return hit ? hit[1] : null;
    }
    function money(v) { var n = Number(String(v || '0').replace(/[,\s₦]/g, '')); return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; }
    // Number questions: each price row is named "1 digit", "2 digits"… (the app and server read the leading number).
    function digitsOf(n) { var m = /^\s*(\d+)/.exec(String(n || '')); return m ? Number(m[1]) : 0; }
    function digitsName(d) { return d + (d === 1 ? ' digit' : ' digits'); }

    body.addEventListener('click', async function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      var v, g;
      if (b.getAttribute('data-gadd') === 'number') {
        // Number cakes: the customer types the number; the price depends on how many digits it has.
        var na = await ask('New “number on the cake” question', [
          { name: 'name', label: 'Question', ph: 'What number would you like on your cake?' },
          { name: 'p1', label: 'Extra price for a single digit (₦)', mode: 'decimal', ph: '0',
            help: 'One number-shaped cake, e.g. 5. Added to the base price of ' + naira(p.price) + '; 0 = included.' },
          { name: 'p2', label: 'Extra price for two digits (₦)', mode: 'decimal', ph: '0',
            help: 'Two number-shaped cakes, e.g. 25. Leave empty if you only make single digits.' },
          { name: 'placeholder', label: 'Example for customers (optional)', ph: 'e.g. 5 or 25' },
          { name: 'required', label: 'Customers must answer this', type: 'check' }
        ], { name: 'What number would you like on your cake?', required: true });
        if (!na) return;
        var p1 = money(na.p1), p2 = na.p2 === '' ? null : money(na.p2);
        if (p1 == null || (na.p2 !== '' && p2 == null)) { A.toast('Enter the prices as numbers, e.g. 15000.', 'error'); return; }
        var gi = await A.sb.from('option_groups').insert({ menu_id: p.id, name: na.name, kind: 'number', required: !!na.required,
          placeholder: na.placeholder || null, sort_order: groups.reduce(function (mx, x) { return Math.max(mx, x.sort_order || 0); }, 0) + 1 }).select('id').single();
        if (gi.error) { A.toast('Couldn’t save: ' + (/kind_check/.test(errMsg(gi.error)) ? 'run supabase/number-cakes.sql first.' : errMsg(gi.error)), 'error'); return; }
        var tiers = [{ group_id: gi.data.id, name: digitsName(1), price: p1, sort_order: 1 }];
        if (p2 != null) tiers.push({ group_id: gi.data.id, name: digitsName(2), price: p2, sort_order: 2 });
        await run(A.sb.from('option_values').insert(tiers), 'Number question added');
        return;
      }
      if ((v = b.getAttribute('data-gadd'))) {
        var text = v === 'text', isMulti = v === 'multi', isDate = v === 'date', isPhoto = v === 'photo';
        var qt = QUESTION_TYPES.find(function (x) { return x[0] === v; }) || ['', 'choose one'];
        var EXAMPLES = { single: 'e.g. Size', multi: 'e.g. Fillings', qty: 'e.g. Extras', text: 'e.g. Message on the cake',
          date: 'e.g. When do you need it?', photo: 'e.g. A picture of the design you want', yesno: 'e.g. Is it a surprise?' };
        var a = await ask('New “' + qt[1].toLowerCase() + '” question', [
          { name: 'name', label: 'Question', ph: EXAMPLES[v] || '' },
          text ? { name: 'max_length', label: 'Longest answer (characters)', mode: 'numeric', ph: '40' } : null,
          isMulti ? { name: 'max_select', label: 'Most choices a customer can pick', mode: 'numeric', ph: 'e.g. 2', help: 'Leave empty to allow any number.' } : null,
          isDate ? { name: 'min_days', label: 'Days of notice', mode: 'numeric', ph: 'e.g. 2', help: 'The earliest date customers can pick is today + this many days. 0 = today.' } : null,
          text ? { name: 'placeholder', label: 'Example for customers (optional)', ph: 'e.g. Happy 10th, Tolu!' } : null,
          isPhoto ? { name: 'placeholder', label: 'Note for customers (optional)', ph: 'e.g. A clear photo of a cake you like' } : null,
          { name: 'required', label: 'Customers must answer this', type: 'check' }
        ].filter(Boolean), { required: v === 'single' });
        if (!a) return;
        var ms = isMulti && a.max_select ? Math.round(Number(a.max_select)) : null;
        if (isMulti && a.max_select && !(ms >= 1 && ms <= 50)) { A.toast('Enter how many they can pick as a number, e.g. 2.', 'error'); return; }
        var md = isDate ? Math.round(Number(a.min_days || 0)) : null;
        if (isDate && !(md >= 0 && md <= 365)) { A.toast('Enter the days of notice as a number, e.g. 2.', 'error'); return; }
        var ok = await run(A.sb.from('option_groups').insert({ menu_id: p.id, name: a.name, kind: v, required: !!a.required,
          max_length: text ? (Number(a.max_length) || 40) : null, placeholder: (text || isPhoto) ? (a.placeholder || null) : null,
          max_select: ms, min_days: md,
          sort_order: groups.reduce(function (mx, x) { return Math.max(mx, x.sort_order || 0); }, 0) + 1 }),
          CHOICE_KINDS.indexOf(v) >= 0 ? 'Question added. Now add its choices.' : 'Question added');
        if (!ok) A.toast('If it says “kind_check”, run supabase/order-form.sql first.', 'error');
        return;
      }
      if ((v = b.getAttribute('data-gedit'))) {
        g = groups.find(function (x) { return x.id === v; }); if (!g) return;
        var t = g.kind === 'text', isNum = g.kind === 'number', choice = CHOICE_KINDS.indexOf(g.kind) >= 0;
        var r = await ask('Edit question', [
          { name: 'name', label: 'Question' },
          // Fix a question made as the wrong type (e.g. a "choose one" that should be "choose several").
          (choice || t) ? { name: 'kind', label: 'Type', type: 'select',
            options: [['single', 'Choose one (from a list)'], ['multi', 'Choose several (from a list)'], ['qty', 'How many of each (+ / −)'], ['text', 'Customer types (a box to write in)']],
            help: choice && g.option_values.length ? 'Switching to “customer types” removes this question’s choices.' : '' } : null,
          (choice || t) ? { name: 'max_select', label: 'If “choose several”: most they can pick', mode: 'numeric', ph: 'empty = any' } : null,
          (choice || t) ? { name: 'max_length', label: 'If “customer types”: longest answer (characters)', mode: 'numeric', ph: '40' } : null,
          g.kind === 'date' ? { name: 'min_days', label: 'Days of notice', mode: 'numeric', ph: '0', help: 'The earliest date customers can pick is today + this many days.' } : null,
          (g.kind === 'yesno' || g.kind === 'date') ? null : { name: 'placeholder', label: g.kind === 'photo' ? 'Note for customers (optional)' : 'Example for customers (optional)' },
          { name: 'required', label: 'Customers must answer this', type: 'check' }
        ].filter(Boolean), g);
        if (!r) return;
        var kind = (choice || t) ? (r.kind || g.kind) : g.kind;
        var upd = { name: r.name, required: !!r.required, kind: kind, placeholder: r.placeholder || null };
        upd.max_length = kind === 'text' ? (Number(r.max_length) || g.max_length || 40) : null;
        upd.max_select = kind === 'multi' && Number(r.max_select) >= 1 ? Math.min(50, Math.round(Number(r.max_select))) : null;
        upd.min_days = kind === 'date' ? Math.max(0, Math.min(365, Math.round(Number(r.min_days) || 0))) : null;
        if (kind === 'text' && choice && g.option_values.length) {
          if (!await A.confirm('Turn “' + g.name + '” into a box customers type in? Its ' + g.option_values.length + ' choice(s) will be removed.', { danger: true, confirmLabel: 'Change type' })) return;
          var dv = await A.sb.from('option_values').delete().eq('group_id', g.id);
          if (dv.error) { A.toast('Couldn’t change it: ' + errMsg(dv.error), 'error'); return; }
        }
        await run(A.sb.from('option_groups').update(upd).eq('id', g.id), 'Saved');
        return;
      }
      if ((v = b.getAttribute('data-gdel'))) {
        g = groups.find(function (x) { return x.id === v; });
        if (g && await A.confirm('Delete the question “' + g.name + '” and its choices?', { danger: true, confirmLabel: 'Delete' }))
          await run(A.sb.from('option_groups').delete().eq('id', g.id), 'Deleted');
        return;
      }
      if ((v = b.getAttribute('data-gmove'))) {
        var i = groups.findIndex(function (x) { return x.id === v; }), j = i + Number(b.getAttribute('data-dir'));
        var order = groups.slice(); order.splice(j, 0, order.splice(i, 1)[0]);
        var res = await Promise.all(order.map(function (x, k) { return A.sb.from('option_groups').update({ sort_order: k + 1 }).eq('id', x.id); }));
        var bad = res.find(function (x) { return x.error; }); if (bad) A.toast('Couldn’t reorder: ' + errMsg(bad.error), 'error');
        await reload();
        return;
      }
      if ((v = b.getAttribute('data-vadd')) || (v = b.getAttribute('data-vedit'))) {
        var gid = b.getAttribute('data-vadd') || b.getAttribute('data-g');
        g = groups.find(function (x) { return x.id === gid; });
        var cur = b.hasAttribute('data-vedit') ? g.option_values.find(function (x) { return x.id === v; }) : null;
        if (g.kind === 'number') {
          // Number questions: a price per digit count.
          var have = g.option_values.map(function (x) { return digitsOf(x.name); });
          var nextD = cur ? digitsOf(cur.name) : (Math.max.apply(null, have.concat([0])) + 1);
          var nv = await ask(cur ? 'Price for ' + digitsName(nextD) : 'Price for more digits', [
            { name: 'digits', label: 'Digits', mode: 'numeric', ph: String(nextD) },
            { name: 'price', label: 'Extra price (₦)', mode: 'decimal', ph: '0', help: 'Added to the base price of ' + naira(p.price) + ' when the number has this many digits.' }
          ], { digits: String(nextD), price: cur ? (Number(cur.price) || '') : '' });
          if (!nv) return;
          var dd = Math.round(Number(nv.digits)), np = money(nv.price);
          if (!(dd >= 1 && dd <= 6) || np == null) { A.toast('Enter digits (1–6) and a price, e.g. 2 and 30000.', 'error'); return; }
          if (g.option_values.some(function (x) { return digitsOf(x.name) === dd && (!cur || x.id !== cur.id); })) { A.toast('There’s already a price for ' + digitsName(dd) + '.', 'error'); return; }
          var nrow = { name: digitsName(dd), price: np, sort_order: dd };
          if (cur) await run(A.sb.from('option_values').update(nrow).eq('id', cur.id), 'Saved');
          else { nrow.group_id = g.id; await run(A.sb.from('option_values').insert(nrow), 'Price added'); }
          return;
        }
        var isQty = g.kind === 'qty';
        var c = await ask(cur ? 'Edit choice' : 'New choice for “' + g.name + '”', [
          { name: 'name', label: 'Choice', ph: isQty ? 'e.g. Fried chicken' : 'e.g. 8 inch' },
          isQty
            ? { name: 'price', label: 'Price for each (₦)', mode: 'decimal', ph: '0', help: '0 = free. Customers pay this for every one they add.' }
            : { name: 'price', label: 'Extra price (₦)', mode: 'decimal', ph: '0',
                help: 'Added to the base price of ' + naira(p.price) + '. 0 means it’s included. Example: for a size that should cost ' + naira(Number(p.price) + 7000) + ' in total, enter 7000.' },
          isQty ? { name: 'max_qty', label: 'Most a customer can add (per item)', mode: 'numeric', ph: '10' } : null,
          { name: 'hint', label: 'Small note (optional)', ph: isQty ? 'e.g. 1 piece' : 'e.g. serves 15–20' },
          { name: 'swatch', label: 'Colour (for colour choices)', type: 'swatch',
            help: 'Pick the colour customers will see as a dot in the app; no emoji needed. Typing a name like “Green” picks it for you. Choose ∅ for choices that aren’t colours (sizes, flavours).' }
        ].filter(Boolean), cur ? { name: cleanName(cur.name), price: Number(cur.price) || '', hint: cur.hint, swatch: cur.swatch || colourFromName(cleanName(cur.name)), max_qty: cur.max_qty || 10 } : { max_qty: 10 });
        if (!c) return;
        var price = money(c.price);
        if (price == null) { A.toast('Enter the extra price as a number, e.g. 2500.', 'error'); return; }
        var mq = isQty ? Math.round(Number(c.max_qty || 10)) : null;
        if (isQty && !(mq >= 1 && mq <= 99)) { A.toast('Enter the most they can add as a number from 1 to 99.', 'error'); return; }
        var nm = cleanName(c.name);
        var sw = /^#[0-9a-f]{6}$/i.test(c.swatch || '') ? c.swatch.toUpperCase() : null; // ∅ = not a colour
        var row = { name: nm, price: price, hint: c.hint || null, swatch: sw };
        if (isQty) row.max_qty = mq;
        if (cur) await run(A.sb.from('option_values').update(row).eq('id', cur.id), 'Saved');
        else { row.group_id = g.id; row.sort_order = g.option_values.length + 1; await run(A.sb.from('option_values').insert(row), 'Choice added'); }
        return;
      }
      if ((v = b.getAttribute('data-vdel'))) {
        if (await A.confirm('Delete this choice?', { danger: true, confirmLabel: 'Delete' })) await run(A.sb.from('option_values').delete().eq('id', v), 'Deleted');
        return;
      }
      if ((v = b.getAttribute('data-vmove'))) {
        g = groups.find(function (x) { return x.id === b.getAttribute('data-g'); }); if (!g) return;
        var vi = g.option_values.findIndex(function (x) { return x.id === v; }), vj = vi + Number(b.getAttribute('data-dir'));
        if (vi < 0 || vj < 0 || vj >= g.option_values.length) return;
        var vorder = g.option_values.slice(); vorder.splice(vj, 0, vorder.splice(vi, 1)[0]);
        var vres = await Promise.all(vorder.map(function (x, k) { return A.sb.from('option_values').update({ sort_order: k + 1 }).eq('id', x.id); }));
        var vbad = vres.find(function (x) { return x.error; }); if (vbad) A.toast('Couldn’t reorder: ' + errMsg(vbad.error), 'error');
        await reload();
        return;
      }
      if (b.hasAttribute('data-apply')) { applyToOthers(); return; }
    });

    /** Copy this product's options onto other products (replacing theirs). */
    function applyToOthers() {
      var main = mainOf(p);
      var pool = S.products.filter(function (x) { return x.id !== p.id; });
      var same = main ? pool.filter(function (x) { var mm = mainOf(x); return mm && mm.id === main.id; }) : [];
      var list = same.length ? same : pool;
      var f = document.createElement('form'); f.className = 'cg-form'; f.noValidate = true;
      f.innerHTML =
        '<p class="pp-note" style="margin:0">Give these products the same options as <b>' + esc(p.name) + '</b> (' + groups.map(function (x) { return esc(x.name); }).join(', ') + '). ' +
          '<b>Their current options are replaced.</b> Prices of the choices are copied as they are.</p>' +
        '<label style="display:flex;gap:8px;align-items:center;font-weight:700"><input type="checkbox" data-all checked> Select all</label>' +
        '<div style="display:flex;flex-direction:column;gap:8px;max-height:46vh;overflow:auto">' + list.map(function (x) {
          var has = (S.optGroups || []).some(function (gg) { return gg.menu_id === x.id; });
          return '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="t" value="' + esc(x.id) + '" checked> ' + esc(x.name) +
            ' <small class="cg-help" style="margin:0">' + esc(naira(x.price)) + (has ? ' · has options' : '') + '</small></label>';
        }).join('') + '</div>';
      f.querySelector('[data-all]').addEventListener('change', function (e) {
        Array.prototype.forEach.call(f.querySelectorAll('input[name="t"]'), function (c) { c.checked = e.target.checked; });
      });
      var busy = false;
      var mm = A.modal({ title: 'Use these options on other products', body: f, actions: [
        { label: 'Cancel', variant: 'ghost', onClick: function (close) { close(); } },
        { label: 'Apply', variant: 'primary', onClick: async function (close) {
          if (busy) return;
          var ids = Array.prototype.filter.call(f.querySelectorAll('input[name="t"]'), function (c) { return c.checked; }).map(function (c) { return c.value; });
          if (!ids.length) { A.toast('Tick at least one product.', 'error'); return; }
          if (!await A.confirm('Replace the options on ' + ids.length + ' product' + (ids.length === 1 ? '' : 's') + '?', { confirmLabel: 'Replace options' })) return;
          busy = true;
          var btn = mm.el.querySelector('.modal-actions .btn-primary'); A.setLoading(btn, true, 'Applying…');
          var failed = 0;
          for (var k = 0; k < ids.length; k++) {
            var del = await A.sb.from('option_groups').delete().eq('menu_id', ids[k]);
            if (del.error) { failed++; continue; }
            for (var q = 0; q < groups.length; q++) {
              var sg = groups[q];
              var ins = await A.sb.from('option_groups').insert({ menu_id: ids[k], name: sg.name, kind: sg.kind, required: sg.required, max_length: sg.max_length, placeholder: sg.placeholder, sort_order: sg.sort_order, max_select: sg.max_select == null ? null : sg.max_select, min_days: sg.min_days == null ? null : sg.min_days }).select('id').single();
              if (ins.error) { failed++; break; }
              if (sg.option_values.length) {
                var vi2 = await A.sb.from('option_values').insert(sg.option_values.map(function (ov) { return { group_id: ins.data.id, name: ov.name, price: ov.price, hint: ov.hint, swatch: ov.swatch, sort_order: ov.sort_order, max_qty: ov.max_qty || 10 }; }));
                if (vi2.error) { failed++; break; }
              }
            }
          }
          // Refresh the product list's option summary.
          var all = await A.sb.from('option_groups').select('id,menu_id,name,required').order('sort_order');
          if (!all.error) S.optGroups = all.data || [];
          A.setLoading(btn, false); busy = false; close();
          if (failed) A.toast('Done, but ' + failed + ' product' + (failed === 1 ? '' : 's') + ' couldn’t be updated. Try again.', 'error');
          else A.toast('Options applied to ' + ids.length + ' product' + (ids.length === 1 ? '' : 's') + '.', 'success');
        } }
      ] });
    }
    body.addEventListener('change', async function (e) {
      if (!e.target.matches('[data-copy]') || !e.target.value) return;
      var from = S.products.find(function (x) { return x.id === e.target.value; });
      if (!from || !await A.confirm('Copy all options from “' + from.name + '”?', { confirmLabel: 'Copy' })) { e.target.value = ''; return; }
      var src = await A.sb.from('option_groups').select('name,kind,required,max_length,placeholder,sort_order,max_select,min_days,option_values(name,price,hint,swatch,sort_order,max_qty)').eq('menu_id', from.id);
      if (src.error) { A.toast('Couldn’t copy: ' + errMsg(src.error), 'error'); return; }
      for (var k = 0; k < src.data.length; k++) {
        var sg = src.data[k];
        var ins = await A.sb.from('option_groups').insert({ menu_id: p.id, name: sg.name, kind: sg.kind, required: sg.required, max_length: sg.max_length, placeholder: sg.placeholder, sort_order: sg.sort_order, max_select: sg.max_select == null ? null : sg.max_select, min_days: sg.min_days == null ? null : sg.min_days }).select('id').single();
        if (ins.error) { A.toast('Couldn’t copy: ' + errMsg(ins.error), 'error'); break; }
        if ((sg.option_values || []).length) {
          var vi = await A.sb.from('option_values').insert(sg.option_values.map(function (ov) { return { group_id: ins.data.id, name: ov.name, price: ov.price, hint: ov.hint, swatch: ov.swatch, sort_order: ov.sort_order, max_qty: ov.max_qty || 10 }; }));
          if (vi.error) { A.toast('Couldn’t copy: ' + errMsg(vi.error), 'error'); break; }
        }
      }
      A.toast('Options copied', 'success');
      await reload();
    });

    body.innerHTML = A.skeletonBlocks(3, 'line');
    await reload();
    if (!m.isOpen()) return;
  }

  function usage(cid) { return S.links.filter(function (l) { return l.customization_id === cid; }).length; }
  function renderAddons() {
    var box = root.querySelector('[data-addons]');
    var list = S.customs.slice().sort(function (a, b) { return String(a.type).localeCompare(String(b.type)) || String(a.name).localeCompare(String(b.name)); });
    if (!list.length) { box.innerHTML = A.emptyState('No add-ons yet', 'Add-ons are optional things customers can add to a product, like candles or gift wrapping.', I.plus); return; }
    box.innerHTML = '<p class="pp-note">Add-ons and extras are optional things customers can pick on a product page, like birthday candles or gift wrapping. Choose which products offer them in each product’s editor. Price 0 = free. With “how many”, customers tap + / − and pay the price for each one.</p>' +
      '<div class="card flush"><div class="table-wrap"><table class="table table-cards pp-atable"><thead><tr><th>Name</th><th>Type</th><th class="num">Price</th><th class="num">Used by</th><th class="text-right"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
      list.map(function (c) {
        var n = usage(c.id);
        return '<tr><td class="pp-a-name"><b>' + esc(c.name) + '</b></td><td class="pp-a-type">' + (c.type === 'side' ? 'Extra' : 'Add-on') + '</td>' +
          '<td class="num pp-a-price">' + (Number(c.price) ? esc(naira(c.price)) : 'Free') +
            '<br><small class="cg-help" style="margin:0">' + (Number(c.max_qty) > 1 ? '+ / − up to ' + Number(c.max_qty) : 'tick once') + '</small></td><td class="num pp-a-used">' + plural(n, 'product') + '</td>' +
          '<td class="text-right nowrap pp-a-acts"><button type="button" class="btn btn-ghost btn-sm" data-aedit="' + esc(c.id) + '">Edit</button> ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-adel="' + esc(c.id) + '" style="color:var(--red)">Delete</button></td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function openAddon(c, onCreated) {
    var editing = !!c;
    var form = document.createElement('form');
    form.className = 'cg-form';
    form.noValidate = true;
    form.innerHTML =
      '<div class="field"><label for="ad-name">Name <span class="cg-req" aria-hidden="true">*</span></label>' +
        '<input id="ad-name" name="name" class="input" maxlength="80" autocomplete="off" autofocus placeholder="e.g. Birthday Candles" value="' + esc(editing ? c.name : '') + '">' +
        '<span class="cg-err" data-err="name" role="alert"></span></div>' +
      '<div class="field"><label for="ad-price">Price</label><div class="pp-money"><span aria-hidden="true">₦</span><input id="ad-price" name="price" class="input" inputmode="decimal" value="' + esc(editing ? String(Number(c.price) || 0) : '') + '" placeholder="0 for free"></div>' +
        '<span class="cg-err" data-err="price" role="alert"></span></div>' +
      '<div class="field"><span class="cg-lbl">Type</span><div class="cg-seg" role="radiogroup" aria-label="Type">' +
        '<button type="button" role="radio" data-type="topping">Add-on<small>e.g. candles, frosting</small></button>' +
        '<button type="button" role="radio" data-type="side">Extra<small>e.g. gift box, plates</small></button></div></div>' +
      '<div class="field"><span class="cg-lbl">How customers pick it</span><div class="cg-seg" role="radiogroup" aria-label="How customers pick it">' +
        '<button type="button" role="radio" data-pick="many">How many (+ / −)<small>e.g. 3 candles, 2 pieces of chicken</small></button>' +
        '<button type="button" role="radio" data-pick="once">Just tick it<small>only once, e.g. chilled delivery</small></button></div></div>' +
      '<div class="field" data-maxrow><label for="ad-max">Most a customer can add (per item)</label>' +
        '<input id="ad-max" name="max_qty" class="input" inputmode="numeric" maxlength="2" value="' + esc(editing && Number(c.max_qty) > 1 ? String(c.max_qty) : '10') + '">' +
        '<span class="cg-err" data-err="max" role="alert"></span></div>' +
      '<button type="submit" hidden aria-hidden="true" tabindex="-1"></button>';
    var type = editing ? c.type : 'topping';
    // New add-ons: + / − by default; existing ones keep what they have.
    var pickMany = editing ? Number(c.max_qty || 1) > 1 : true;
    function paintPick() {
      Array.prototype.forEach.call(form.querySelectorAll('[data-pick]'), function (b) { var on = (b.getAttribute('data-pick') === 'many') === pickMany; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
      form.querySelector('[data-maxrow]').hidden = !pickMany;
    }
    form.addEventListener('click', function (e) { var b = e.target.closest('[data-pick]'); if (b) { pickMany = b.getAttribute('data-pick') === 'many'; paintPick(); } });
    paintPick();
    function paintType() { Array.prototype.forEach.call(form.querySelectorAll('[data-type]'), function (b) { var on = b.getAttribute('data-type') === type; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }); }
    form.addEventListener('click', function (e) { var b = e.target.closest('[data-type]'); if (b) { type = b.getAttribute('data-type'); paintType(); } });
    paintType();
    function err(n, msg) { var el = form.querySelector('[data-err="' + n + '"]'); if (el) el.textContent = msg || ''; }

    var busy = false, m;
    async function save() {
      if (busy) return;
      err('name', ''); err('price', '');
      var name = form.elements.name.value.trim().replace(/\s+/g, ' ');
      var rawPrice = form.elements.price.value.replace(/[,\s₦]/g, '');
      var price = rawPrice ? Number(rawPrice) : 0;
      if (!name) { err('name', 'Enter a name.'); form.elements.name.focus(); return; }
      if (S.customs.some(function (x) { return norm(x.name) === norm(name) && (!editing || x.id !== c.id); })) { err('name', 'An add-on with this name already exists.'); return; }
      if (!isFinite(price) || price < 0) { err('price', 'Enter a price, or 0 for free.'); return; }
      err('max', '');
      var maxQty = pickMany ? Math.round(Number(form.elements.max_qty.value)) : 1;
      if (pickMany && !(maxQty >= 2 && maxQty <= 99)) { err('max', 'Enter a number from 2 to 99.'); form.elements.max_qty.focus(); return; }
      busy = true;
      var btn = m.el.querySelector('.modal-actions .btn-primary');
      A.setLoading(btn, true, 'Saving…');
      try {
        var payload = { name: name, price: Math.round(price * 100) / 100, type: type, max_qty: maxQty };
        var res = editing
          ? await A.sb.from('customizations').update(payload).eq('id', c.id).select('id,name,price,type,max_qty').single()
          : await A.sb.from('customizations').insert(payload).select('id,name,price,type,max_qty').single();
        if (res.error) { A.toast('Couldn’t save: ' + errMsg(res.error), 'error'); return; }
        if (editing) Object.assign(c, res.data); else S.customs.push(res.data);
        m.close();
        A.toast(editing ? 'Saved “' + res.data.name + '”' : 'Added “' + res.data.name + '”', 'success');
        if (onCreated && !editing) onCreated(res.data);
        else if (ui.tab === 'addons') renderAll();
      } finally {
        busy = false;
        if (m.isOpen()) A.setLoading(btn, false);
      }
    }
    form.addEventListener('submit', function (e) { e.preventDefault(); save(); });
    m = A.modal({
      title: editing ? 'Edit add-on' : 'New add-on', body: form,
      actions: [
        { label: 'Cancel', variant: 'ghost', onClick: function (close) { close(); } },
        { label: editing ? 'Save changes' : 'Add', variant: 'primary', onClick: function () { save(); } }
      ]
    });
  }

  async function deleteAddon(c) {
    var n = usage(c.id);
    var ok = await A.confirm('Delete “' + c.name + '”?' + (n ? ' It will be removed from ' + plural(n, 'product') + '.' : '') + ' This can’t be undone.', { danger: true, confirmLabel: 'Delete add-on' });
    if (!ok) return;
    var res = await A.sb.from('customizations').delete().eq('id', c.id);
    if (res.error) { A.toast('Couldn’t delete: ' + errMsg(res.error), 'error'); return; }
    S.customs = S.customs.filter(function (x) { return x.id !== c.id; });
    S.links = S.links.filter(function (l) { return l.customization_id !== c.id; });
    A.toast('Deleted “' + c.name + '”', 'success');
    renderAll();
  }

  /* ---------------- Excel / CSV ---------------- */

  var CSV_COLS = ['id', 'name', 'price', 'sale_price', 'sale_ends', 'stock_qty', 'in_stock', 'featured', 'badges', 'category', 'description', 'image_url'];
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",;\r\n]|^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /** Every normal product as a UTF-8 CSV (with BOM so Excel reads ₦ and accents correctly). */
  function exportCsv() {
    var list = shopProducts().slice().sort(function (a, b) {
      return catPath(subOf(a)).localeCompare(catPath(subOf(b))) || byShopOrder(a, b);
    });
    var lines = [CSV_COLS.join(',')].concat(list.map(function (p) {
      return [p.id, p.name, Number(p.price) || 0, p.sale_price == null ? '' : Number(p.sale_price),
        p.sale_price != null && p.sale_ends_at ? A.lagosDateKey(p.sale_ends_at) : '',
        p.stock_qty == null ? '' : p.stock_qty, p.is_available === false ? 'no' : 'yes', p.is_featured ? 'yes' : 'no',
        (p.badges || []).join('|'), catPath(subOf(p)), p.description || '', p.image_url || ''].map(csvCell).join(',');
    }));
    var blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'u-angel-products-' + A.lagosDateKey() + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    A.toast('Exported ' + plural(list.length, 'product') + '. Edit it in Excel, save as CSV, then use Import.', 'success');
  }

  /** CSV text → [{ cells, n }] (n = spreadsheet row number). Handles quotes, "" escapes, commas and
   *  line breaks inside quotes, a BOM, Windows line endings, and Excel's ";" files. Blank rows dropped. */
  function parseCsv(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var nl = text.search(/\r|\n/), firstLine = nl === -1 ? text : text.slice(0, nl);
    var sep = firstLine.indexOf(',') === -1 && firstLine.indexOf(';') !== -1 ? ';' : ',';
    var rows = [], row = [], f = '', q = false, i, ch;
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      if (q) {
        if (ch === '"') { if (text.charAt(i + 1) === '"') { f += '"'; i++; } else q = false; }
        else f += ch;
      } else if (ch === '"' && f === '') q = true;
      else if (ch === sep) { row.push(f); f = ''; }
      else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text.charAt(i + 1) === '\n') i++;
        row.push(f); rows.push(row); row = []; f = '';
      } else f += ch;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.map(function (cells, k) { return { cells: cells, n: k + 1 }; })
      .filter(function (r) { return r.cells.some(function (c) { return String(c).trim() !== ''; }); });
  }
  function yesNo(s) {
    s = norm(s);
    if (/^(yes|y|true|1|on)$/.test(s)) return true;
    if (/^(no|n|false|0|off)$/.test(s)) return false;
    return null;
  }
  function moneyIn(s) {
    var raw = String(s == null ? '' : s).replace(/[,\s₦]/g, '').replace(/^NGN/i, '');
    if (!raw) return null;
    var v = Number(raw);
    return isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
  }
  /** "2026-12-24", or what Excel turns it into ("24/12/2026", day first) → "YYYY-MM-DD", else null. */
  function dateKeyIn(s) {
    var m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(s))) return mk(m[1], m[2], m[3]);
    if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(s))) return Number(m[2]) > 12 ? mk(m[3], m[1], m[2]) : mk(m[3], m[2], m[1]);
    return null;
    function mk(y, mo, d) {
      y = Number(y); mo = Number(mo); d = Number(d);
      var dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
      return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
    }
  }
  function pathKey(s) { return String(s || '').split(/>|›/).map(function (x) { return norm(x).replace(/\s+/g, ' '); }).filter(Boolean).join('>'); }

  function pickImport() {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.csv,text/csv';
    inp.addEventListener('change', function () { var f = inp.files && inp.files[0]; if (f) readImport(f); });
    inp.click();
  }
  async function readImport(file) {
    if (file.size > 10 * 1024 * 1024) { A.toast('That file is larger than 10 MB.', 'error'); return; }
    var text;
    try { text = await file.text(); } catch (e) { A.toast('Couldn’t read the file: ' + errMsg(e), 'error'); return; }
    var rows = parseCsv(text);
    if (rows.length < 2) { A.toast('The file has no product rows.', 'error'); return; }
    var head = rows[0].cells.map(function (h) { return norm(h).replace(/[\s-]+/g, '_'); });
    if (head.indexOf('name') === -1) { A.toast('Couldn’t find a “name” column. Use a file made with Export as the starting point.', 'error'); return; }
    showImportPreview(planImport(head, rows.slice(1)), file.name);
  }

  /** Checks every row. Returns { updates: [{ p, patch }], inserts: [row], errors: [{ n, name, msg }], same }. */
  function planImport(head, rows) {
    var col = {};
    head.forEach(function (h, i) { if (col[h] == null) col[h] = i; });
    var byId = {}, nameOwner = {}, catByPath = {};
    S.products.forEach(function (p) { byId[p.id] = p; nameOwner[norm(p.name)] = p.id; });
    allShopCats().forEach(function (c) { var k = pathKey(catPath(c)); if (!catByPath[k]) catByPath[k] = c; });
    var seenNames = {}, seenIds = {}, out = { updates: [], inserts: [], errors: [], same: 0 };

    rows.forEach(function (r) {
      var get = function (k) {
        if (col[k] == null) return undefined;
        var v = r.cells[col[k]];
        return String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim();
      };
      var errs = [], row = {};
      var id = get('id') || '', cur = null;
      if (id) {
        cur = byId[id];
        if (!cur) errs.push('unknown id (not one of your products; clear the id to add it as new)');
        else if (cur.is_campaign) errs.push('this id is a Christmas pre-order package');
        else if (seenIds[id]) errs.push('this product is in the file twice');
        seenIds[id] = true;
      }
      var name = (get('name') || '').replace(/\s+/g, ' ');
      if (!name) errs.push('name is empty');
      else if (name.length > 120) errs.push('name is longer than 120 characters');
      else if (nameOwner[norm(name)] && nameOwner[norm(name)] !== id) errs.push('another product is already called “' + name + '”');
      else if (seenNames[norm(name)]) errs.push('the name “' + name + '” is in the file twice');
      else row.name = name;
      if (name) seenNames[norm(name)] = true;

      var priceS = get('price');
      if (priceS !== undefined || !cur) {
        var pr = moneyIn(priceS);
        if (pr == null) errs.push(priceS ? 'price “' + priceS + '” isn’t a number' : 'price is empty');
        else row.price = pr;
      }
      var basePrice = row.price != null ? row.price : cur ? Number(cur.price) : null;
      var saleS = get('sale_price');
      if (saleS !== undefined) {
        if (!saleS) { row.sale_price = null; row.sale_ends_at = null; }
        else {
          var sp = moneyIn(saleS);
          if (sp == null) errs.push('sale price “' + saleS + '” isn’t a number');
          else if (basePrice != null && !(sp < basePrice)) errs.push('sale price must be lower than the price');
          else row.sale_price = sp;
        }
      } else if (cur && row.price != null && cur.sale_price != null && Number(cur.sale_price) >= row.price) {
        row.sale_price = null; row.sale_ends_at = null;   // the new price makes the old sale meaningless
      }
      var endS = get('sale_ends');
      if (endS !== undefined && row.sale_price != null) {
        if (!endS) row.sale_ends_at = null;
        else {
          var key = dateKeyIn(endS);
          if (!key) errs.push('sale end “' + endS + '” isn’t a date (use YYYY-MM-DD)');
          else row.sale_ends_at = cur && cur.sale_ends_at && A.lagosDateKey(cur.sale_ends_at) === key ? cur.sale_ends_at : endOfLagosDay(key);
        }
      }
      var stockS = get('stock_qty');
      if (stockS !== undefined) {
        var sq = Number(stockS.replace(/[,\s]/g, ''));
        if (!stockS) row.stock_qty = null;
        else if (!isFinite(sq) || sq < 0 || Math.round(sq) !== sq) errs.push('stock “' + stockS + '” isn’t a whole number');
        else row.stock_qty = sq;
      }
      [['in_stock', 'is_available', 'in stock'], ['featured', 'is_featured', 'featured']].forEach(function (x) {
        var s = get(x[0]);
        if (s === undefined || s === '') return;
        var yn = yesNo(s);
        if (yn == null) errs.push(x[2] + ' should be yes or no');
        else row[x[1]] = yn;
      });
      var badgeS = get('badges');
      if (badgeS !== undefined) {
        var bs = badgeS.split('|').map(function (b) { return b.trim().replace(/\s+/g, ' '); }).filter(Boolean)
          .filter(function (b, i, a) { return a.findIndex(function (o) { return norm(o) === norm(b); }) === i; });
        if (bs.length > MAX_BADGES) errs.push('up to ' + MAX_BADGES + ' badges');
        else if (bs.some(function (b) { return b.length > BADGE_LEN; })) errs.push('badges can be up to ' + BADGE_LEN + ' characters');
        else row.badges = bs;
      }
      var catS = get('category');
      if (catS !== undefined || !cur) {
        if (!catS) errs.push('category is empty');
        else {
          var c = catByPath[pathKey(catS)];
          if (!c) errs.push('unknown category “' + catS + '” (write it as Main > Sub, like the Categories page)');
          else row.category_id = c.id;
        }
      }
      var descS = get('description');
      if (descS !== undefined) {
        if (descS.length > 1000) errs.push('description is longer than 1000 characters');
        else row.description = descS || null;
      }
      var imgS = get('image_url');
      if (imgS !== undefined) {
        if (imgS && !/^https?:\/\/\S+$/i.test(imgS)) errs.push('image_url must start with https://');
        else row.image_url = imgS || null;
      }

      if (errs.length) { out.errors.push({ n: r.n, name: name || (cur && cur.name) || '', msg: errs.join('; ') }); return; }
      if (cur) {
        var patch = {};
        Object.keys(row).forEach(function (k) {
          var a = row[k], b = cur[k];
          var same = Array.isArray(a) ? JSON.stringify(a) === JSON.stringify(b || [])
            : typeof a === 'number' ? b != null && Number(b) === a
            : a === null ? b == null
            : k === 'sale_ends_at' ? !!b && new Date(a).getTime() === new Date(b).getTime()
            : a === b;
          if (!same) patch[k] = a;
        });
        if (Object.keys(patch).length) out.updates.push({ p: cur, patch: patch }); else out.same++;
      } else {
        row.is_available = row.is_available !== false;
        row.is_featured = !!row.is_featured;
        if (!row.badges) row.badges = [];
        row.images = [];
        if (row.sale_price === undefined) row.sale_price = null;
        out.inserts.push(row);
      }
    });
    return out;
  }
  var FIELD_LABELS = { name: 'name', price: 'price', sale_price: 'sale', sale_ends_at: 'sale end', stock_qty: 'stock', is_available: 'in stock',
    is_featured: 'featured', badges: 'badges', category_id: 'category', description: 'description', image_url: 'photo' };

  function showImportPreview(plan, fileName) {
    var nU = plan.updates.length, nN = plan.inserts.length, nE = plan.errors.length, total = nU + nN;
    var body = document.createElement('div');
    body.className = 'cg-form';
    body.innerHTML =
      '<p class="pp-note" style="margin:0">From <b>' + esc(fileName) + '</b>. Nothing changes until you press Apply.' +
        (nE ? ' Rows with errors are skipped: fix them in the file and import it again.' : '') + '</p>' +
      '<div class="pp-imp-sum">' +
        '<div><b>' + nU + '</b><span>to update</span></div>' +
        '<div><b>' + nN + '</b><span>new</span></div>' +
        '<div><b>' + plan.same + '</b><span>unchanged</span></div>' +
        '<div class="' + (nE ? 'bad' : '') + '"><b>' + nE + '</b><span>with errors</span></div></div>' +
      (S.noTools ? '<p class="cg-help" style="color:#B45309;font-weight:600">Sale, stock, badges and Featured are ignored until supabase/product-tools.sql is run.</p>' : '') +
      (nE ? '<div class="field"><span class="cg-lbl">Errors</span><ul class="pp-imp-list bad">' + plan.errors.slice(0, 200).map(function (e) {
          return '<li><b>Row ' + e.n + '</b>' + (e.name ? ' · ' + esc(e.name) : '') + ': ' + esc(e.msg) + '</li>';
        }).join('') + (nE > 200 ? '<li>…and ' + (nE - 200) + ' more</li>' : '') + '</ul></div>' : '') +
      (nU ? '<details class="pp-more-fields"><summary>Show the ' + plural(nU, 'update') + '</summary><ul class="pp-imp-list">' + plan.updates.slice(0, 300).map(function (u) {
          return '<li><b>' + esc(u.p.name) + '</b>: ' + Object.keys(u.patch).map(function (k) {
            var v = u.patch[k];
            return esc(FIELD_LABELS[k] || k) + (k === 'price' || k === 'sale_price' ? ' ' + (v == null ? 'removed' : esc(naira(v))) : k === 'stock_qty' ? ' ' + (v == null ? 'not counted' : esc(String(v))) : '');
          }).join(', ') + '</li>';
        }).join('') + (nU > 300 ? '<li>…and ' + (nU - 300) + ' more</li>' : '') + '</ul></details>' : '') +
      (nN ? '<details class="pp-more-fields"><summary>Show the ' + plural(nN, 'new product') + '</summary><ul class="pp-imp-list">' + plan.inserts.slice(0, 300).map(function (r) {
          return '<li><b>' + esc(r.name) + '</b> · ' + esc(naira(r.price)) + ' · ' + esc(fullPath(S.catById[r.category_id])) + '</li>';
        }).join('') + (nN > 300 ? '<li>…and ' + (nN - 300) + ' more</li>' : '') + '</ul></details>' : '') +
      (!total ? '<p class="cg-help">' + (nE ? 'Nothing to apply: every changed row has an error.' : 'Nothing to change: the file matches your products.') + '</p>' : '');

    async function apply(close) {
      var failed = [], updated = 0, added = 0;
      // Each row has its own values: small parallel batches of single-row updates.
      await inBatches(plan.updates, 10, function (u) {
        var patch = fitPayload(Object.assign({}, u.patch));
        if (!Object.keys(patch).length) return Promise.resolve(null);
        return A.sb.from('menu').update(patch).eq('id', u.p.id).then(function (r) { if (r.error) failed.push(u.p.name + ': ' + errMsg(r.error)); else updated++; return r; });
      });
      var parts = chunks(plan.inserts.map(function (r) { return fitPayload(Object.assign({}, r)); }), 100);
      for (var i = 0; i < parts.length; i++) {
        var ins = await A.sb.from('menu').insert(parts[i]);
        if (ins.error) failed.push(plural(parts[i].length, 'new product') + ': ' + errMsg(ins.error)); else added += parts[i].length;
      }
      close();
      try { await load(); } catch (e) { A.toast('Imported, but couldn’t reload the list: ' + errMsg(e), 'error'); }
      ui.sel.clear(); ui.reorder = null;
      renderAll();
      var msg = 'Updated ' + plural(updated, 'product') + ', added ' + added + '.';
      if (failed.length) A.toast(msg + ' Couldn’t save ' + failed.length + ': ' + failed.slice(0, 3).join(' · ') + (failed.length > 3 ? ' …' : ''), 'error');
      else A.toast(msg + (nE ? ' ' + plural(nE, 'row') + ' with errors skipped.' : ''), 'success');
    }
    A.modal({ title: 'Import products', body: body, wide: true, actions: [
      { label: 'Cancel', variant: 'ghost', onClick: function (close) { close(); } },
      { label: total ? 'Apply ' + plural(total, 'change') : 'Nothing to apply', variant: 'primary', disabled: !total, loadingLabel: 'Importing…', onClick: function (close) { return apply(close); } }
    ] });
  }

  /* ---------------- Register ---------------- */

  async function mount(el) {
    var wrap = document.createElement('div');
    wrap.className = 'pp-page';
    el.innerHTML = '';
    el.appendChild(wrap);
    root = wrap;
    ui.reorder = null; ui.sel = new Set();
    wrap.innerHTML = '<div class="page-head"><div><h1>Products</h1><p class="pp-sub">Loading products…</p></div></div><div class="pp-grid">' + A.skeletonBlocks(8, 'pp-sk') + '</div>';
    wrap.addEventListener('click', onClick);
    wrap.addEventListener('input', onInput);
    wrap.addEventListener('change', onChange);
    wrap.addEventListener('error', onImgError, true);
    wrap.addEventListener('dragstart', onDragStart);
    wrap.addEventListener('dragover', onDragOver);
    wrap.addEventListener('drop', onDrop);
    wrap.addEventListener('dragend', onDragEnd);
    try {
      await load();
    } catch (e) {
      if (root !== wrap) return;
      wrap.innerHTML = '<div class="page-head"><div><h1>Products</h1></div></div>';
      wrap.appendChild(A.errorState(errMsg(e), function () { mount(el); }));
      return;
    }
    if (root === wrap) renderAll();
  }

  A.registerSection({ id: 'products', label: 'Products', icon: I.box, order: 4, render: mount });
})();
