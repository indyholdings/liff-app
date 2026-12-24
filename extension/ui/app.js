/* Sidecar shared UI — used by the Chrome extension panel and by staff.html.
 * No framework, no build step. API data is only ever written with textContent / properties.
 * Contract: docs/sidecar-contract.md
 */
(function (global) {
  'use strict';

  // ------------------------------------------------------------------ brand
  // Static, chosen when the UI is built: extension/brand.js sets window.SIDECAR_BRAND before this
  // file loads. Asset paths in it are relative to the extension root, one level above this script.
  const SCRIPT_SRC = (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) || '';
  const BRAND = (function () {
    const raw = global.SIDECAR_BRAND && typeof global.SIDECAR_BRAND === 'object' ? global.SIDECAR_BRAND : {};
    let root = '';
    try { root = SCRIPT_SRC ? new URL('../', SCRIPT_SRC).href : ''; } catch (_) { root = ''; }
    const asset = (p) => {
      if (!p || typeof p !== 'string') return '';
      try { return root ? new URL(p, root).href : p; } catch (_) { return ''; }
    };
    const pair = (light, dark) => { const l = asset(light); return l ? { light: l, dark: asset(dark) || l } : null; };
    return {
      id: String(raw.id || 'sidecar'),
      name: String(raw.name || 'Sidecar'),
      tagline: raw.tagline ? String(raw.tagline) : '',
      theme: String(raw.theme || 'default'),
      mark: pair(raw.logo_mark, raw.logo_mark_on_dark),
      landscape: pair(raw.logo_landscape, raw.logo_landscape_on_dark),
      fontsCss: asset(raw.fonts_css),
    };
  })();

  /** Theme attribute, bundled fonts and page title. Runs once, as soon as this file loads. */
  function applyBrand() {
    if (typeof document === 'undefined') return;
    const html = document.documentElement;
    html.dataset.theme = BRAND.theme;
    if (BRAND.fontsCss && !document.querySelector('link[data-sc-fonts]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = BRAND.fontsCss;
      link.setAttribute('data-sc-fonts', '');
      document.head.append(link);
    }
    if (BRAND.name !== 'Sidecar' && /^Sidecar\b/.test(document.title)) document.title = document.title.replace(/^Sidecar\b/, BRAND.name);
  }
  applyBrand();

  /**
   * The brand's logo as an element, or null when the brand has none.
   * kind: "mark" | "landscape". on: "auto" follows the colour scheme, "dark" is for a dark surface,
   * "light" for a light one whatever the scheme.
   */
  function brandLogo(kind, on, cls) {
    const set = kind === 'landscape' ? BRAND.landscape : BRAND.mark;
    if (!set) return null;
    const img = document.createElement('img');
    img.alt = BRAND.name;
    img.decoding = 'async';
    if (on === 'dark' || on === 'light' || set.dark === set.light) {
      img.src = on === 'dark' ? set.dark : set.light;
      img.className = cls || '';
      return img;
    }
    img.src = set.light;
    const pic = document.createElement('picture');
    pic.className = cls || '';
    const dark = document.createElement('source');
    dark.srcset = set.dark;
    dark.media = '(prefers-color-scheme: dark)';
    pic.append(dark, img);
    return pic;
  }

  // ------------------------------------------------------------------ profile
  // What kind of business this deployment serves. Comes from GET /api/config after sign-in; a
  // server without that route (or any failure) leaves the built-in retail profile in place.
  const STAGE_KEYS = ['new', 'interested', 'quoted', 'awaiting_payment', 'paid', 'booked', 'won', 'lost', 'spam'];
  const MEDIA_KEYS = ['slip', 'product', 'before_after', 'document', 'other'];
  const PAY_KEYS = ['transfer', 'cod', 'installment'];
  // Where customers write in. `send` is the line under the reply box.
  const CHANNELS = {
    line: { label: 'LINE', send: 'ข้อความที่ตอบในกรอบนี้จะส่งถึงลูกค้าผ่าน LINE จริง', rule: 'ส่งในชื่อ OA · นับโควตาข้อความ', max: 5000 },
    messenger: { label: 'Facebook', send: 'ข้อความที่ตอบในกรอบนี้จะส่งถึงลูกค้าผ่าน Facebook จริง', rule: 'ส่งในชื่อเพจ · ตอบได้ภายใน 24 ชม. หลังลูกค้าทัก', max: 2000 },
  };
  // Channel logos (Simple Icons paths), shown on the box a reply is sent from.
  const CHANNEL_LOGOS = {
    line: 'M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314',
    messenger: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z',
  };
  function channelLogo(id) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'sc-logo');
    svg.setAttribute('data-logo', id);
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', CHANNEL_LOGOS[id]);
    svg.append(p);
    return svg;
  }
  const channelOf = (lead) => (lead && CHANNELS[lead.channel] ? lead.channel : 'line');
  /** The channel mark on a chat. Shown only where the deployment has more than one channel. */
  function channelTag(lead) {
    if (CONFIG.channels.length < 2) return null;
    const id = channelOf(lead);
    return h('span', { class: 'sc-ch sc-ch-' + id, 'data-sc': 'channel-tag', 'data-channel': id }, CHANNELS[id].label);
  }
  const RETAIL_CONFIG = {
    profile: 'retail',
    channels: ['line'],
    stages: [
      { key: 'new', label: 'ใหม่' },
      { key: 'interested', label: 'สนใจ' },
      { key: 'quoted', label: 'เสนอราคาแล้ว' },
      { key: 'awaiting_payment', label: 'รอโอน' },
      { key: 'paid', label: 'ชำระแล้ว' },
      { key: 'booked', label: 'จองคิวแล้ว' },
      { key: 'won', label: 'ปิดการขาย' },
      { key: 'lost', label: 'ยกเลิก' },
      { key: 'spam', label: 'สแปม' },
    ],
    detail_fields: [],
    media_categories: [
      { key: 'slip', label: 'สลิป' },
      { key: 'product', label: 'สินค้า' },
      { key: 'before_after', label: 'ก่อน-หลัง' },
      { key: 'document', label: 'เอกสาร' },
      { key: 'other', label: 'อื่นๆ' },
    ],
    payment_methods: [
      { key: 'transfer', label: 'โอนเงิน' },
      { key: 'cod', label: 'เก็บเงินปลายทาง' },
      { key: 'installment', label: 'ผ่อนชำระ' },
    ],
    labels: {
      product: 'สินค้า',
      products: 'สินค้า',
      order: 'ออเดอร์',
      order_empty: 'ยังไม่มีออเดอร์',
      product_search: 'ค้นหาสินค้าเพื่อเพิ่ม…',
      summary_button: 'ร่างข้อความสรุป',
    },
  };
  let CONFIG = RETAIL_CONFIG;

  /** Takes what the server sent and keeps only well-formed parts; anything else falls back to retail. */
  function setConfig(raw) {
    const base = RETAIL_CONFIG;
    if (!raw || typeof raw !== 'object') { CONFIG = base; return CONFIG; }
    const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
    const keyed = (list, allowed, fallback) => {
      if (!Array.isArray(list)) return fallback;
      const seen = new Set();
      const out = [];
      for (const it of list) {
        const key = it && str(it.key);
        if (!key || !allowed.includes(key) || seen.has(key)) continue;
        seen.add(key);
        out.push({ key, label: str(it.label) || key });
      }
      return out.length ? out : fallback;
    };
    // Every stage and category must stay reachable, so ones the server left out keep their retail label.
    const complete = (list, fallback) => list.concat(fallback.filter((f) => !list.some((x) => x.key === f.key)));
    const fields = [];
    if (Array.isArray(raw.detail_fields)) {
      for (const f of raw.detail_fields) {
        const key = f && str(f.key);
        if (!key || !/^[a-z0-9_]{1,40}$/i.test(key) || fields.some((x) => x.key === key)) continue;
        const options = f.type === 'select' && Array.isArray(f.options)
          ? f.options.filter((o) => o && str(o.value)).map((o) => ({ value: str(o.value), label: str(o.label) || str(o.value) }))
          : null;
        fields.push({ key, label: str(f.label) || key, type: options && options.length ? 'select' : 'text', options: options || [], placeholder: str(f.placeholder) });
      }
    }
    const labels = {};
    for (const k of Object.keys(base.labels)) labels[k] = (raw.labels && str(raw.labels[k])) || base.labels[k];
    CONFIG = {
      profile: str(raw.profile) || base.profile,
      takeover: raw.takeover === true,
      channels: (Array.isArray(raw.channels) ? raw.channels.filter((c, i, a) => CHANNELS[c] && a.indexOf(c) === i) : []).concat(['line']).filter((c, i, a) => a.indexOf(c) === i),
      stages: complete(keyed(raw.stages, STAGE_KEYS, base.stages), base.stages),
      detail_fields: fields,
      media_categories: complete(keyed(raw.media_categories, MEDIA_KEYS, base.media_categories), base.media_categories),
      payment_methods: keyed(raw.payment_methods, PAY_KEYS, base.payment_methods),
      labels,
    };
    return CONFIG;
  }
  function stageLabel(key) { const s = CONFIG.stages.find((x) => x.key === key); return s ? s.label : key; }
  function mediaLabel(key) { const c = CONFIG.media_categories.find((x) => x.key === key); return c ? c.label : key; }
  /** An order moves through the same money steps as the lead, so it borrows those two stage labels. */
  function orderStatusLabel(status) {
    if (status === 'draft') return 'ร่าง';
    if (status === 'cancelled') return 'ยกเลิก';
    if (status === 'awaiting_payment' || status === 'paid') return stageLabel(status);
    return status;
  }
  function detailField(key) { return CONFIG.detail_fields.find((f) => f.key === key) || null; }
  /** The label of a select value, or the raw text for free-text fields. */
  function detailText(lead, key) {
    const v = lead && lead.details && lead.details[key];
    if (v == null || v === '') return '';
    const f = detailField(key);
    if (f && f.type === 'select') { const o = f.options.find((x) => x.value === v); return o ? o.label : String(v); }
    return String(v);
  }
  const L = () => CONFIG.labels;

  // ------------------------------------------------------------------ constants
  const NOTE_KIND = { ai: 'AI', staff: 'ทีม', system: 'ระบบ' };
  /** Why the AI handed a chat to a person (lead.takeover_reason, topic.reason). */
  const HANDOFF_REASON = { not_in_rules: 'ไม่อยู่ในเงื่อนไข', needs_human: 'ต้องให้คนตัดสินใจ', unclear: 'อ่านแล้วไม่แน่ใจ' };
  const TOPIC_STATUS = { ai_drafted: 'AI ร่างคำตอบได้', waiting: 'รอ Takeover', answered: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่ใช้' };
  const CARD_FIELDS = [
    { key: 'full_name', label: 'ชื่อ-นามสกุล', placeholder: 'ยังไม่มีชื่อ' },
    { key: 'phone', label: 'เบอร์โทร', placeholder: '08x-xxx-xxxx', type: 'tel' },
    { key: 'postcode', label: 'รหัสไปรษณีย์', placeholder: '10xxx', inputmode: 'numeric' },
    { key: 'address', label: 'ที่อยู่จัดส่ง', placeholder: 'บ้านเลขที่ ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด', multiline: true },
  ];
  const LEAD_POLL_MS = 20000;
  const INBOX_POLL_MS = 30000;
  const DUE_POLL_MS = 60000;

  // ------------------------------------------------------------------ dom helpers
  function append(el, kids) {
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false || kid === true) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  /** Replaces an element's children. Unlike replaceChildren it flattens arrays and skips null/false. */
  function fill(el, ...kids) {
    el.replaceChildren();
    return append(el, kids);
  }

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    let value;
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'value') value = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'checked' || k === 'disabled' || k === 'readOnly' || k === 'open' || k === 'hidden') el[k] = true;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    append(el, kids);
    if (value !== undefined) el.value = value;
    return el;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    back: 'M15 18l-6-6 6-6',
    chev: 'M9 6l6 6-6 6',
    refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
    lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
    close: 'M6 6l12 12M18 6L6 18',
    copy: 'M9 9h10v11H9zM5 15V4h10',
    insert: 'M4 12h11M11 8l4 4-4 4M19 5v14',
    plus: 'M12 5v14M5 12h14',
    trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
    pin: 'M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6zM12 14v7',
    gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
    phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
    external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
    spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
    clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    down: 'M6 9l6 6 6-6',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20.5a7.5 7.5 0 0 1 15 0',
  };
  function icon(name, cls) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', ICONS[name] || '');
    svg.append(p);
    return svg;
  }
  function iconBtn(name, title, onclick, extraClass) {
    return h('button', { type: 'button', class: 'sc-iconbtn' + (extraClass ? ' ' + extraClass : ''), title, 'aria-label': title, onclick }, icon(name));
  }

  // ------------------------------------------------------------------ formatters
  const nf = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const dateFmt = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short' });
  const timeFmt = new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });

  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function num(v) {
    const n = parseFloat(String(v == null ? '' : v).replace(/,/g, ''));
    return Number.isFinite(n) ? round2(n) : 0;
  }
  function money(n) { return '฿' + nf.format(round2(n)); }
  function calcTotals(o) {
    const subtotal = round2((o.items || []).reduce((s, it) => s + num(it.qty) * num(it.unit_price), 0));
    const discount = num(o.discount);
    const shipping = num(o.shipping_fee);
    return { subtotal, discount, shipping_fee: shipping, total: round2(subtotal - discount + shipping) };
  }
  function toDate(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  function relTime(iso) {
    const d = toDate(iso);
    if (!d) return '';
    const m = Math.round((Date.now() - d.getTime()) / 60000);
    if (m < 1) return 'เมื่อสักครู่';
    if (m < 60) return m + ' นาที';
    const hr = Math.round(m / 60);
    if (hr < 24) return hr + ' ชม.';
    const day = Math.round(hr / 24);
    if (day < 7) return day + ' วัน';
    return dateFmt.format(d);
  }
  function fmtDateTime(iso) {
    const d = toDate(iso);
    if (!d) return '';
    const today = new Date();
    const same = d.toDateString() === today.toDateString();
    return (same ? 'วันนี้' : dateFmt.format(d)) + ' ' + timeFmt.format(d);
  }
  function isPast(iso) { const d = toDate(iso); return !!d && d.getTime() <= Date.now(); }
  function initialOf(name) {
    const chars = Array.from(String(name || '').trim());
    return chars.length ? chars[0].toUpperCase() : '?';
  }
  function safeUrl(url) {
    const s = String(url || '');
    return /^(https?:|data:image\/|blob:)/i.test(s) ? s : '';
  }
  function debounce(fn, ms) {
    let t;
    const wrapped = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
    wrapped.cancel = () => clearTimeout(t);
    return wrapped;
  }

  /**
   * A stable 0..7 from a text. It goes on avatars without a picture and on tags as data-hue, so a
   * theme can give each its own colour: the same text gets the same hue everywhere.
   */
  function hueOf(text) {
    let n = 0;
    for (const ch of String(text == null ? '' : text)) n = (n * 31 + ch.codePointAt(0)) >>> 0;
    return String(n % 8);
  }

  /** Grows a text area to fit what is in it. Only measurable while the area is laid out. */
  function autoGrow(ta) {
    if (!ta || !ta.offsetParent) return;
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
  }

  /** The save mark at the end of a property row: saving, saved (fades by itself) or failed. */
  const SAVE_MARKS = { saving: ['…', 'กำลังบันทึก…', ''], ok: ['✓', 'บันทึกแล้ว', ' sc-ok'], err: ['!', 'บันทึกไม่สำเร็จ', ' sc-err'] };
  function markState(el, kind) {
    const m = SAVE_MARKS[kind];
    el.className = 'sc-state' + (m ? m[2] : '');
    el.textContent = m ? m[0] : '';
    if (m) { el.title = m[1]; el.setAttribute('aria-label', m[1]); } else { el.removeAttribute('title'); el.removeAttribute('aria-label'); }
    if (kind === 'ok') setTimeout(() => { if (el.classList.contains('sc-ok')) markState(el); }, 1800);
  }

  function avatar(lead, small) {
    const name = lead.display_name || lead.full_name || '';
    const cls = 'sc-avatar' + (small ? ' sc-sm' : '');
    const fallback = () => h('div', { class: cls, 'aria-hidden': 'true', 'data-hue': hueOf(lead.line_user_id || name) }, initialOf(name));
    const src = safeUrl(lead.picture_url);
    if (!src) return fallback();
    const img = h('img', { class: cls, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.replaceWith(fallback()));
    img.src = src;
    return img;
  }
  /** A stage named in passing (list rows): its dot and its label. */
  function stageTag(stage) {
    return h('span', { class: 'sc-stage-tag', 'data-stage-key': stage }, h('span', { class: 'sc-dot sc-st-' + stage }), stageLabel(stage));
  }
  function leadName(l) { return l.display_name || l.full_name || 'ลูกค้า LINE'; }

  // ------------------------------------------------------------------ storage + clipboard
  // JSON values under plain keys; shared by staff.html and by the extension when run outside Chrome (dev).
  const localStore = {
    async get(keys) {
      const out = {};
      for (const k of keys) {
        try {
          const raw = global.localStorage.getItem(k);
          if (raw != null) out[k] = JSON.parse(raw);
        } catch (_) { /* unreadable value: treat as unset */ }
      }
      return out;
    },
    async set(obj) {
      for (const k of Object.keys(obj)) {
        try {
          if (obj[k] == null) global.localStorage.removeItem(k);
          else global.localStorage.setItem(k, JSON.stringify(obj[k]));
        } catch (_) { /* storage blocked: config lasts for this page only */ }
      }
    },
  };

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through to execCommand */ }
    try {
      const ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0;opacity:0', readOnly: true, value: text });
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  // ------------------------------------------------------------------ api client
  class ApiError extends Error {
    constructor(status, code, message) {
      super(message || code);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }
  const STATUS_TEXT = {
    0: 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ตหรือ API URL',
    400: 'ข้อมูลไม่ถูกต้อง',
    401: 'ยังไม่ได้เข้าสู่ระบบ หรือ token ไม่ถูกต้อง',
    403: 'ไม่มีสิทธิ์ทำรายการนี้',
    404: 'ไม่พบข้อมูล',
    500: 'ระบบขัดข้อง ลองใหม่อีกครั้ง',
    503: 'เซิร์ฟเวอร์ยังตั้งค่าไม่ครบ แจ้งผู้ดูแลระบบ',
  };

  function createApi(initial) {
    const state = { baseUrl: '', token: '', idToken: '' };
    const api = {
      onUnauthorized: null,
      setConfig(c) {
        if (!c) return;
        if ('baseUrl' in c) state.baseUrl = String(c.baseUrl || '').trim().replace(/\/+$/, '');
        if ('token' in c) state.token = String(c.token || '').trim();
        if ('idToken' in c) state.idToken = String(c.idToken || '');
      },
      getConfig() { return { baseUrl: state.baseUrl, token: state.token, idToken: state.idToken }; },
      isConfigured() { return !!state.baseUrl && !!(state.token || state.idToken); },
      async request(method, path, body, opts) {
        opts = opts || {};
        const headers = {};
        if (state.token) headers.Authorization = 'Bearer ' + state.token;
        // The bearer token wins; the LIFF id token is sent alone, or with it when a route needs both.
        if (state.idToken && (!state.token || opts.withIdToken)) headers['X-Line-Id-Token'] = state.idToken;
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        let res;
        try {
          res = await fetch(state.baseUrl + path, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            cache: 'no-store',
          });
        } catch (_) {
          throw new ApiError(0, 'network', STATUS_TEXT[0]);
        }
        let data = null;
        try { data = await res.json(); } catch (_) { data = null; }
        if (!res.ok || !data || data.ok === false) {
          const base = STATUS_TEXT[res.status] || (res.status >= 500 ? STATUS_TEXT[500] : 'ทำรายการไม่สำเร็จ (' + res.status + ')');
          const detail = data && typeof data.message === 'string' && data.message ? ' — ' + data.message : '';
          const err = new ApiError(res.status, (data && data.error) || 'http_' + res.status, base + detail);
          // The server's own words, for screens that explain the problem themselves (sign-in).
          err.detail = data && typeof data.message === 'string' ? data.message : '';
          if (res.status === 401 && !opts.silentAuth && typeof api.onUnauthorized === 'function') api.onUnauthorized(err);
          throw err;
        }
        return data;
      },
      get(path, opts) { return api.request('GET', path, undefined, opts); },
      post(path, body, opts) { return api.request('POST', path, body === undefined ? {} : body, opts); },
      put(path, body, opts) { return api.request('PUT', path, body, opts); },
      patch(path, body, opts) { return api.request('PATCH', path, body, opts); },
      del(path, opts) { return api.request('DELETE', path, undefined, opts); },
    };
    api.setConfig(initial);
    return api;
  }

  // ------------------------------------------------------------------ shared state blocks
  function skeleton() {
    return h('div', { class: 'sc-view', 'data-sc': 'loading', 'aria-busy': 'true' },
      h('div', { class: 'sc-card sc-sec-body' },
        h('div', { class: 'sc-skel sc-skel-line', style: 'width:55%' }),
        h('div', { class: 'sc-skel sc-skel-line', style: 'width:80%' }),
        h('div', { class: 'sc-skel sc-skel-line', style: 'width:40%' })),
      h('div', { class: 'sc-skel sc-skel-block' }),
      h('div', { class: 'sc-skel sc-skel-block' }));
  }
  function emptyState(title, text, ...actions) {
    return h('div', { class: 'sc-empty' }, h('b', null, title), text ? h('p', null, text) : null, actions);
  }
  function errorState(err, retry) {
    return h('div', { class: 'sc-empty', 'data-sc': 'error' },
      h('b', null, 'โหลดข้อมูลไม่สำเร็จ'),
      h('p', null, (err && err.message) || STATUS_TEXT[500]),
      retry ? h('button', { type: 'button', class: 'sc-btn', onclick: retry }, icon('refresh'), 'ลองใหม่') : null);
  }
  function section(title, opts, ...body) {
    opts = opts || {};
    return h('section', { class: 'sc-card' + (opts.class ? ' ' + opts.class : ''), 'data-sc': opts.sc },
      h('div', { class: 'sc-sec-head' }, h('h2', { class: 'sc-sec-title' }, title), opts.head || null),
      h('div', { class: 'sc-sec-body' }, body));
  }

  // ================================================================== lead view
  const LEAD_TABS = ['overview', 'order', 'notes', 'album'];
  /** The tab each lead was last left on, kept for as long as the page lives. */
  const leadTabMemory = new Map();

  class LeadView {
    constructor(app, bundle, opts) {
      this.app = app;
      this.opts = opts || {};
      this.b = bundle;
      this.albumFilter = 'all';
      this.timer = null;
      this.busy = false;
      this.summaryText = null;
      this.stageOpen = false;
      this.stageDismiss = null;
      this.cardInputs = {};
      this.cardStates = {};
      this.detailInputs = {};
      this.detailStates = {};
      this.tab = leadTabMemory.get(bundle.lead.id) || 'overview';
      this.initDraft();

      // header zone: who the customer is, where the deal stands
      this.identEl = h('div', { class: 'sc-ident' + (this.opts.back ? ' sc-has-back' : ''), 'data-sc': 'lead-head' });
      this.stageEl = h('div', { class: 'sc-stage', role: 'group', 'aria-label': 'สถานะลูกค้า', 'data-sc': 'stages', onkeydown: (e) => this.stageKey(e) });
      this.tagRow = h('div', { class: 'sc-tagrow', 'data-sc': 'tags' });
      this.tabsEl = h('div', { class: 'sc-ltabs', role: 'tablist', 'aria-label': 'ข้อมูลของลูกค้า', 'data-sc': 'tabs', onkeydown: (e) => this.tabKey(e) });

      // cards
      this.secAgent = h('section', { class: 'sc-card sc-agent', 'data-sc': 'agent' });
      this.secDetails = h('section', { class: 'sc-card', 'data-sc': 'details', hidden: true });
      this.secCard = h('section', { class: 'sc-card', 'data-sc': 'card' });
      this.secFollow = h('section', { class: 'sc-card', 'data-sc': 'followup' });
      this.secMsgs = h('details', { class: 'sc-card sc-details', 'data-sc': 'messages', open: true });
      this.buildReply();
      this.secMsgs.addEventListener('toggle', () => { if (this.secMsgs.open && this.msgList) this.msgList.scrollTop = this.msgList.scrollHeight; });
      this.secOrder = h('section', { class: 'sc-card', 'data-sc': 'order' });
      this.secNotes = h('section', { class: 'sc-card', 'data-sc': 'notes' });
      this.secAlbum = h('section', { class: 'sc-card', 'data-sc': 'album' });

      // One panel per tab. All four stay in the DOM so a background refresh can update them;
      // the ones not shown are taken out of the layout with [hidden].
      const panel = (id, ...cards) => h('div', {
        class: 'sc-view sc-panel', role: 'tabpanel', id: 'sc-panel-' + id, 'aria-labelledby': 'sc-ltab-' + id, 'data-panel': id, hidden: id !== this.tab,
      }, cards);
      this.panels = {
        overview: panel('overview', this.secAgent, this.secMsgs, this.secDetails, this.secCard, this.secFollow),
        order: panel('order', this.secOrder),
        notes: panel('notes', this.secNotes),
        album: panel('album', this.secAlbum),
      };
      this.el = h('div', { class: 'sc-lead', 'data-sc': 'lead', 'data-lead-id': bundle.lead.id },
        this.identEl,
        h('div', { class: 'sc-lead-meta' }, this.stageEl, this.tagRow),
        this.tabsEl,
        LEAD_TABS.map((t) => this.panels[t]));

      this.buildCard();
      this.buildDetails();
      this.buildNotesShell();
      this.renderAll();
    }

    get lead() { return this.b.lead; }
    get api() { return this.app.api; }

    // ---- lifecycle
    start() {
      this.stop();
      this.fitText();
      this.timer = setInterval(() => {
        if (document.visibilityState !== 'visible' || this.busy || this.app.overlayOpen()) return;
        this.reload(true);
      }, LEAD_POLL_MS);
    }
    stop() { clearInterval(this.timer); this.timer = null; this.closeStageMenu(); }

    async reload(quiet) {
      try {
        const b = await this.api.get('/api/leads/' + this.lead.id);
        if (b.lead) this.applyBundle(b);
      } catch (err) {
        if (!quiet) this.app.toast(err.message, 'err');
      }
    }

    applyBundle(b) {
      // A background refresh must not throw away a summary the user is reading: keep it
      // for as long as the order it was built from is unchanged on the server.
      const before = this.b && this.b.order;
      const sameOrder = !!before && !!b.order && b.order.id === before.id && b.order.updated_at === before.updated_at;
      const summary = sameOrder ? this.summaryText : null;
      this.b = b;
      if (!this.orderDirty) {
        this.initDraft();
        this.summaryText = summary;
      }
      this.renderAll();
    }

    renderAll() {
      this.renderHead();
      this.renderAgent();
      this.renderMessages();
      this.syncCard();
      this.syncDetails();
      if (!this.orderDirty) this.renderOrder();
      this.renderNotes();
      this.renderAlbum();
      this.renderFollow();
    }

    async patchLead(body, okMsg) {
      const r = await this.api.patch('/api/leads/' + this.lead.id, body);
      this.b.lead = r.lead;
      if (okMsg) this.app.toast(okMsg, 'ok');
      return r.lead;
    }

    // ---- header: identity bar, stage, tags, tabs
    renderHead() {
      this.renderIdent();
      this.renderStage();
      this.renderTags();
      this.renderTabs();
    }

    /** Sticky bar: back (when opened from a list), avatar, name, contact line, assignee. */
    renderIdent() {
      const l = this.lead;
      const me = this.app.me;
      const staff = this.app.staffList;
      const hasStaff = !!(staff && staff.length);
      const tel = String(l.phone || '').replace(/[^0-9+]/g, '');
      const fullName = l.full_name && l.display_name && l.full_name !== l.display_name ? l.full_name : '';
      const last = l.last_message_at ? 'ล่าสุด ' + relTime(l.last_message_at) : '';
      const assignee = hasStaff && l.assignee_id != null ? staff.find((s) => s.id === l.assignee_id) : null;
      const assigneeName = (assignee && assignee.name) || l.assignee_name || '';
      // Rebuilt only when something it shows has changed, so a background refresh does not close an open picker.
      const sig = JSON.stringify([l.display_name, l.full_name, l.picture_url, l.line_user_id, l.phone, last, l.assignee_id, assigneeName,
        hasStaff ? staff.map((s) => [s.id, s.name]) : null, me ? me.id : null]);
      if (sig === this.identSig) return;
      this.identSig = sig;

      const sub = h('div', { class: 'sc-sub' });
      [
        fullName || null,
        tel ? h('a', { href: 'tel:' + tel, title: 'โทรหาลูกค้า', 'data-sc': 'call' }, String(l.phone)) : null,
        last || null,
      ].filter(Boolean).forEach((bit, i) => append(sub, [i ? ' · ' : null, bit]));

      const chip = assigneeName
        ? h('div', { class: 'sc-assign-chip', 'aria-hidden': 'true', 'data-hue': hueOf(assigneeName) }, initialOf(assigneeName))
        : h('div', { class: 'sc-assign-chip sc-none', 'aria-hidden': 'true' }, icon('user'));
      const assignTitle = assigneeName ? 'ผู้ดูแล: ' + assigneeName : 'ยังไม่มีผู้ดูแล';
      let assign;
      if (hasStaff) {
        const select = h('select', {
          'aria-label': 'ผู้ดูแลลูกค้า', title: assignTitle, 'data-sc': 'assignee',
          onchange: (e) => this.setAssignee(e.target.value ? Number(e.target.value) : null),
        }, h('option', { value: '' }, 'ไม่มีผู้ดูแล'), staff.map((s) => h('option', { value: s.id }, s.name)));
        select.value = l.assignee_id == null ? '' : String(l.assignee_id);
        assign = h('div', { class: 'sc-assign' }, chip, select);
      } else {
        // No staff list from the server: show who has the lead and offer to take it.
        assign = [
          me && l.assignee_id !== me.id ? h('button', { type: 'button', class: 'sc-btn sc-small', 'data-sc': 'claim', onclick: () => this.setAssignee(me.id) }, 'รับเคสนี้') : null,
          h('div', { class: 'sc-assign', title: assignTitle, role: 'img', 'aria-label': assignTitle }, chip),
        ];
      }

      let back = null;
      if (this.opts.back) {
        back = iconBtn('back', 'กลับ', () => this.opts.back());
        back.dataset.sc = 'back';
      }
      fill(this.identEl,
        back,
        avatar(l),
        h('div', { class: 'sc-ident-text' },
          h('div', { class: 'sc-name', 'data-sc': 'lead-name' }, leadName(l), channelTag(l)),
          sub),
        assign);
    }

    /** The steps a deal walks through. "Lost" and "spam" are ways out, not steps. */
    pipeStages() { return CONFIG.stages.filter((s) => s.key !== 'lost' && s.key !== 'spam'); }

    /** Stage pill with its progress bar, and the stage menu while it is open. */
    renderStage() {
      const l = this.lead;
      const locked = (l.locked_fields || []).includes('stage');
      const sig = JSON.stringify([l.stage, locked, this.stageOpen, CONFIG.stages]);
      if (sig === this.stageSig) return;
      this.stageSig = sig;
      const hadFocus = this.stageEl.contains(document.activeElement);

      const steps = this.pipeStages();
      const at = steps.findIndex((s) => s.key === l.stage);
      const pill = h('button', {
        type: 'button', class: 'sc-stage-pill', 'data-sc': 'stage-toggle', 'data-stage-key': l.stage,
        'aria-haspopup': 'menu', 'aria-expanded': this.stageOpen ? 'true' : 'false',
        title: locked ? 'ทีมตั้งสถานะเอง — Agent จะไม่เปลี่ยนให้ (กดเพื่อเปลี่ยนหรือปลดล็อก)' : 'เปลี่ยนสถานะลูกค้า',
        onclick: () => this.toggleStageMenu(),
      },
      h('span', { class: 'sc-dot sc-st-' + l.stage }),
      h('span', { 'data-sc': 'stage-label' }, stageLabel(l.stage)),
      locked ? icon('lock', 'sc-lock-ico') : null,
      icon('down'));
      const pipe = h('div', {
        class: 'sc-pipe' + (at < 0 ? ' sc-off' : ''), role: 'img',
        'aria-label': at < 0 ? 'ออกจากขั้นตอนการขายแล้ว' : 'ขั้นที่ ' + (at + 1) + ' จาก ' + steps.length,
      }, steps.map((s, i) => h('i', { class: at < 0 ? null : i < at ? 'sc-done' : i === at ? 'sc-cur' : null, title: s.label })));
      const step = at < 0 ? null : h('span', { class: 'sc-pipe-step', 'aria-hidden': 'true' }, (at + 1) + '/' + steps.length);

      fill(this.stageEl, pill, pipe, step, this.stageOpen ? this.stageMenu(locked) : null);
      this.stagePill = pill;
      if (hadFocus) pill.focus();
    }

    /** Built when the menu opens and dropped when it closes: the items exist only while it shows. */
    stageMenu(locked) {
      const cur = this.lead.stage;
      return h('div', { class: 'sc-menu sc-stage-menu', role: 'menu', 'aria-label': 'เลือกสถานะลูกค้า', 'data-sc': 'stage-menu' },
        CONFIG.stages.map((s) => h('button', {
          type: 'button', role: 'menuitemradio', class: 'sc-menu-item' + (s.key === cur ? ' sc-on' : ''),
          'aria-checked': s.key === cur ? 'true' : 'false', 'data-stage': s.key,
          onclick: () => this.setStage(s.key),
        },
        h('span', { class: 'sc-dot sc-st-' + s.key }),
        h('span', { class: 'sc-menu-label' }, s.label),
        s.key === cur ? icon('check') : null)),
        locked ? [
          h('div', { class: 'sc-menu-sep' }),
          h('div', { class: 'sc-menu-foot' },
            h('span', null, icon('lock'), 'ทีมตั้งสถานะเอง Agent จะไม่เปลี่ยนให้'),
            h('button', { type: 'button', class: 'sc-link', 'data-sc': 'stage-lock', onclick: () => { this.closeStageMenu(true); this.unlock('stage'); } }, 'ให้ Agent ดูแลสถานะต่อ')),
        ] : null);
    }

    toggleStageMenu() {
      if (this.stageOpen) this.closeStageMenu(true);
      else this.openStageMenu();
    }

    openStageMenu() {
      if (this.stageOpen) return;
      this.stageOpen = true;
      this.renderStage();
      const d = {
        click: (e) => { if (!this.stageEl.contains(e.target)) this.closeStageMenu(); },
        key: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closeStageMenu(true); } },
        blur: () => this.closeStageMenu(),
      };
      this.stageDismiss = d;
      document.addEventListener('click', d.click, true);
      document.addEventListener('keydown', d.key, true);
      global.addEventListener('blur', d.blur); // a click on the page around the panel
    }

    closeStageMenu(refocus) {
      if (!this.stageOpen) return;
      this.stageOpen = false;
      const d = this.stageDismiss;
      this.stageDismiss = null;
      if (d) {
        document.removeEventListener('click', d.click, true);
        document.removeEventListener('keydown', d.key, true);
        global.removeEventListener('blur', d.blur);
      }
      this.renderStage();
      if (refocus && this.stagePill && this.stagePill.isConnected) this.stagePill.focus();
    }

    /** Arrow keys walk the open menu; Arrow Down on the pill opens it. */
    stageKey(e) {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      if (!this.stageOpen) {
        if (e.key !== 'ArrowDown' || e.target !== this.stagePill) return;
        this.openStageMenu();
      }
      e.preventDefault();
      const items = Array.from(this.stageEl.querySelectorAll('.sc-menu-item'));
      if (!items.length) return;
      let i = items.indexOf(document.activeElement);
      if (i < 0) i = Math.max(0, items.findIndex((el) => el.classList.contains('sc-on'))) - (e.key === 'ArrowDown' ? 1 : 0);
      if (e.key === 'Home') i = 0;
      else if (e.key === 'End') i = items.length - 1;
      else i = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[i].focus();
    }

    async setStage(stage) {
      const l = this.lead;
      this.closeStageMenu(true);
      if (l.stage === stage) return;
      const prev = l.stage;
      l.stage = stage;
      this.renderStage();
      try {
        await this.patchLead({ stage });
        this.renderHead();
        this.syncCard();
        this.app.notifyChanged();
      } catch (err) {
        this.lead.stage = prev;
        this.renderStage();
        this.app.toast('เปลี่ยนสถานะไม่สำเร็จ: ' + err.message, 'err');
      }
    }

    async setAssignee(id) {
      try {
        await this.patchLead({ assignee_id: id }, id == null ? 'ยกเลิกผู้ดูแลแล้ว' : 'ตั้งผู้ดูแลแล้ว');
      } catch (err) { this.app.toast(err.message, 'err'); }
      this.identSig = null; // a failed change has to put the picker back on the saved value
      this.renderIdent();
    }

    /** Hands a field back to the agent: it may fill or change it again. */
    async unlock(key) {
      try {
        await this.patchLead({ unlock: [key] }, 'ปลดล็อกแล้ว — Agent กรอกช่องนี้ได้อีกครั้ง');
      } catch (err) { this.app.toast(err.message, 'err'); }
      this.renderHead();
      this.syncCard();
      this.syncDetails();
    }

    // ---- tags
    renderTags() {
      // Never rebuild the row under the person typing a tag.
      if (this.tagInput && document.activeElement === this.tagInput) return;
      const l = this.lead;
      const tagInput = h('input', {
        class: 'sc-chip-input', type: 'text', placeholder: '+ แท็ก', maxlength: '30', 'aria-label': 'เพิ่มแท็ก', 'data-sc': 'tag-input',
        onkeydown: (e) => {
          if (e.key === 'Enter') { e.preventDefault(); this.addTag(tagInput); }
          if (e.key === 'Escape') { tagInput.value = ''; tagInput.blur(); }
        },
        onblur: () => { if (tagInput.value.trim()) this.addTag(tagInput); else this.renderTags(); },
      });
      this.tagInput = tagInput;
      fill(this.tagRow,
        (l.interests || []).map((t) => h('span', { class: 'sc-tag sc-interest', 'data-hue': hueOf(t), title: 'ความสนใจที่ Agent จับได้' }, String(t))),
        (l.tags || []).map((t) => h('span', { class: 'sc-tag', 'data-hue': hueOf(t) }, String(t),
          h('button', { type: 'button', class: 'sc-x', 'aria-label': 'ลบแท็ก ' + t, onclick: () => this.removeTag(t) }, '×'))),
        tagInput);
    }

    async addTag(input) {
      const t = input.value.trim();
      input.value = '';
      const tags = this.lead.tags || [];
      if (!t || tags.includes(t)) { this.renderTags(); return; }
      input.blur();
      try {
        await this.patchLead({ tags: tags.concat(t) });
      } catch (err) { this.app.toast(err.message, 'err'); }
      this.renderTags();
    }

    async removeTag(t) {
      try {
        await this.patchLead({ tags: (this.lead.tags || []).filter((x) => x !== t) });
      } catch (err) { this.app.toast(err.message, 'err'); }
      this.renderTags();
    }

    // ---- tabs
    /** The order tab asks for attention while an order is open or a slip waits to be confirmed. */
    orderNeedsAttention() {
      const o = this.b.order;
      if (o && (o.status === 'draft' || o.status === 'awaiting_payment')) return true;
      const settled = !!o && (o.status === 'paid' || o.status === 'cancelled');
      return !settled && (this.b.media || []).some((m) => m.category === 'slip' && m.slip && m.slip.matches_order != null);
    }

    renderTabs() {
      const counts = { notes: (this.b.notes || []).length, album: (this.b.media || []).length };
      const labels = { overview: 'ภาพรวม', order: L().order, notes: 'โน้ต', album: 'อัลบั้ม' };
      const dot = this.orderNeedsAttention();
      const sig = JSON.stringify([this.tab, counts, labels.order, dot]);
      if (sig === this.tabsSig) return;
      this.tabsSig = sig;
      const hadFocus = this.tabsEl.contains(document.activeElement);
      fill(this.tabsEl, LEAD_TABS.map((t) => h('button', {
        type: 'button', role: 'tab', id: 'sc-ltab-' + t, class: 'sc-ltab' + (t === this.tab ? ' sc-on' : ''), 'data-tab-view': t,
        'aria-selected': t === this.tab ? 'true' : 'false', 'aria-controls': 'sc-panel-' + t, tabindex: t === this.tab ? '0' : '-1',
        onclick: () => this.showTab(t),
      },
      labels[t],
      t in counts ? h('span', { class: 'sc-count' }, counts[t]) : null,
      t === 'order' && dot ? h('span', { class: 'sc-tabdot', title: 'มี' + L().order + 'ที่ยังไม่ปิด', 'data-sc': 'order-dot' }) : null)));
      if (hadFocus) { const on = this.tabsEl.querySelector('.sc-on'); if (on) on.focus(); }
    }

    showTab(tab) {
      if (!LEAD_TABS.includes(tab)) return;
      this.tab = tab;
      leadTabMemory.set(this.lead.id, tab);
      for (const t of LEAD_TABS) this.panels[t].hidden = t !== tab;
      this.renderTabs();
      this.fitText();
      // A newly shown panel starts at its top, just under the sticky tabs.
      const main = this.app.main;
      const over = this.tabsEl.getBoundingClientRect().bottom - this.panels[tab].getBoundingClientRect().top;
      if (main && over > 0) main.scrollTop -= over;
    }

    tabKey(e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const i = LEAD_TABS.indexOf(this.tab) + (e.key === 'ArrowRight' ? 1 : -1);
      this.showTab(LEAD_TABS[(i + LEAD_TABS.length) % LEAD_TABS.length]);
      const on = this.tabsEl.querySelector('.sc-on');
      if (on) on.focus();
    }

    /** Text areas that grow with their content can only be measured while they are laid out. */
    fitText() {
      for (const ta of this.el.querySelectorAll('textarea.sc-pinput, textarea.sc-composer-input')) autoGrow(ta);
    }

    // ---- assistant card
    renderAgent() {
      const l = this.lead;
      const analyzeBtn = iconBtn('refresh', 'วิเคราะห์แชทใหม่', (e) => this.analyze(e.currentTarget));
      analyzeBtn.dataset.sc = 'analyze';
      const head = h('div', { class: 'sc-sec-head' },
        h('span', { class: 'sc-agent-ico', 'aria-hidden': 'true' }, icon('spark')),
        h('h2', { class: 'sc-sec-title' }, 'ผู้ช่วยแนะนำ'),
        analyzeBtn);
      const body = h('div', { class: 'sc-sec-body' });
      if (l.takeover_at) body.append(this.takeoverBanner());
      if (!l.ai_summary && !l.next_action && !l.suggested_reply) {
        body.append(h('div', { class: 'sc-muted sc-small' }, 'ผู้ช่วยยังไม่ได้วิเคราะห์แชทนี้ กดปุ่มวิเคราะห์ใหม่ที่มุมขวาเพื่อให้อ่านแชทล่าสุด'));
      } else {
        if (l.ai_summary) body.append(h('div', { class: 'sc-summary', 'data-sc': 'ai-summary' }, l.ai_summary));
        if (l.next_action) {
          body.append(h('div', { class: 'sc-next' },
            h('div', { class: 'sc-next-label' }, 'ควรทำต่อ'),
            h('div', { class: 'sc-next-text', 'data-sc': 'next-action' }, l.next_action)));
        }
        if (l.suggested_reply) {
          body.append(
            h('div', { class: 'sc-bubble-label' }, 'ร่างคำตอบ'),
            h('div', { class: 'sc-bubble', 'data-sc': 'suggested-reply' }, l.suggested_reply),
            this.textActions(() => this.lead.suggested_reply, 'reply'));
        }
      }
      fill(this.secAgent, head, body);
    }

    /**
     * Insert / copy buttons for a piece of text. Putting it into the chat is the main action;
     * where the host cannot do that (the mobile page), copying is.
     */
    textActions(getText, key) {
      const row = h('div', { class: 'sc-row-gap' });
      const canInsert = !!this.app.host.insertText;
      // A draft reply can also go into the reply box below, where it is read, edited and sent.
      // Beside the real chat (the extension) inserting stays the main action; on the staff page this is.
      const toReply = key === 'reply';
      if (toReply) {
        row.append(h('button', { type: 'button', class: 'sc-btn' + (canInsert ? '' : ' sc-primary'), 'data-sc': 'reply-use', onclick: () => this.useDraft(getText()) }, icon('insert'), 'ใช้ร่างนี้'));
      }
      if (canInsert) {
        row.append(h('button', { type: 'button', class: 'sc-btn sc-primary', 'data-sc': key + '-insert', onclick: () => this.app.insertOrCopy(getText()) }, icon('insert'), 'ใส่ในช่องแชท'));
      }
      row.append(h('button', {
        type: 'button', class: 'sc-btn' + (canInsert || toReply ? '' : ' sc-primary'), 'data-sc': key + '-copy',
        onclick: () => this.app.copy(getText()),
      }, icon('copy'), 'คัดลอก'));
      return row;
    }

    async analyze(btn) {
      if (this.busy) return;
      this.busy = true;
      btn.disabled = true;
      btn.classList.add('sc-spin');
      btn.title = 'กำลังวิเคราะห์…';
      try {
        const b = await this.api.post('/api/leads/' + this.lead.id + '/analyze');
        if (b.lead) this.applyBundle(b);
        this.app.toast('วิเคราะห์แชทล่าสุดแล้ว', 'ok');
      } catch (err) {
        this.app.toast('วิเคราะห์ไม่สำเร็จ: ' + err.message, 'err');
      } finally {
        this.busy = false;
        this.renderAgent();
      }
    }

    // ---- takeover: the AI could not answer, a person has to
    takeoverBanner() {
      const l = this.lead;
      const mine = l.takeover_by != null && this.app.me && l.takeover_by === this.app.me.id;
      const box = h('div', { class: 'sc-takeover', 'data-sc': 'takeover', role: 'status' },
        h('div', { class: 'sc-takeover-title' }, l.takeover_by == null ? 'รอแอดมิน Takeover' : mine ? 'คุณรับเรื่องนี้แล้ว' : 'คุณ' + (l.takeover_by_name || 'ทีม') + 'รับเรื่องนี้แล้ว'),
        h('div', null, 'AI ไม่ได้ตอบ' + (HANDOFF_REASON[l.takeover_reason] ? ': ' + HANDOFF_REASON[l.takeover_reason] : '') + ' · ยังไม่มีข้อความใดถูกส่งหาลูกค้า'),
        l.takeover_question ? h('div', { class: 'sc-takeover-q', 'data-sc': 'takeover-question' }, 'ลูกค้าถาม: ' + l.takeover_question) : null);
      if (l.takeover_by == null) {
        box.append(h('div', null, h('button', { type: 'button', class: 'sc-btn sc-primary', 'data-sc': 'takeover-claim', onclick: (e) => this.claimTakeover(e.currentTarget) }, 'รับเรื่อง')));
      } else if (mine) {
        box.append(h('div', { class: 'sc-small' }, 'พิมพ์ตอบลูกค้าด้านล่างได้เลย คำตอบของคุณจะถูกจดลงสมุดฝึกคู่กับคำถามนี้'));
      }
      return box;
    }

    async claimTakeover(btn) {
      btn.disabled = true;
      try {
        const b = await this.api.post('/api/leads/' + this.lead.id + '/takeover');
        if (b.lead) this.applyBundle(b);
        this.replyInput.focus();
      } catch (err) {
        this.app.toast(err.message, 'err');
        this.reload(true);
      }
    }

    // ---- chat: the conversation, and the box staff answer from
    buildReply() {
      this.replyInput = h('textarea', {
        class: 'sc-input', rows: '2', placeholder: 'พิมพ์คำตอบ หรือกด "ใช้ร่างนี้"', 'aria-label': 'ข้อความถึงลูกค้า', 'data-sc': 'reply-text', maxlength: '5000',
        oninput: () => { autoGrow(this.replyInput); this.syncReply(); },
        onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.sendReply(); } },
      });
      this.replyBtn = h('button', { type: 'submit', class: 'sc-btn', 'data-sc': 'reply-send', disabled: true }, 'ส่ง');
      this.replyErr = h('div', { class: 'sc-notice sc-danger', 'data-sc': 'reply-error', role: 'alert', hidden: true });
      this.replyBox = h('form', { class: 'sc-reply', 'data-sc': 'reply', onsubmit: (e) => { e.preventDefault(); this.sendReply(); } },
        (this.replyVia = h('div', { class: 'sc-live', 'data-sc': 'reply-via', role: 'note' })),
        this.replyErr,
        this.replyInput,
        h('div', { class: 'sc-reply-row' },
          (this.replyRule = h('span', { class: 'sc-muted sc-small', 'data-sc': 'reply-rule' })),
          this.replyBtn));
      this.syncChannel();
    }

    /** The reply goes out on the channel the customer wrote on; the box says which. */
    syncChannel() {
      const ch = CHANNELS[channelOf(this.lead)];
      fill(this.replyVia, channelLogo(channelOf(this.lead)), h('span', null, ch.send));
      this.replyRule.textContent = ch.rule;
      this.secMsgs.dataset.channel = channelOf(this.lead);
      this.replyInput.maxLength = ch.max;
      this.replyBox.dataset.channel = channelOf(this.lead);
    }

    useDraft(text) {
      this.replyInput.value = text || '';
      this.syncReply();
      this.secMsgs.open = true;
      autoGrow(this.replyInput);
      this.replyInput.focus();
      this.replyInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

    // The send button is the main action only once there is something to send, so a
    // resting card still has a single primary button.
    syncReply() {
      const ready = !!this.replyInput.value.trim();
      this.replyBtn.disabled = !ready;
      this.replyBtn.classList.toggle('sc-primary', ready);
    }

    async sendReply() {
      const text = this.replyInput.value.trim();
      if (!text || this.busy) return;
      this.busy = true;
      this.replyBtn.disabled = true;
      this.replyBtn.classList.remove('sc-primary');
      this.replyBtn.textContent = 'กำลังส่ง…';
      this.replyErr.hidden = true;
      try {
        const b = await this.api.post('/api/leads/' + this.lead.id + '/messages', { text });
        this.replyInput.value = '';
        autoGrow(this.replyInput);
        if (b.lead) this.applyBundle(b);
        this.app.toast('ส่งถึงลูกค้าแล้ว', 'ok');
      } catch (err) {
        // The text stays in the box: the customer has not received it.
        this.replyErr.textContent = err.message;
        this.replyErr.hidden = false;
        this.reload(true);
      } finally {
        this.busy = false;
        this.replyBtn.textContent = 'ส่ง';
        this.syncReply();
      }
    }

    renderMessages() {
      const msgs = this.b.messages || [];
      const last = msgs[msgs.length - 1];
      const sig = msgs.length + ':' + (last ? (last.id != null ? last.id : last.sent_at) + ':' + (last.status || '') : '');
      if (sig === this.msgsSig) return;
      this.msgsSig = sig;
      this.msgList = h('div', { class: 'sc-msgs' }, msgs.length ? msgs.map((m) => {
        const text = m.type === 'text' ? (m.text || '') : m.type === 'image' ? '[รูปภาพ]' : m.type === 'sticker' ? '[สติกเกอร์]' : (m.text || '[ข้อความอื่น]');
        const out = m.direction === 'out';
        const failed = m.status === 'failed';
        const meta = [fmtDateTime(m.sent_at), out && m.staff_name ? 'ตอบโดย ' + m.staff_name : '', failed ? 'ส่งไม่สำเร็จ' : ''].filter(Boolean).join(' · ');
        return h('div', { class: 'sc-msg' + (out ? ' sc-out' : '') + (failed ? ' sc-failed' : '') }, text, h('time', null, meta));
      }) : h('div', { class: 'sc-muted sc-small' }, 'ยังไม่มีข้อความในแชทนี้'));
      fill(this.secMsgs,
        h('summary', null,
          h('span', { class: 'sc-chev' }, icon('chev')),
          h('h2', { class: 'sc-sec-title' }, 'แชท'),
          h('span', { class: 'sc-sec-side' }, msgs.length ? msgs.length + ' ข้อความล่าสุด' : '')),
        this.msgList,
        this.replyBox);
      if (this.secMsgs.open) this.msgList.scrollTop = this.msgList.scrollHeight;
    }

    // ---- property rows (customer card, requirement card)
    /** One row: label, the control edited in place, then the save mark and the lock. */
    propRow(o) {
      const state = h('span', { class: 'sc-state' });
      const lock = h('button', {
        type: 'button', class: 'sc-lockmark', hidden: true, 'data-lock': o.lockKey,
        title: 'ทีมแก้ไขเอง — Agent จะไม่เขียนทับ (กดเพื่อปลดล็อก)', 'aria-label': 'ปลดล็อก ' + o.label + ' ให้ Agent กรอกได้',
        onclick: (e) => { e.preventDefault(); this.unlock(o.lockKey); },
      }, icon('lock'));
      const row = h('div', { class: 'sc-prop' + (o.top ? ' sc-top' : '') },
        h('label', { class: 'sc-prop-label', for: o.input.id }, o.label),
        o.input,
        h('div', { class: 'sc-prop-end' }, state, lock));
      return { row, state, lock };
    }

    // ---- customer card (inline edit)
    buildCard() {
      const props = h('div', { class: 'sc-props' });
      for (const f of CARD_FIELDS) {
        const common = {
          class: 'sc-pinput', id: 'sc-f-' + f.key, placeholder: f.placeholder, 'data-field': f.key, autocomplete: 'off',
          onblur: () => this.saveField(f.key),
        };
        let input;
        if (f.multiline) {
          input = h('textarea', Object.assign({ rows: '2' }, common, {
            oninput: () => autoGrow(input),
            onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) input.blur(); if (e.key === 'Escape') this.resetField(f.key); },
          }));
        } else {
          input = h('input', Object.assign({ type: f.type || 'text', inputmode: f.inputmode }, common, {
            onkeydown: (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') this.resetField(f.key); },
          }));
        }
        // Only a shop ships to the address; elsewhere it is simply where the customer can be reached.
        const label = f.key === 'address' && CONFIG.profile !== 'retail' ? 'ที่อยู่ติดต่อ' : f.label;
        const r = this.propRow({ label, input, lockKey: f.key, top: !!f.multiline });
        this.cardInputs[f.key] = input;
        this.cardStates[f.key] = { state: r.state, lock: r.lock };
        props.append(r.row);
      }
      this.samePhoneBox = h('div', { class: 'sc-inline-note', 'data-sc': 'same-phone', hidden: true });
      fill(this.secCard,
        h('div', { class: 'sc-sec-head' }, h('h2', { class: 'sc-sec-title' }, 'ข้อมูลลูกค้า')),
        h('div', { class: 'sc-sec-body' }, this.samePhoneBox, props));
    }

    syncCard() {
      const l = this.lead;
      const locked = l.locked_fields || [];
      for (const f of CARD_FIELDS) {
        const input = this.cardInputs[f.key];
        const server = l[f.key] == null ? '' : String(l[f.key]);
        // Never fight the person typing: a focused field keeps what they typed.
        if (document.activeElement !== input) {
          input.value = server;
          if (f.multiline) autoGrow(input);
        }
        input.dataset.saved = server;
        this.cardStates[f.key].lock.hidden = !locked.includes(f.key);
      }

      const same = this.b.same_phone || [];
      this.samePhoneBox.hidden = !same.length;
      if (!same.length) { this.samePhoneBox.replaceChildren(); return; }
      fill(this.samePhoneBox,
        h('b', null, 'ลูกค้าเก่า'), ' — เบอร์นี้ตรงกับ ',
        same.map((s, i) => [i ? ', ' : '', h('button', { type: 'button', class: 'sc-link', onclick: () => this.app.openLead(s.id) }, leadName(s))]));
    }

    // ---- requirement card: the profile's detail fields (empty for retail, so the card stays hidden)
    buildDetails() {
      const fields = CONFIG.detail_fields;
      this.secDetails.hidden = !fields.length;
      if (!fields.length) return;
      const props = h('div', { class: 'sc-props' });
      for (const f of fields) {
        let input;
        if (f.type === 'select') {
          input = h('select', {
            class: 'sc-pinput sc-empty', id: 'sc-d-' + f.key, 'data-detail': f.key,
            onchange: () => { input.classList.toggle('sc-empty', !input.value); this.saveDetail(f.key); },
          }, h('option', { value: '' }, 'ยังไม่ระบุ'), f.options.map((o) => h('option', { value: o.value }, o.label)));
        } else {
          input = h('input', {
            class: 'sc-pinput', id: 'sc-d-' + f.key, type: 'text', placeholder: f.placeholder || 'ยังไม่ระบุ', 'data-detail': f.key, autocomplete: 'off', maxlength: '200',
            onblur: () => this.saveDetail(f.key),
            onkeydown: (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = input.dataset.saved || ''; input.blur(); } },
          });
        }
        const r = this.propRow({ label: f.label, input, lockKey: 'details.' + f.key });
        this.detailInputs[f.key] = input;
        this.detailStates[f.key] = { state: r.state, lock: r.lock };
        props.append(r.row);
      }
      fill(this.secDetails,
        h('div', { class: 'sc-sec-head' }, h('h2', { class: 'sc-sec-title' }, 'ความต้องการ')),
        h('div', { class: 'sc-sec-body' }, props));
    }

    syncDetails() {
      const fields = CONFIG.detail_fields;
      if (!fields.length) return;
      const details = this.lead.details || {};
      const locked = this.lead.locked_fields || [];
      for (const f of fields) {
        const input = this.detailInputs[f.key];
        if (!input) continue;
        const server = details[f.key] == null ? '' : String(details[f.key]);
        // A value the server holds that is not among the options still has to show.
        if (f.type === 'select' && server && !f.options.some((o) => o.value === server) && !input.querySelector('option[data-extra]')) {
          input.append(h('option', { value: server, 'data-extra': '' }, server));
        }
        if (document.activeElement !== input) input.value = server;
        if (f.type === 'select') input.classList.toggle('sc-empty', !input.value);
        input.dataset.saved = server;
        this.detailStates[f.key].lock.hidden = !locked.includes('details.' + f.key);
      }
    }

    async saveDetail(key) {
      const input = this.detailInputs[key];
      const st = this.detailStates[key].state;
      const value = input.value.trim();
      if (value === (input.dataset.saved || '')) { if (input.tagName === 'INPUT') input.value = value; return; }
      markState(st, 'saving');
      try {
        await this.patchLead({ details: { [key]: value || null } });
        markState(st, 'ok');
        this.syncDetails();
        this.app.notifyChanged();
      } catch (err) {
        markState(st, 'err');
        input.value = input.dataset.saved || '';
        if (input.tagName === 'SELECT') input.classList.toggle('sc-empty', !input.value);
        this.app.toast(err.message, 'err');
      }
    }

    resetField(key) {
      const input = this.cardInputs[key];
      input.value = input.dataset.saved || '';
      input.blur();
    }

    async saveField(key) {
      const input = this.cardInputs[key];
      const st = this.cardStates[key].state;
      const value = input.value.trim();
      if (value === (input.dataset.saved || '')) { input.value = value; return; }
      markState(st, 'saving');
      try {
        await this.patchLead({ [key]: value || null });
        markState(st, 'ok');
        this.syncCard();
        if (key === 'phone') this.reload(true); // same_phone is computed by the server
        if (key === 'full_name' || key === 'phone') this.renderIdent();
      } catch (err) {
        markState(st, 'err');
        this.app.toast(err.message, 'err');
      }
    }

    // ---- order
    initDraft() {
      const o = this.b.order;
      this.orderDirty = false;
      this.summaryText = null;
      this.orderReadonly = !!o && (o.status === 'paid' || o.status === 'cancelled');
      this.draft = o ? {
        id: o.id,
        status: o.status,
        items: (o.items || []).map((it) => ({ product_id: it.product_id == null ? null : it.product_id, name: it.name, qty: it.qty, unit_price: it.unit_price })),
        discount: o.discount || 0,
        shipping_fee: o.shipping_fee || 0,
        payment_method: o.payment_method || '',
        deposit_amount: o.deposit_amount == null ? '' : o.deposit_amount,
        note: o.note || '',
      } : this.blankDraft();
    }
    blankDraft() {
      return { id: null, status: null, items: [], discount: 0, shipping_fee: 0, payment_method: '', deposit_amount: '', note: '' };
    }

    markDirty() {
      this.orderDirty = true;
      this.summaryText = null;
      this.renderSummary();
      if (this.dirtyMark) this.dirtyMark.hidden = false;
      this.updateTotals();
    }

    updateTotals() {
      const t = calcTotals(this.draft);
      if (!this.totalsEls) return;
      this.totalsEls.subtotal.textContent = money(t.subtotal);
      this.totalsEls.discount.textContent = t.discount ? '-' + money(t.discount) : money(0);
      this.totalsEls.shipping.textContent = money(t.shipping_fee);
      this.totalsEls.total.textContent = money(t.total);
      const dep = num(this.draft.deposit_amount);
      this.totalsEls.depRow.forEach((el) => { el.hidden = !dep; });
      this.totalsEls.deposit.textContent = money(dep);
      this.totalsEls.remain.textContent = money(round2(t.total - dep));
      (this.lineEls || []).forEach((el, i) => {
        const it = this.draft.items[i];
        if (it) el.textContent = money(num(it.qty) * num(it.unit_price));
      });
    }

    totalsBlock() {
      const els = {
        subtotal: h('dd', { 'data-sc': 'subtotal' }),
        discount: h('dd'),
        shipping: h('dd'),
        total: h('dd', { class: 'sc-grand', 'data-sc': 'total' }),
        deposit: h('dd'),
        remain: h('dd'),
      };
      const depDt = h('dt', null, 'มัดจำ');
      const remDt = h('dt', null, 'คงเหลือชำระ');
      els.depRow = [depDt, els.deposit, remDt, els.remain];
      this.totalsEls = els;
      const shipDt = h('dt', null, 'ค่าจัดส่ง');
      if (!this.showShipping()) { shipDt.hidden = true; els.shipping.hidden = true; }
      return h('dl', { class: 'sc-totals' },
        h('dt', null, (CONFIG.profile === 'retail' ? 'ยอด' : 'ราคา') + L().product), els.subtotal,
        h('dt', null, 'ส่วนลด'), els.discount,
        shipDt, els.shipping,
        h('dt', { class: 'sc-grand' }, 'ยอดรวม'), els.total,
        depDt, els.deposit, remDt, els.remain);
    }

    /** Delivery is a shop matter. Other profiles see the fee only if an order already carries one. */
    showShipping() { return CONFIG.profile === 'retail' || num(this.draft.shipping_fee) > 0; }

    renderOrder() {
      const d = this.draft;
      // An order waiting for money or paid sits on the same step as the lead's stage of that name.
      const mirrorsStage = d.status === 'awaiting_payment' || d.status === 'paid';
      const statusBadge = h('span', {
        class: 'sc-order-status sc-os-' + (d.status || 'none'), 'data-sc': 'order-status', 'data-stage-key': mirrorsStage ? d.status : null,
      }, d.status ? orderStatusLabel(d.status) : L().order_empty);
      this.dirtyMark = h('span', { class: 'sc-dirty', hidden: !this.orderDirty }, 'ยังไม่บันทึก');
      const head = h('div', { class: 'sc-sec-head' }, h('h2', { class: 'sc-sec-title' }, L().order), this.dirtyMark, statusBadge);
      const body = h('div', { class: 'sc-sec-body' });
      this.summaryBox = h('div', { 'data-sc': 'summary-box', style: 'display:flex;flex-direction:column;gap:8px', hidden: true });
      this.lineEls = [];
      this.saveBtn = null;

      if (this.orderReadonly) {
        body.append(
          h('div', { class: 'sc-items', 'data-sc': 'order-items' }, d.items.map((it) => h('div', { class: 'sc-item-static' },
            h('span', null, it.name + ' × ' + nf.format(num(it.qty))),
            h('b', null, money(num(it.qty) * num(it.unit_price)))))),
          this.totalsBlock(),
          h('div', { class: 'sc-row-gap' },
            h('button', { type: 'button', class: 'sc-btn', 'data-sc': 'summary', onclick: () => this.showSummary() }, L().summary_button),
            h('button', { type: 'button', class: 'sc-btn sc-ghost', 'data-sc': 'order-new', onclick: () => { this.draft = this.blankDraft(); this.orderReadonly = false; this.summaryText = null; this.renderOrder(); } }, icon('plus'), 'สร้าง' + L().order + 'ใหม่')),
          this.summaryBox);
        fill(this.secOrder, head, body);
        this.updateTotals();
        this.renderSummary();
        return;
      }

      // product search
      const results = h('div', { class: 'sc-search-results', hidden: true, 'data-sc': 'product-results' });
      const searchInput = h('input', {
        class: 'sc-input', type: 'search', placeholder: L().product_search, 'aria-label': 'ค้นหา' + L().product, autocomplete: 'off', 'data-sc': 'product-search',
      });
      let searchSeq = 0;
      const runSearch = debounce(async () => {
        const q = searchInput.value.trim();
        const seq = ++searchSeq;
        try {
          const r = await this.api.get('/api/products?q=' + encodeURIComponent(q));
          if (seq !== searchSeq) return;
          const products = (r.products || []).filter((p) => p.active !== false).slice(0, 20);
          fill(results, products.length
            ? products.map((p) => h('button', {
              type: 'button', class: 'sc-search-item', 'data-product-id': p.id,
              onclick: () => { this.addProduct(p); searchInput.value = ''; results.hidden = true; },
            }, h('span', null, p.name), h('span', null, money(p.price))))
            : h('div', { class: 'sc-search-empty' }, q ? 'ไม่พบ "' + q + '" — ใช้ "เพิ่มรายการเอง" ได้' : 'ยังไม่มี' + L().products + 'ในระบบ เพิ่มได้ที่ตั้งค่า'));
          results.hidden = false;
        } catch (err) {
          if (seq !== searchSeq) return;
          fill(results, h('div', { class: 'sc-search-empty' }, err.message));
          results.hidden = false;
        }
      }, 250);
      searchInput.addEventListener('input', runSearch);
      searchInput.addEventListener('focus', runSearch);
      searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') { results.hidden = true; searchInput.blur(); } });
      const searchWrap = h('div', { class: 'sc-search' }, icon('search'), searchInput, results);
      searchWrap.addEventListener('focusout', () => setTimeout(() => { if (!searchWrap.contains(document.activeElement)) results.hidden = true; }, 120));

      // items
      const items = h('div', { class: 'sc-items', 'data-sc': 'order-items' });
      d.items.forEach((it, i) => {
        const line = h('div', { class: 'sc-item-total' });
        this.lineEls[i] = line;
        const bind = (field, parse) => (e) => { it[field] = parse ? num(e.target.value) : e.target.value; this.markDirty(); };
        items.append(h('div', { class: 'sc-item' },
          h('div', { class: 'sc-item-top' },
            h('input', { class: 'sc-pinput', type: 'text', value: it.name, placeholder: 'ชื่อรายการ', 'aria-label': 'ชื่อรายการ', oninput: bind('name') }),
            iconBtn('trash', 'ลบรายการ', () => { d.items.splice(i, 1); this.markDirty(); this.renderOrder(); })),
          h('div', { class: 'sc-item-line' },
            h('input', { class: 'sc-input sc-num sc-qty', type: 'number', min: '0', step: '1', inputmode: 'numeric', value: it.qty, 'aria-label': 'จำนวน', 'data-sc': 'item-qty', oninput: bind('qty', true) }),
            h('span', { class: 'sc-times' }, '×'),
            h('input', { class: 'sc-input sc-num sc-price', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: it.unit_price, 'aria-label': 'ราคาต่อหน่วย', 'data-sc': 'item-price', oninput: bind('unit_price', true) }),
            line)));
      });
      if (!d.items.length) items.append(h('div', { class: 'sc-muted sc-small' }, 'ยังไม่มีรายการ ค้นหา' + L().product + 'ด้านบน หรือเพิ่มรายการเอง'));

      // money and terms, as property rows
      const prop = (label, control, unit) => h('label', { class: 'sc-prop' },
        h('span', { class: 'sc-prop-label' }, label),
        control,
        unit ? h('span', { class: 'sc-prop-end' }, h('span', { class: 'sc-prop-unit' }, unit)) : null);
      const numInput = (key, sc) => h('input', {
        class: 'sc-pinput sc-num', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: d[key] === '' ? '' : d[key], placeholder: '0', 'data-sc': sc,
        oninput: (e) => { d[key] = e.target.value === '' ? (key === 'deposit_amount' ? '' : 0) : num(e.target.value); this.markDirty(); },
      });
      // One way to pay means there is nothing to choose: the selector is left out and that way is saved.
      const methods = CONFIG.payment_methods;
      const paySelect = methods.length > 1
        ? h('select', {
          class: 'sc-pinput', 'data-sc': 'order-payment',
          onchange: (e) => { d.payment_method = e.target.value; e.target.classList.toggle('sc-empty', !e.target.value); this.markDirty(); },
        }, h('option', { value: '' }, 'ยังไม่ระบุ'), methods.map((p) => h('option', { value: p.key }, p.label)))
        : null;
      if (paySelect) { paySelect.value = d.payment_method || ''; paySelect.classList.toggle('sc-empty', !paySelect.value); }
      const terms = h('div', { class: 'sc-props' },
        prop('ส่วนลด', numInput('discount', 'order-discount'), 'บาท'),
        this.showShipping() ? prop('ค่าจัดส่ง', numInput('shipping_fee', 'order-shipping'), 'บาท') : null,
        prop('มัดจำ', numInput('deposit_amount', 'order-deposit'), 'บาท'),
        paySelect ? prop('วิธีชำระ', paySelect) : null,
        prop('หมายเหตุ', h('input', {
          class: 'sc-pinput', type: 'text', value: d.note, 'aria-label': 'หมายเหตุ' + L().order, 'data-sc': 'order-note',
          placeholder: CONFIG.profile === 'retail' ? 'เช่น สี / ความจุ / นัดรับ' : 'เช่น เงื่อนไข / วันนัด',
          oninput: (e) => { d.note = e.target.value; this.markDirty(); },
        })));

      this.saveBtn = h('button', { type: 'button', class: 'sc-btn sc-primary', 'data-sc': 'order-save', onclick: () => this.saveOrder() }, 'บันทึก' + L().order);
      const statusSeg = h('div', { class: 'sc-seg', role: 'group', 'aria-label': 'สถานะ' + L().order, 'data-sc': 'order-status-actions' });
      if (d.status !== 'awaiting_payment') {
        statusSeg.append(h('button', { type: 'button', class: 'sc-btn', 'data-sc': 'order-await', onclick: () => this.setOrderStatus('awaiting_payment') }, 'ตั้งเป็น' + stageLabel('awaiting_payment')));
      }
      statusSeg.append(h('button', { type: 'button', class: 'sc-btn', 'data-sc': 'order-paid', onclick: () => this.setOrderStatus('paid') }, 'ยืนยัน' + stageLabel('paid')));
      if (d.id) statusSeg.append(h('button', { type: 'button', class: 'sc-btn sc-danger', 'data-sc': 'order-cancel', onclick: () => this.setOrderStatus('cancelled') }, 'ยกเลิก'));

      body.append(
        searchWrap,
        items,
        h('div', null, h('button', { type: 'button', class: 'sc-btn sc-small sc-ghost', 'data-sc': 'item-add', onclick: () => { d.items.push({ product_id: null, name: '', qty: 1, unit_price: 0 }); this.markDirty(); this.renderOrder(); const ins = this.secOrder.querySelectorAll('.sc-item input[type=text]'); if (ins.length) ins[ins.length - 1].focus(); } }, icon('plus'), 'เพิ่มรายการเอง')),
        terms,
        this.totalsBlock(),
        h('div', { class: 'sc-row-gap' }, this.saveBtn, h('button', { type: 'button', class: 'sc-btn', 'data-sc': 'summary', onclick: () => this.showSummary() }, L().summary_button)),
        this.summaryBox,
        h('div', { class: 'sc-seg-label' }, 'เปลี่ยนสถานะ' + L().order),
        statusSeg);
      fill(this.secOrder, head, body);
      this.updateTotals();
      this.renderSummary();
    }

    addProduct(p) {
      const existing = this.draft.items.find((it) => it.product_id === p.id);
      if (existing) existing.qty = num(existing.qty) + 1;
      else this.draft.items.push({ product_id: p.id, name: p.name, qty: 1, unit_price: num(p.price) });
      this.markDirty();
      this.renderOrder();
    }

    orderBody() {
      const d = this.draft;
      const items = d.items
        .map((it) => ({ product_id: it.product_id == null ? undefined : it.product_id, name: String(it.name || '').trim(), qty: num(it.qty), unit_price: num(it.unit_price) }))
        .filter((it) => it.name);
      return {
        items,
        discount: num(d.discount),
        shipping_fee: num(d.shipping_fee),
        payment_method: CONFIG.payment_methods.length === 1 ? CONFIG.payment_methods[0].key : (d.payment_method || null),
        deposit_amount: d.deposit_amount === '' || d.deposit_amount == null ? null : num(d.deposit_amount),
        note: String(d.note || '').trim() || null,
      };
    }

    /** Saves the draft. Returns true when the server holds exactly what is on screen. */
    async saveOrder(silent) {
      const body = this.orderBody();
      if (!body.items.length) { this.app.toast('เพิ่มรายการ' + L().product + 'อย่างน้อย 1 รายการก่อนบันทึก', 'err'); return false; }
      if (body.items.some((it) => it.qty <= 0)) { this.app.toast('จำนวนต้องมากกว่า 0', 'err'); return false; }
      if (this.saveBtn) { this.saveBtn.disabled = true; this.saveBtn.textContent = 'กำลังบันทึก…'; }
      this.busy = true;
      try {
        const r = await this.api.put('/api/leads/' + this.lead.id + '/order', body);
        this.b.order = r.order;
        this.initDraft();
        this.renderOrder();
        this.renderTabs();
        if (!silent) this.app.toast('บันทึก' + L().order + 'แล้ว ยอดรวม ' + money(r.order.total), 'ok');
        this.reload(true); // slip match and draft stage can change with the order
        return true;
      } catch (err) {
        this.app.toast('บันทึก' + L().order + 'ไม่สำเร็จ: ' + err.message, 'err');
        if (this.saveBtn) { this.saveBtn.disabled = false; this.saveBtn.textContent = 'บันทึก' + L().order; }
        return false;
      } finally {
        this.busy = false;
      }
    }

    async ensureSaved() {
      if (this.draft.id && !this.orderDirty) return true;
      return this.saveOrder(true);
    }

    async setOrderStatus(status) {
      if (!this.orderReadonly && !(await this.ensureSaved())) return;
      const o = this.b.order;
      if (!o) return;
      if (status === 'paid') {
        const ok = await this.app.confirm({
          title: 'ยืนยันว่าได้รับเงินแล้ว?',
          body: 'ยอด' + L().order + ' ' + money(o.total) + (o.deposit_amount ? ' (มัดจำ ' + money(o.deposit_amount) + ')' : '') + '\nตรวจยอดเข้าบัญชีจริงก่อนกดยืนยัน — สลิปที่ Agent อ่านได้ไม่ใช่หลักฐานว่าเงินเข้า',
          confirmLabel: 'ยืนยัน' + stageLabel('paid'),
        });
        if (!ok) return;
      }
      if (status === 'cancelled') {
        const ok = await this.app.confirm({ title: 'ยกเลิก' + L().order + 'นี้?', body: L().order + ' ' + money(o.total) + ' จะถูกปิดเป็นยกเลิก', confirmLabel: 'ยกเลิก' + L().order, danger: true });
        if (!ok) return;
      }
      try {
        const r = await this.api.post('/api/orders/' + o.id + '/status', { status });
        this.b.order = r.order;
        if (r.lead) this.b.lead = r.lead;
        this.initDraft();
        this.renderOrder();
        this.renderHead();
        this.app.toast(L().order + ': ' + orderStatusLabel(status), 'ok');
        this.app.notifyChanged();
        this.reload(true);
      } catch (err) {
        this.app.toast('เปลี่ยนสถานะ' + L().order + 'ไม่สำเร็จ: ' + err.message, 'err');
      }
    }

    async showSummary() {
      if (!this.orderReadonly && !(await this.ensureSaved())) return;
      if (!this.b.order) return;
      try {
        const r = await this.api.get('/api/leads/' + this.lead.id + '/summary');
        this.summaryText = r.text || '';
        this.renderSummary();
        if (this.summaryBox.scrollIntoView) this.summaryBox.scrollIntoView({ block: 'nearest' });
      } catch (err) {
        this.app.toast('ร่างข้อความสรุปไม่สำเร็จ: ' + err.message, 'err');
      }
    }

    /**
     * The summary preview. While it shows, sending it is the one main action of the tab,
     * so the save button (there is nothing left to save) steps back.
     */
    renderSummary() {
      if (!this.summaryBox) return;
      const has = this.summaryText != null;
      this.summaryBox.hidden = !has;
      if (this.saveBtn) this.saveBtn.classList.toggle('sc-primary', !has);
      if (!has) { this.summaryBox.replaceChildren(); return; }
      fill(this.summaryBox,
        h('div', { class: 'sc-bubble-label' }, 'ข้อความสรุป (สร้างจาก' + L().order + 'ที่บันทึก ยอดตรงเสมอ)'),
        h('div', { class: 'sc-bubble sc-long', 'data-sc': 'summary-text' }, this.summaryText),
        this.textActions(() => this.summaryText, 'summary'));
    }

    // ---- notes
    buildNotesShell() {
      this.notesList = h('div', { class: 'sc-tl', 'data-sc': 'notes-list' });
      this.noteInput = h('textarea', {
        class: 'sc-composer-input', rows: '1', placeholder: 'จดโน้ตถึงทีม…', 'aria-label': 'โน้ตใหม่', 'data-sc': 'note-input',
        oninput: () => autoGrow(this.noteInput),
        onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.addNote(); } },
      });
      this.notePin = h('button', {
        type: 'button', class: 'sc-iconbtn sc-pin-toggle', 'aria-pressed': 'false', title: 'ปักหมุดโน้ตนี้ไว้บนสุด', 'aria-label': 'ปักหมุด', 'data-sc': 'note-pin',
        onclick: () => this.notePin.setAttribute('aria-pressed', this.notePin.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'),
      }, icon('pin'));
      this.noteBtn = h('button', { type: 'button', class: 'sc-btn sc-small sc-primary', 'data-sc': 'note-add', onclick: () => this.addNote() }, 'บันทึกโน้ต');
      this.notesCount = h('span', { class: 'sc-sec-side' });
      fill(this.secNotes,
        h('div', { class: 'sc-sec-head' }, h('h2', { class: 'sc-sec-title' }, 'โน้ต'), this.notesCount),
        h('div', { class: 'sc-sec-body' },
          h('div', { class: 'sc-composer' },
            this.noteInput,
            h('div', { class: 'sc-composer-bar' },
              this.notePin,
              h('span', { class: 'sc-hint sc-kbd' }, 'Ctrl/⌘ + Enter เพื่อบันทึก'),
              h('span', { class: 'sc-spacer' }),
              this.noteBtn)),
          this.notesList));
    }

    renderNotes() {
      const notes = (this.b.notes || []).slice().sort((a, b) => {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return String(b.created_at).localeCompare(String(a.created_at));
      });
      this.notesCount.textContent = notes.length ? notes.length + ' รายการ' : '';
      const me = this.app.me;
      fill(this.notesList, notes.length
        ? notes.map((n) => {
          const kind = String(n.kind || '').replace(/[^a-z0-9_]/gi, '');
          const kindLabel = NOTE_KIND[n.kind] || n.kind;
          return h('div', { class: 'sc-note sc-kind-' + kind + (n.pinned ? ' sc-pinned' : ''), 'data-note-id': n.id },
            h('span', { class: 'sc-note-dot', 'aria-hidden': 'true' }),
            h('div', { class: 'sc-note-head' },
              // Notes written by the agent or the system carry the product's name in the data;
              // staff read them as "the assistant" / "the system" whatever the brand is.
              h('b', null, n.kind === 'ai' ? 'ผู้ช่วย AI' : n.kind === 'system' ? 'ระบบ' : (n.author_name || kindLabel)),
              n.pinned ? h('span', { class: 'sc-note-pin', title: 'ปักหมุด' }, icon('pin')) : null,
              h('span', null, [n.kind === 'staff' && n.author_name ? kindLabel : '', relTime(n.created_at)].filter(Boolean).join(' · ')),
              n.kind === 'staff' && me && n.author_name === me.name
                ? iconBtn('trash', 'ลบโน้ต', () => this.deleteNote(n), 'sc-note-del')
                : null),
            h('div', { class: 'sc-note-body' }, n.body));
        })
        : h('div', { class: 'sc-muted sc-small' }, 'ยังไม่มีโน้ต — Agent จะสรุปให้เมื่อลูกค้าคุยเพิ่ม'));
    }

    async addNote() {
      const body = this.noteInput.value.trim();
      if (!body) { this.noteInput.focus(); return; }
      this.noteBtn.disabled = true;
      try {
        const r = await this.api.post('/api/leads/' + this.lead.id + '/notes', { body, pinned: this.notePin.getAttribute('aria-pressed') === 'true' });
        this.b.notes = [r.note].concat(this.b.notes || []);
        this.noteInput.value = '';
        autoGrow(this.noteInput);
        this.notePin.setAttribute('aria-pressed', 'false');
        this.renderNotes();
        this.renderTabs();
      } catch (err) {
        this.app.toast('บันทึกโน้ตไม่สำเร็จ: ' + err.message, 'err');
      } finally {
        this.noteBtn.disabled = false;
      }
    }

    async deleteNote(n) {
      const ok = await this.app.confirm({ title: 'ลบโน้ตนี้?', body: n.body.length > 120 ? n.body.slice(0, 120) + '…' : n.body, confirmLabel: 'ลบ', danger: true });
      if (!ok) return;
      try {
        await this.api.del('/api/notes/' + n.id);
        this.b.notes = (this.b.notes || []).filter((x) => x.id !== n.id);
        this.renderNotes();
        this.renderTabs();
      } catch (err) {
        this.app.toast('ลบโน้ตไม่สำเร็จ: ' + err.message, 'err');
      }
    }

    // ---- album
    filteredMedia() {
      const media = this.b.media || [];
      return this.albumFilter === 'all' ? media : media.filter((m) => m.category === this.albumFilter);
    }

    renderAlbum() {
      const media = this.b.media || [];
      const counts = {};
      for (const m of media) counts[m.category] = (counts[m.category] || 0) + 1;
      if (this.albumFilter !== 'all' && !counts[this.albumFilter]) this.albumFilter = 'all';
      const chip = (id, label, n) => h('button', {
        type: 'button', class: 'sc-fchip' + (this.albumFilter === id ? ' sc-on' : ''), 'data-cat': id,
        'aria-pressed': this.albumFilter === id ? 'true' : 'false',
        onclick: () => { this.albumFilter = id; this.renderAlbum(); },
      }, label, h('span', { class: 'sc-count' }, n));
      const filters = h('div', { class: 'sc-fchips', role: 'group', 'aria-label': 'กรองตามหมวดรูป', 'data-sc': 'album-filters' },
        chip('all', 'ทั้งหมด', media.length),
        CONFIG.media_categories.filter((c) => counts[c.key]).map((c) => chip(c.key, c.label, counts[c.key])));
      const list = this.filteredMedia();
      const grid = h('div', { class: 'sc-grid', 'data-sc': 'album-grid' }, list.map((m, i) => {
        const btn = h('button', { type: 'button', class: 'sc-thumb', 'data-media-id': m.id, 'aria-label': 'เปิดรูป ' + mediaLabel(m.category), onclick: () => this.openLightbox(i) });
        const src = safeUrl(m.url);
        if (src) { const img = h('img', { alt: m.caption || mediaLabel(m.category), loading: 'lazy' }); img.src = src; btn.append(img); }
        btn.append(h('span', { class: 'sc-thumb-tag' }, m.category === 'slip' && m.slip && m.slip.amount != null ? money(m.slip.amount) : mediaLabel(m.category)));
        if (m.category === 'slip' && m.slip && m.slip.matches_order != null) {
          btn.append(h('span', { class: 'sc-thumb-flag ' + (m.slip.matches_order ? 'sc-ok' : 'sc-bad'), title: m.slip.matches_order ? 'ยอดตรงกับ' + L().order : 'ยอดไม่ตรงกับ' + L().order }, m.slip.matches_order ? '✓' : '!'));
        }
        return btn;
      }));
      fill(this.secAlbum,
        h('div', { class: 'sc-sec-head' }, h('h2', { class: 'sc-sec-title' }, 'อัลบั้ม'), media.length ? h('span', { class: 'sc-sec-side' }, media.length + ' รูป') : null),
        h('div', { class: 'sc-sec-body' }, media.length
          ? [filters, grid]
          : h('div', { class: 'sc-muted sc-small' }, 'ยังไม่มีรูป — รูปที่ลูกค้าส่งมาจะถูกแยกหมวดให้อัตโนมัติ')));
      if (this.lightbox) this.lightbox.refresh();
    }

    openLightbox(index) {
      let idx = index;
      const app = this.app;
      const stage = h('div', { class: 'sc-lb-stage' });
      const info = h('div', { class: 'sc-lb-info' });
      const count = h('span', { class: 'sc-lb-count' });
      const box = h('div', { class: 'sc-lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'ดูรูป', tabindex: '-1', 'data-sc': 'lightbox' });
      const close = () => {
        document.removeEventListener('keydown', onKey, true);
        box.remove();
        this.lightbox = null;
      };
      const move = (d) => { const n = this.filteredMedia().length; if (n) { idx = (idx + d + n) % n; draw(); } };
      const onKey = (e) => {
        if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) { if (e.key === 'Escape') e.target.blur(); return; }
        if (e.key === 'Escape') { e.preventDefault(); close(); }
        if (e.key === 'ArrowLeft') move(-1);
        if (e.key === 'ArrowRight') move(1);
      };
      const draw = () => {
        const list = this.filteredMedia();
        if (!list.length) { close(); return; }
        if (idx >= list.length) idx = list.length - 1;
        const m = list[idx];
        count.textContent = (idx + 1) + ' / ' + list.length + ' · ' + fmtDateTime(m.created_at);
        const src = safeUrl(m.url);
        const img = h('img', { alt: m.caption || mediaLabel(m.category) || 'รูปจากลูกค้า' });
        if (src) img.src = src;
        fill(stage, img);

        const catSelect = h('select', { class: 'sc-input', 'data-sc': 'media-category', 'aria-label': 'หมวดรูป', onchange: (e) => this.patchMedia(m, { category: e.target.value }) },
          CONFIG.media_categories.map((c) => h('option', { value: c.key }, c.label)));
        catSelect.value = m.category;
        const caption = h('input', {
          class: 'sc-input', type: 'text', value: m.caption || '', placeholder: 'คำอธิบายรูป', 'aria-label': 'คำอธิบายรูป',
          onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
          onblur: (e) => { const v = e.target.value.trim(); if (v !== (m.caption || '')) this.patchMedia(m, { caption: v || null }); },
        });
        const parts = [h('div', { class: 'sc-grid2' },
          h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'หมวด'), catSelect),
          h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'คำอธิบาย'), caption))];
        if (m.category === 'slip') {
          const s = m.slip || {};
          const match = s.matches_order === true
            ? h('dd', { class: 'sc-slip-match sc-ok', 'data-sc': 'slip-match' }, '✓ ยอดตรงกับ' + L().order)
            : s.matches_order === false
              ? h('dd', { class: 'sc-slip-match sc-bad', 'data-sc': 'slip-match' }, '⚠ ยอดไม่ตรงกับ' + L().order)
              : h('dd', { class: 'sc-slip-match sc-none', 'data-sc': 'slip-match' }, L().order_empty + ' ให้เทียบ');
          parts.push(
            h('dl', { class: 'sc-slip', 'data-sc': 'slip-details' },
              h('dt', null, 'ยอดในสลิป'), h('dd', null, s.amount != null ? money(s.amount) : 'อ่านไม่ได้'),
              h('dt', null, 'ธนาคาร'), h('dd', null, s.bank || '—'),
              h('dt', null, 'เวลาโอน'), h('dd', null, s.paid_at ? fmtDateTime(s.paid_at) : '—'),
              h('dt', null, 'เลขอ้างอิง'), h('dd', null, s.ref || '—'),
              h('dt', null, 'เทียบ' + L().order), match),
            h('div', { class: 'sc-slip-warn' }, 'อ่านสลิปได้ ไม่ได้ยืนยันว่าเงินเข้า — ตรวจยอดในบัญชีก่อนยืนยันชำระ'));
        }
        fill(info, ...parts);
      };
      const openTab = () => {
        const m = this.filteredMedia()[idx];
        const src = m && safeUrl(m.url);
        if (src && /^https?:/i.test(src)) global.open(src, '_blank', 'noopener');
        else app.toast('รูปนี้เปิดในแท็บใหม่ไม่ได้');
      };
      box.append(
        h('div', { class: 'sc-lb-bar' },
          count,
          iconBtn('back', 'รูปก่อนหน้า', () => move(-1)),
          iconBtn('chev', 'รูปถัดไป', () => move(1)),
          iconBtn('external', 'เปิดในแท็บใหม่', openTab),
          iconBtn('close', 'ปิด', close, 'sc-lb-close')),
        stage, info);
      box.addEventListener('click', (e) => { if (e.target === stage) close(); });
      document.addEventListener('keydown', onKey, true);
      this.lightbox = { refresh: draw, close, el: box };
      app.root.append(box);
      draw();
      box.focus();
    }

    async patchMedia(m, body) {
      try {
        const r = await this.api.patch('/api/media/' + m.id, body);
        const list = this.b.media || [];
        const i = list.findIndex((x) => x.id === m.id);
        if (i >= 0) list[i] = r.media;
        this.renderAlbum();
        this.renderTabs();
        this.app.toast('บันทึกแล้ว', 'ok');
      } catch (err) {
        this.app.toast('บันทึกรูปไม่สำเร็จ: ' + err.message, 'err');
        if (this.lightbox) this.lightbox.refresh();
      }
    }

    // ---- follow-up
    renderFollow() {
      const l = this.lead;
      const due = isPast(l.follow_up_at);
      const status = h('span', { class: 'sc-follow-status' + (l.follow_up_at && due ? ' sc-due' : ''), 'data-sc': 'followup-status' },
        l.follow_up_at ? [icon('clock'), (due ? 'เลยกำหนด ' : 'ตามอีกครั้ง ') + fmtDateTime(l.follow_up_at)] : 'ยังไม่ได้ตั้งเวลา');
      const custom = h('input', {
        class: 'sc-input sc-follow-custom', type: 'datetime-local', 'aria-label': 'กำหนดเวลาเอง', title: 'กำหนดเวลาเอง',
        onchange: (e) => { const d = toDate(e.target.value); if (d) this.setFollow(d); },
      });
      const in3h = () => new Date(Date.now() + 3 * 3600 * 1000);
      const tomorrow10 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); return d; };
      // The custom time field is left alone while someone is picking a time in it.
      if (this.followCustom && document.activeElement === this.followCustom) {
        this.followStatus.replaceWith(status);
        this.followStatus = status;
        this.followClear.hidden = !l.follow_up_at;
        return;
      }
      this.followStatus = status;
      this.followCustom = custom;
      this.followClear = h('button', { type: 'button', class: 'sc-btn sc-small sc-ghost', 'data-sc': 'follow-clear', hidden: !l.follow_up_at, onclick: () => this.setFollow(null) }, 'ล้าง');
      fill(this.secFollow,
        h('div', { class: 'sc-sec-head' }, h('h2', { class: 'sc-sec-title' }, 'ตามลูกค้า'), status),
        h('div', { class: 'sc-sec-body' },
          h('div', { class: 'sc-row-gap' },
            h('button', { type: 'button', class: 'sc-btn sc-small', 'data-sc': 'follow-3h', onclick: () => this.setFollow(in3h()) }, '+3 ชม.'),
            h('button', { type: 'button', class: 'sc-btn sc-small', 'data-sc': 'follow-tomorrow', onclick: () => this.setFollow(tomorrow10()) }, 'พรุ่งนี้ 10:00'),
            custom,
            this.followClear)));
    }

    async setFollow(date) {
      try {
        await this.patchLead({ follow_up_at: date ? date.toISOString() : null }, date ? 'ตั้งเวลาตาม ' + fmtDateTime(date.toISOString()) : 'ล้างเวลาตามแล้ว');
        this.renderFollow();
        this.app.notifyChanged();
      } catch (err) {
        this.app.toast('ตั้งเวลาไม่สำเร็จ: ' + err.message, 'err');
      }
    }
  }

  // ================================================================== views
  /** Panel home: the lead that belongs to the chat open in LINE OA Manager. */
  class ChatView {
    constructor(app) {
      this.app = app;
      this.chat = null;
      this.leadView = null;
      this.seq = 0;
      this.el = h('div', { 'data-sc': 'chat-view' });
      this.renderIdle();
    }
    onShow() { if (this.leadView) this.leadView.start(); }
    onHide() { if (this.leadView) this.leadView.stop(); }
    destroy() { this.onHide(); }
    refresh() { return this.load(); }

    renderIdle() {
      fill(this.el, h('div', { class: 'sc-view' }, emptyState('เลือกแชทลูกค้า', 'เปิดแชทใน LINE OA ทางซ้าย แล้ว ' + BRAND.name + ' จะแสดงการ์ดลูกค้า โน้ต อัลบั้ม และ' + L().order + 'ของแชทนั้น')));
    }

    setChat(chat) {
      const same = this.chat && chat && this.chat.chatId === chat.chatId;
      if (same && (this.leadView || !chat.name || chat.name === this.chat.name)) { this.chat = chat; return; }
      this.chat = chat;
      this.load();
    }

    async load() {
      const chat = this.chat;
      const seq = ++this.seq;
      if (this.leadView) { this.leadView.stop(); this.leadView = null; }
      if (!chat || !chat.chatId) { this.renderIdle(); return; }
      fill(this.el, skeleton());
      try {
        const q = chat.name ? '?name=' + encodeURIComponent(chat.name) : '';
        const b = await this.app.api.get('/api/leads/by-chat/' + encodeURIComponent(chat.chatId) + q);
        if (seq !== this.seq) return;
        if (b.lead) {
          this.leadView = new LeadView(this.app, b, {});
          fill(this.el, this.leadView.el);
          if (this.app.top() === this) this.leadView.start();
        } else {
          this.renderUnknown(b);
        }
      } catch (err) {
        if (seq !== this.seq) return;
        if (err.status === 401) return;
        fill(this.el, h('div', { class: 'sc-view' }, errorState(err, () => this.load())));
      }
    }

    renderUnknown(b) {
      const chat = this.chat;
      const list = h('div', { class: 'sc-list', 'data-sc': 'candidates' });
      const showCandidates = (leads, emptyText) => {
        fill(list, leads.length
          ? leads.map((c) => h('div', { class: 'sc-row', style: 'cursor:default', 'data-lead-id': c.id },
            avatar(c),
            h('div', { class: 'sc-row-main' },
              h('div', { class: 'sc-row-name' }, leadName(c)),
              h('div', { class: 'sc-row-preview' }, [c.full_name, c.phone, c.last_message_at ? 'ล่าสุด ' + relTime(c.last_message_at) : ''].filter(Boolean).join(' · ') || '—'),
              stageTag(c.stage)),
            h('button', { type: 'button', class: 'sc-btn sc-small', 'data-sc': 'link-chat', onclick: (e) => this.link(c, e.currentTarget) }, 'ผูกกับแชทนี้')))
          : h('div', { class: 'sc-muted sc-small', style: 'padding:12px 14px' }, emptyText));
      };
      const candidates = b.candidates || [];
      showCandidates(candidates, 'ไม่พบลูกค้าที่ชื่อตรงกับแชทนี้');

      let seq = 0;
      const search = h('input', { class: 'sc-input', type: 'search', placeholder: 'ค้นหาชื่อหรือเบอร์เพื่อผูกเอง…', 'aria-label': 'ค้นหาลูกค้าเพื่อผูก', 'data-sc': 'link-search' });
      search.addEventListener('input', debounce(async () => {
        const q = search.value.trim();
        const s = ++seq;
        if (!q) { showCandidates(candidates, 'ไม่พบลูกค้าที่ชื่อตรงกับแชทนี้'); return; }
        try {
          const r = await this.app.api.get('/api/leads?limit=8&q=' + encodeURIComponent(q));
          if (s === seq) showCandidates(r.leads || [], 'ไม่พบ "' + q + '"');
        } catch (err) { if (s === seq) showCandidates([], err.message); }
      }, 300));

      fill(this.el, h('div', { class: 'sc-view', 'data-sc': 'unknown-chat' },
        h('section', { class: 'sc-card' },
          h('div', { class: 'sc-sec-body' },
            h('div', { class: 'sc-setup-title' }, 'ยังไม่มีการ์ดของแชทนี้' + (chat.name ? ' (' + chat.name + ')' : '')),
            h('div', { class: 'sc-setup-help' }, 'ลูกค้าคนนี้ยังไม่ได้ส่งข้อความเข้ามาตั้งแต่เชื่อม ' + BRAND.name + ' กับ LINE OA — เมื่อลูกค้าทักมาครั้งถัดไป ระบบจะสร้างการ์ดให้อัตโนมัติ'),
            h('div', { class: 'sc-setup-help' }, 'ถ้าลูกค้าเคยทักมาแล้วแต่การ์ดไม่ขึ้น ให้ผูกแชทนี้กับการ์ดที่มีอยู่:'),
            h('div', { class: 'sc-searchbox' }, icon('search'), search))),
        h('section', { class: 'sc-card', style: 'overflow:hidden' }, list),
        h('div', null, h('button', { type: 'button', class: 'sc-btn sc-small sc-ghost', onclick: () => this.load() }, icon('refresh'), 'ตรวจอีกครั้ง'))));
    }

    async link(candidate, btn) {
      btn.disabled = true;
      try {
        await this.app.api.post('/api/leads/' + candidate.id + '/link-chat', { chat_id: this.chat.chatId });
        this.app.toast('ผูกแชทกับ ' + leadName(candidate) + ' แล้ว', 'ok');
        await this.load();
      } catch (err) {
        btn.disabled = false;
        this.app.toast('ผูกแชทไม่สำเร็จ: ' + err.message, 'err');
      }
    }
  }

  /** One lead opened by id. The lead's own identity bar carries the back button. */
  class LeadPage {
    constructor(app, id) {
      this.app = app;
      this.id = id;
      this.leadView = null;
      this.el = h('div', { 'data-sc': 'lead-page' });
      this.load();
    }
    onShow() { if (this.leadView) this.leadView.start(); }
    onHide() { if (this.leadView) this.leadView.stop(); }
    destroy() { this.onHide(); if (this.leadView && this.leadView.lightbox) this.leadView.lightbox.close(); }
    refresh() { return this.load(); }

    /** Shown while there is no lead on screen to carry the back button. */
    backBar() {
      const back = iconBtn('back', 'กลับ', () => this.app.back());
      back.dataset.sc = 'back';
      return h('div', { class: 'sc-backbar' }, back, h('span', { class: 'sc-backbar-title' }, 'ลูกค้า'), iconBtn('refresh', 'รีเฟรช', () => this.load()));
    }

    async load() {
      if (this.leadView) { this.leadView.stop(); this.leadView = null; }
      fill(this.el, this.backBar(), skeleton());
      try {
        const b = await this.app.api.get('/api/leads/' + this.id);
        if (!b.lead) throw new ApiError(404, 'not_found', STATUS_TEXT[404]);
        this.leadView = new LeadView(this.app, b, { back: () => this.app.back() });
        fill(this.el, this.leadView.el);
        if (this.app.top() === this) this.leadView.start();
      } catch (err) {
        if (err.status === 401) return;
        fill(this.el, this.backBar(), h('div', { class: 'sc-view' }, errorState(err, () => this.load())));
      }
    }
  }

  class InboxView {
    constructor(app, opts) {
      this.app = app;
      this.tab = (opts && opts.tab) || 'all';
      this.q = '';
      this.leads = [];
      this.counts = {};
      this.dueCount = 0;
      this.takeoverCount = 0;
      this.hasMore = false;
      this.seq = 0;
      this.timer = null;
      this.showBack = !!(opts && opts.back);

      // 'all', or one channel. The menu is there only when the deployment has more than one.
      this.channel = 'all';
      this.channelCounts = {};
      this.channelsEl = CONFIG.channels.length > 1
        ? h('div', { class: 'sc-chbar', role: 'group', 'aria-label': 'เลือกช่องทาง', 'data-sc': 'inbox-channels' }) : null;
      this.tabsEl = h('div', { class: 'sc-tabs', role: 'tablist', 'aria-label': 'กรองรายชื่อลูกค้า', 'data-sc': 'inbox-tabs' });
      this.listEl = h('div', { 'data-sc': 'inbox-list' });
      this.search = h('input', { class: 'sc-input', type: 'search', placeholder: 'ค้นหาชื่อ / เบอร์โทร', 'aria-label': 'ค้นหาลูกค้า', 'data-sc': 'inbox-search' });
      this.search.addEventListener('input', debounce(() => { this.q = this.search.value.trim(); this.load(); }, 300));
      let back = null;
      if (this.showBack) {
        back = iconBtn('back', 'กลับ', () => app.back());
        back.dataset.sc = 'back';
      }
      const tools = h('div', { class: 'sc-inbox-tools' },
        h('div', { class: 'sc-inbox-top' },
          back,
          h('div', { class: 'sc-searchbox' }, icon('search'), this.search),
          iconBtn('refresh', 'รีเฟรช', () => this.load())),
        this.channelsEl,
        this.tabsEl);
      this.el = h('div', { 'data-sc': 'inbox' }, tools, this.listEl);
      this.renderTabs();
      this.load();
    }
    onShow() {
      clearInterval(this.timer);
      this.timer = setInterval(() => {
        if (document.visibilityState === 'visible' && this.app.top() === this && !this.app.overlayOpen()) this.load({ quiet: true });
      }, INBOX_POLL_MS);
      if (this.loadedOnce) this.load({ quiet: true });
    }
    onHide() { clearInterval(this.timer); this.timer = null; }
    destroy() { this.onHide(); }
    refresh() { return this.load(); }

    renderChannels() {
      if (!this.channelsEl) return;
      const of = (id) => this.channelCounts[id] || { total: 0, takeover: 0 };
      const sum = (key) => CONFIG.channels.reduce((s, id) => s + (Number(of(id)[key]) || 0), 0);
      const item = (id, label, total, waiting) => h('button', {
        type: 'button', class: 'sc-chitem' + (id !== 'all' ? ' sc-ch-' + id : '') + (this.channel === id ? ' sc-on' : ''),
        'aria-pressed': this.channel === id ? 'true' : 'false', 'data-channel': id,
        onclick: () => { if (this.channel !== id) { this.channel = id; this.renderChannels(); this.load(); } },
      }, h('span', { class: 'sc-chname' }, label),
        this.loadedOnce ? h('span', { class: 'sc-count' }, total) : null,
        waiting > 0 ? h('span', { class: 'sc-badge', title: 'รอ Takeover' }, waiting) : null);
      fill(this.channelsEl,
        item('all', 'ทุกช่องทาง', sum('total'), 0),
        CONFIG.channels.map((id) => item(id, CHANNELS[id].label, of(id).total, of(id).takeover)));
    }

    renderTabs() {
      this.renderChannels();
      const total = Object.values(this.counts).reduce((s, n) => s + (Number(n) || 0), 0);
      const tab = (id, label, n) => h('button', {
        type: 'button', role: 'tab', class: 'sc-tab' + (this.tab === id ? ' sc-on' : ''),
        'aria-selected': this.tab === id ? 'true' : 'false', 'data-tab': id,
        onclick: () => { if (this.tab !== id) { this.tab = id; this.renderTabs(); this.load(); } },
      }, label, n != null ? ((id === 'due' || id === 'takeover') && n > 0 ? h('span', { class: 'sc-badge' }, n) : h('span', { class: 'sc-count' }, n)) : null);
      const left = this.tabsEl.scrollLeft;
      fill(this.tabsEl,
        tab('all', 'ทั้งหมด', this.loadedOnce ? total : null),
        CONFIG.takeover ? tab('takeover', 'รอ Takeover', this.loadedOnce ? this.takeoverCount : null) : null,
        tab('due', 'ต้องตาม', this.loadedOnce ? this.dueCount : null),
        CONFIG.stages.map((s) => tab(s.key, s.label, this.loadedOnce ? (this.counts[s.key] || 0) : null)));
      this.tabsEl.scrollLeft = left;
    }

    /** What the customer is after, when the profile records it: "หาเช่า · Kave Town Colony". */
    rowMeta(l) {
      const bits = [detailText(l, 'intent'), detailText(l, 'location')].filter(Boolean);
      return bits.length ? h('div', { class: 'sc-row-meta', 'data-sc': 'row-meta' }, bits.join(' · ')) : null;
    }

    query(offset) {
      const p = new URLSearchParams({ limit: '50', offset: String(offset) });
      if (this.q) p.set('q', this.q);
      if (this.channel !== 'all') p.set('channel', this.channel);
      if (this.tab === 'due') p.set('due', '1');
      else if (this.tab === 'takeover') p.set('takeover', '1');
      else if (this.tab !== 'all') p.set('stage', this.tab);
      return '/api/leads?' + p.toString();
    }

    async load(opts) {
      opts = opts || {};
      const seq = ++this.seq;
      const offset = opts.more ? this.leads.length : 0;
      if (!opts.quiet && !opts.more) {
        fill(this.listEl, h('div', { class: 'sc-list', 'aria-busy': 'true', 'data-sc': 'loading' },
          [0, 1, 2, 3, 4].map(() => h('div', { class: 'sc-row', style: 'cursor:default' },
            h('div', { class: 'sc-skel', style: 'width:40px;height:40px;border-radius:50%;flex:none' }),
            h('div', { class: 'sc-row-main', style: 'gap:7px' },
              h('div', { class: 'sc-skel sc-skel-line', style: 'width:45%' }),
              h('div', { class: 'sc-skel sc-skel-line', style: 'width:75%' }))))));
      }
      try {
        // A quiet refresh re-reads everything already on screen so "load more" pages do not vanish.
        const path = opts.quiet && this.leads.length > 50
          ? this.query(0).replace('limit=50', 'limit=' + Math.min(200, this.leads.length))
          : this.query(offset);
        const r = await this.app.api.get(path);
        if (seq !== this.seq) return;
        const page = r.leads || [];
        this.leads = opts.more ? this.leads.concat(page) : page;
        this.hasMore = page.length >= 50;
        this.counts = r.counts || {};
        this.dueCount = Number(r.due_count) || 0;
        this.takeoverCount = Number(r.takeover_count) || 0;
        this.channelCounts = r.channel_counts || {};
        this.loadedOnce = true;
        this.app.setDueCount(this.dueCount);
        this.renderTabs();
        this.renderList();
      } catch (err) {
        if (seq !== this.seq || err.status === 401) return;
        if (opts.quiet) return;
        fill(this.listEl, errorState(err, () => this.load()));
      }
    }

    renderList() {
      if (!this.leads.length) {
        const text = this.q ? 'ไม่พบลูกค้าที่ตรงกับ "' + this.q + '"'
          : this.tab === 'due' ? 'ไม่มีลูกค้าที่ถึงเวลาต้องตาม'
            : this.tab === 'takeover' ? 'ไม่มีแชทที่รอ Takeover'
            : this.tab === 'all' && this.channel === 'messenger' ? 'ยังไม่มีแชทจาก Facebook — แชทจะเข้ามาเมื่อมีคนทักเพจ (แอดมินเชื่อมเพจได้ที่ ตั้งค่า → เชื่อมระบบ)'
            : this.tab === 'all' ? 'ยังไม่มีลูกค้า — การ์ดจะถูกสร้างเมื่อมีคนทัก LINE OA เข้ามา'
              : 'ไม่มีลูกค้าในสถานะ "' + stageLabel(this.tab) + '"';
        fill(this.listEl, emptyState('ว่าง', text));
        return;
      }
      const rows = this.leads.map((l) => h('button', { type: 'button', class: 'sc-row', 'data-lead-id': l.id, onclick: () => this.app.openLead(l.id) },
        avatar(l),
        h('div', { class: 'sc-row-main' },
          h('div', { class: 'sc-row-name' }, leadName(l), this.channel === 'all' ? channelTag(l) : null),
          this.rowMeta(l),
          h('div', { class: 'sc-row-preview' }, l.last_message_preview || l.ai_summary || l.phone || '—')),
        h('div', { class: 'sc-row-side' },
          h('span', { class: 'sc-row-time' },
            isPast(l.follow_up_at) ? h('span', { class: 'sc-due-dot', title: 'ถึงเวลาตาม' }, icon('clock'), 'ตาม') : null,
            relTime(l.last_message_at)),
          l.takeover_at ? h('span', { class: 'sc-tag sc-takeover-tag', 'data-sc': 'row-takeover' }, l.takeover_by == null ? 'รอ Takeover' : 'มีคนรับเรื่องแล้ว') : null,
          stageTag(l.stage))));
      fill(this.listEl, h('div', { class: 'sc-list' }, rows),
        this.hasMore ? h('div', { style: 'padding:10px' }, h('button', { type: 'button', class: 'sc-btn sc-block', onclick: () => this.load({ more: true }) }, 'โหลดเพิ่ม')) : null);
    }
  }

  class ConfigView {
    constructor(app, message) {
      this.app = app;
      const cfg = app.api.getConfig();
      const host = app.host;
      const editableUrl = !host.config || host.config.apiUrlEditable !== false;
      this.urlInput = h('input', { class: 'sc-input', type: 'url', value: cfg.baseUrl, placeholder: 'https://xxxx.supabase.co/functions/v1/sidecar', autocomplete: 'off', spellcheck: 'false', 'data-sc': 'cfg-url' });
      this.tokenInput = h('input', { class: 'sc-input', type: 'password', value: '', placeholder: 'staff token', autocomplete: 'off', spellcheck: 'false', 'data-sc': 'cfg-token' });
      this.userInput = h('input', { class: 'sc-input', type: 'text', placeholder: 'ชื่อผู้ใช้', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', 'data-sc': 'cfg-user' });
      this.passInput = h('input', { class: 'sc-input', type: 'password', placeholder: 'รหัสผ่าน', autocomplete: 'current-password', 'data-sc': 'cfg-pass' });
      this.msg = h('div', { class: 'sc-notice sc-warn', hidden: !message, 'data-sc': 'cfg-msg' }, message || '');
      this.btn = h('button', { type: 'submit', class: 'sc-btn sc-primary sc-block', 'data-sc': 'cfg-save' }, 'เข้าสู่ระบบ');
      const logo = brandLogo('landscape', 'auto', 'sc-brand-logo');
      const form = h('form', { class: 'sc-sec-body', onsubmit: (e) => { e.preventDefault(); this.save(); } },
        logo ? h('div', { class: 'sc-brand-head', 'data-sc': 'brand-head' }, logo, BRAND.tagline ? h('div', { class: 'sc-brand-tagline' }, BRAND.tagline) : null) : null,
        h('div', null,
          h('div', { class: 'sc-setup-title' }, 'เชื่อมต่อ ' + BRAND.name),
          h('div', { class: 'sc-setup-help' }, 'เข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่านที่แอดมินให้มา')),
        this.msg,
        editableUrl ? h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'API URL'), this.urlInput) : null,
        h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'ชื่อผู้ใช้'), this.userInput),
        h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'รหัสผ่าน'), this.passInput),
        h('details', { class: 'sc-small', 'data-sc': 'cfg-token-box' },
          h('summary', { class: 'sc-muted' }, 'มี staff token แทน'),
          h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'Staff token'), this.tokenInput)),
        this.btn,
        host.relogin ? h('button', { type: 'button', class: 'sc-btn sc-block', onclick: () => host.relogin() }, 'เข้าสู่ระบบด้วย LINE อีกครั้ง') : null,
        host.openOptions ? h('button', { type: 'button', class: 'sc-btn sc-ghost sc-block', onclick: () => host.openOptions() }, 'เปิดหน้าตั้งค่าส่วนขยาย') : null);
      this.el = h('div', { class: 'sc-view sc-setup', 'data-sc': 'config' }, h('section', { class: 'sc-card' }, form));
    }
    async save() {
      const cfg = { baseUrl: this.urlInput.value.trim().replace(/\/+$/, ''), token: this.tokenInput.value.trim() };
      const username = this.userInput.value.trim();
      const password = this.passInput.value;
      if (!cfg.baseUrl || !/^https?:\/\//i.test(cfg.baseUrl)) { this.show('API URL ต้องขึ้นต้นด้วย https://'); return; }
      if (!cfg.token && !(username && password) && !this.app.api.getConfig().idToken) { this.show('กรุณาใส่ชื่อผู้ใช้และรหัสผ่าน'); return; }
      this.btn.disabled = true;
      this.btn.textContent = 'กำลังเชื่อมต่อ…';
      try {
        if (!cfg.token && username && password) {
          // A password opens a session; its token is kept like any staff token.
          this.app.api.setConfig({ baseUrl: cfg.baseUrl, token: '' });
          const r = await this.app.api.post('/api/login', { username, password }, { silentAuth: true });
          cfg.token = r.token;
        }
      } catch (err) {
        this.show(err.status === 401 && err.detail ? err.detail : err.message);
        this.btn.disabled = false;
        this.btn.textContent = 'เข้าสู่ระบบ';
        return;
      }
      this.app.api.setConfig(cfg);
      try {
        const r = await this.app.api.get('/api/me', { silentAuth: true });
        if (this.app.host.saveConfig) await this.app.host.saveConfig({ apiUrl: cfg.baseUrl, token: cfg.token });
        this.app.me = r.staff;
        await this.app.loadConfig();
        this.app.afterBoot();
      } catch (err) {
        this.show(err.message);
        this.btn.disabled = false;
        this.btn.textContent = 'เข้าสู่ระบบ';
      }
    }
    show(text) { this.msg.hidden = false; this.msg.textContent = text; }
  }

  class SettingsView {
    constructor(app) {
      this.app = app;
      this.body = h('div', { class: 'sc-view' },
        h('div', { class: 'sc-skel sc-skel-block' }),
        h('div', { class: 'sc-skel sc-skel-block' }));
      const back = iconBtn('back', 'กลับ', () => app.back());
      back.dataset.sc = 'back';
      this.el = h('div', { 'data-sc': 'settings' },
        h('div', { class: 'sc-backbar' }, back, h('span', { class: 'sc-backbar-title' }, 'ตั้งค่า')),
        this.body);
      this.load();
    }
    async load() {
      const app = this.app;
      try {
        const [s, p] = await Promise.all([app.api.get('/api/settings'), app.api.get('/api/products?all=1&q=')]);
        this.render(s.settings || {}, p.products || []);
      } catch (err) {
        if (err.status === 401) return;
        fill(this.body, errorState(err, () => this.load()));
      }
    }
    render(settings, products) {
      const app = this.app;
      const me = app.me || {};
      const isAdmin = me.role === 'admin';

      const current = h('input', { class: 'sc-input', type: 'password', autocomplete: 'current-password', placeholder: 'รหัสผ่านเดิม', 'aria-label': 'รหัสผ่านเดิม', 'data-sc': 'pw-current' });
      const next = h('input', { class: 'sc-input', type: 'password', autocomplete: 'new-password', placeholder: 'รหัสผ่านใหม่ (8 ตัวขึ้นไป)', 'aria-label': 'รหัสผ่านใหม่', 'data-sc': 'pw-new' });
      const pwForm = h('details', { class: 'sc-small', 'data-sc': 'pw-box' },
        h('summary', null, 'เปลี่ยนรหัสผ่าน'),
        h('form', { class: 'sc-stack', onsubmit: async (e) => {
          e.preventDefault();
          const btn = e.currentTarget.querySelector('button');
          btn.disabled = true;
          try {
            await app.api.put('/api/me/password', { current: current.value, password: next.value });
            current.value = ''; next.value = '';
            app.toast('เปลี่ยนรหัสผ่านแล้ว', 'ok');
          } catch (err) { app.toast(err.message, 'err'); }
          btn.disabled = false;
        } }, current, next, h('div', null, h('button', { type: 'submit', class: 'sc-btn sc-small', 'data-sc': 'pw-save' }, 'บันทึกรหัสผ่าน'))));
      const account = section('บัญชี', null,
        h('div', null, h('b', null, me.name || '—'), ' · ', me.role === 'admin' ? 'แอดมิน' : 'พนักงาน',
          me.username ? h('span', { class: 'sc-muted' }, ' · ชื่อผู้ใช้ ' + me.username) : null),
        pwForm,
        h('div', { class: 'sc-row-gap' },
          h('button', { type: 'button', class: 'sc-btn sc-small', onclick: () => app.showConfig() }, 'เปลี่ยนการเชื่อมต่อ'),
          app.host.linkLine ? h('button', { type: 'button', class: 'sc-btn sc-small', 'data-sc': 'link-line', onclick: (e) => this.linkLine(e.currentTarget) }, 'ผูกบัญชี LINE นี้') : null));

      const shopName = h('input', { class: 'sc-input', type: 'text', value: settings.shop_name || '', readOnly: !isAdmin, 'data-sc': 'set-shop' });
      const pay = h('textarea', { class: 'sc-input', rows: '4', value: settings.payment_instructions || '', readOnly: !isAdmin, placeholder: 'เช่น โอนเข้าบัญชี กสิกรไทย 123-4-56789-0 ชื่อบัญชี …\nโอนแล้วส่งสลิปในแชทได้เลยค่ะ', 'data-sc': 'set-pay' });
      const shop = section('ร้าน', null,
        h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'ชื่อร้าน'), shopName),
        h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'วิธีชำระเงิน (ต่อท้ายข้อความสรุป' + L().order + ')'), pay),
        isAdmin
          ? h('div', null, h('button', { type: 'button', class: 'sc-btn sc-primary', 'data-sc': 'set-save', onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await app.api.put('/api/settings', { shop_name: shopName.value.trim(), payment_instructions: pay.value.trim() });
              app.toast('บันทึกการตั้งค่าร้านแล้ว', 'ok');
            } catch (err) { app.toast(err.message, 'err'); }
            btn.disabled = false;
          } }, 'บันทึก'))
          : h('div', { class: 'sc-muted sc-small' }, 'เฉพาะแอดมินแก้ไขได้'));

      const list = h('div', { class: 'sc-prod-list', 'data-sc': 'product-list' });
      const drawProducts = () => {
        fill(list, products.length ? products.map((p) => {
          const save = async (body) => {
            try {
              const r = await app.api.patch('/api/products/' + p.id, body);
              Object.assign(p, r.product);
              drawProducts();
            } catch (err) { app.toast(err.message, 'err'); drawProducts(); }
          };
          return h('div', { class: 'sc-prod-row' + (p.active === false ? ' sc-off' : '') },
            h('input', { class: 'sc-input', type: 'text', value: p.name, 'aria-label': 'ชื่อ' + L().product, onblur: (e) => { const v = e.target.value.trim(); if (v && v !== p.name) save({ name: v }); } }),
            h('input', { class: 'sc-input sc-num', type: 'number', min: '0', step: 'any', value: p.price, 'aria-label': 'ราคา', onblur: (e) => { const v = num(e.target.value); if (v !== num(p.price)) save({ price: v }); } }),
            h('button', { type: 'button', class: 'sc-btn sc-small' + (p.active === false ? '' : ' sc-ghost'), onclick: () => save({ active: p.active === false }) }, p.active === false ? 'เปิดขาย' : 'ปิด'));
        }) : h('div', { class: 'sc-muted sc-small' }, 'ยังไม่มี' + L().products + ' เพิ่มรายการแรกด้านล่าง'));
      };
      drawProducts();
      const newName = h('input', { class: 'sc-input', type: 'text', placeholder: 'ชื่อ' + L().product + 'ใหม่', 'aria-label': 'ชื่อ' + L().product + 'ใหม่', 'data-sc': 'prod-name' });
      const newPrice = h('input', { class: 'sc-input sc-num', type: 'number', min: '0', step: 'any', placeholder: 'ราคา', 'aria-label': 'ราคา', 'data-sc': 'prod-price' });
      const addProduct = async () => {
        const name = newName.value.trim();
        if (!name) { newName.focus(); return; }
        try {
          const r = await app.api.post('/api/products', { name, price: num(newPrice.value) });
          products.unshift(r.product);
          newName.value = '';
          newPrice.value = '';
          drawProducts();
          app.toast('เพิ่ม' + L().product + 'แล้ว', 'ok');
        } catch (err) { app.toast(err.message, 'err'); }
      };
      const catalog = section(CONFIG.profile === 'retail' ? 'สินค้า / บริการ' : L().products, null,
        h('form', { class: 'sc-prod-row', onsubmit: (e) => { e.preventDefault(); addProduct(); } },
          newName, newPrice, h('button', { type: 'submit', class: 'sc-btn sc-small', 'data-sc': 'prod-add' }, icon('plus'), 'เพิ่ม')),
        list);

      fill(this.body, isAdmin ? this.connectSection() : null, isAdmin ? this.teamSection() : null, account, this.alertsSection(), isAdmin ? this.usageSection() : null, isAdmin && CONFIG.takeover ? this.trainingSection() : null, shop, catalog);
    }

    /** Admin: the team. Add people, hand them a sign-in link, change roles, switch accounts off. */
    teamSection() {
      const app = this.app;
      const box = h('div', { 'data-sc': 'team' }, h('div', { class: 'sc-skel sc-skel-block' }));
      const ROLE = { admin: 'แอดมิน', agent: 'พนักงาน' };
      let team = [];
      let me = null;
      let invite = null; // { name, app_link, telegram_link, token, credentials }

      const message = (inv) => inv.app_link === undefined && inv.credentials ? inv.text : [
        'สวัสดีคุณ' + inv.name + ' 👋',
        inv.credentials ? 'ชื่อผู้ใช้: ' + inv.credentials.username + '\nรหัสผ่าน: ' + inv.credentials.password + '\n' : '',
        'เข้าใช้ Globallink Connect ได้ที่ลิงก์นี้ (เข้าสู่ระบบให้อัตโนมัติ ลิงก์นี้ของคุณคนเดียว):',
        inv.app_link || ('Token: ' + inv.token),
        inv.telegram_link ? '\nรับแจ้งเตือนลูกค้าใหม่ทาง Telegram (กด Start):\n' + inv.telegram_link : '',
        '\nบน iPhone: เปิดลิงก์ใน Safari → แชร์ → เพิ่มไปยังหน้าจอโฮม',
      ].filter(Boolean).join('\n');

      const run = async (btn, fn) => {
        if (btn) btn.disabled = true;
        try { await fn(); } catch (err) { app.toast(err.message, 'err'); }
        if (btn) btn.disabled = false;
      };
      const load = async () => {
        const r = await app.api.get('/api/admin/team', { silentAuth: true });
        team = r.team || [];
        me = r.me;
        draw();
      };
      const patch = (m, body) => run(null, async () => {
        const r = await app.api.patch('/api/admin/team/' + m.id, body);
        Object.assign(m, r.member);
        draw();
      });

      const inviteBox = () => {
        if (!invite) return null;
        const text = message(invite);
        return h('div', { class: 'sc-invite', 'data-sc': 'team-invite' },
          h('div', { class: 'sc-sec-sub' }, 'ส่งข้อความนี้ให้คุณ' + invite.name + ' ทางแชทส่วนตัว'),
          h('pre', { class: 'sc-invite-text' }, text),
          h('div', { class: 'sc-row-gap' },
            h('button', { type: 'button', class: 'sc-btn sc-primary', 'data-sc': 'team-copy', onclick: () => (app.host.copy || copyText)(text).then(() => app.toast('คัดลอกข้อความแล้ว', 'ok'), () => app.toast('คัดลอกไม่ได้ เลือกข้อความแล้วคัดลอกเอง', 'err')) }, icon('copy'), 'คัดลอกข้อความ'),
            h('a', { class: 'sc-btn', href: 'https://line.me/R/share?text=' + encodeURIComponent(text), target: '_blank', rel: 'noopener', 'data-sc': 'team-line' }, 'ส่งทาง LINE'),
            h('button', { type: 'button', class: 'sc-btn sc-ghost sc-small', onclick: () => { invite = null; draw(); } }, 'ปิด')),
          h('div', { class: 'sc-muted sc-small' }, 'ลิงก์เข้าแอปใช้แทนรหัสผ่าน ถ้าหลุดไป กด "ลิงก์ใหม่" ลิงก์เดิมจะใช้ไม่ได้ทันที'));
      };

      const row = (m) => {
        const self = m.id === me;
        return h('div', { class: 'sc-team-row' + (m.active ? '' : ' sc-off'), 'data-sc': 'team-row' },
          h('div', { class: 'sc-team-who' },
            h('b', null, m.name + (self ? ' (คุณ)' : '')),
            h('span', { class: 'sc-muted sc-small' },
              (m.username ? '@' + m.username + ' · ' : '') +
              (m.active ? (m.telegram ? '🔔 Telegram' : '🔕 ยังไม่รับแจ้งเตือน') : 'ปิดบัญชีแล้ว'))),
          h('select', { class: 'sc-input sc-team-role', 'aria-label': 'สิทธิ์ของ ' + m.name, disabled: self || !m.active,
            onchange: (e) => patch(m, { role: e.target.value }) },
            ['agent', 'admin'].map((r) => { const o = h('option', { value: r }, ROLE[r]); o.selected = m.role === r; return o; })),
          m.active
            ? h('div', { class: 'sc-row-gap' },
              h('button', { type: 'button', class: 'sc-btn sc-small', 'data-sc': 'team-links', onclick: (e) => run(e.currentTarget, async () => {
                const r = await app.api.post('/api/admin/team/' + m.id + '/links', {});
                invite = { name: m.name, app_link: r.app_link, telegram_link: r.telegram_link, token: r.token };
                draw();
              }) }, 'ลิงก์ใหม่'),
              h('button', { type: 'button', class: 'sc-btn sc-small', 'data-sc': 'team-password', onclick: (e) => run(e.currentTarget, async () => {
                const r = await app.api.post('/api/admin/team/' + m.id + '/password', {});
                Object.assign(m, r.member);
                invite = { name: m.name, credentials: r.credentials, text: r.text };
                draw();
              }) }, 'รหัสผ่านใหม่'),
              self ? null : h('button', { type: 'button', class: 'sc-btn sc-small sc-ghost', 'data-sc': 'team-off', onclick: () => patch(m, { active: false }) }, 'ปิดบัญชี'))
            : h('button', { type: 'button', class: 'sc-btn sc-small', onclick: () => patch(m, { active: true }) }, 'เปิดบัญชี'));
      };

      const draw = () => {
        const name = h('input', { class: 'sc-input', type: 'text', placeholder: 'ชื่อพนักงาน เช่น Frank', 'aria-label': 'ชื่อพนักงานใหม่', 'data-sc': 'team-name', maxlength: '60' });
        const role = h('select', { class: 'sc-input sc-team-role', 'aria-label': 'สิทธิ์', 'data-sc': 'team-role' },
          h('option', { value: 'agent' }, ROLE.agent), h('option', { value: 'admin' }, ROLE.admin));
        const add = h('button', { type: 'submit', class: 'sc-btn sc-primary', 'data-sc': 'team-add' }, icon('plus'), 'เพิ่ม');
        const active = team.filter((m) => m.active).length;
        fill(box,
          h('form', { class: 'sc-team-add', onsubmit: (e) => {
            e.preventDefault();
            if (!name.value.trim()) { name.focus(); return; }
            run(add, async () => {
              const r = await app.api.post('/api/admin/team', { name: name.value.trim(), role: role.value });
              team.push(r.member);
              invite = { name: r.member.name, app_link: r.app_link, telegram_link: r.telegram_link, token: r.token, credentials: r.credentials };
              app.toast('เพิ่มคุณ' + r.member.name + ' แล้ว', 'ok');
              draw();
            });
          } }, name, role, add),
          inviteBox(),
          h('div', { class: 'sc-muted sc-small' }, 'ทีม ' + active + ' คน · แอดมินเห็นการตั้งค่าและค่าใช้จ่าย พนักงานดูแลลูกค้าได้ทุกอย่าง'),
          h('div', { class: 'sc-team-list' }, team.map(row)));
      };

      load().catch((err) => {
        if (err.status === 404 || err.status === 403) box.closest('.sc-card')?.remove();
        else fill(box, h('div', { class: 'sc-muted sc-small' }, err.message));
      });
      return section('ทีม (แอดมิน)', null, box);
    }

    /** Admin: Claude tokens per day and what they cost, in baht. */
    usageSection() {
      const app = this.app;
      const box = h('div', { 'data-sc': 'usage' }, h('div', { class: 'sc-skel sc-skel-block' }));
      const n0 = (n) => Math.round(n || 0).toLocaleString('en-US');
      const baht = (n) => '฿' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const tile = (label, value, sub) => h('div', { class: 'sc-usage-tile' },
        h('div', { class: 'sc-muted sc-small' }, label), h('div', { class: 'sc-usage-num' }, value), sub ? h('div', { class: 'sc-muted sc-small' }, sub) : null);
      const draw = (u) => {
        const rate = h('input', { class: 'sc-input sc-num', type: 'number', min: '1', step: '0.01', value: u.usd_thb, 'aria-label': 'อัตราแลกเปลี่ยน บาทต่อดอลลาร์', 'data-sc': 'usage-rate' });
        const rows = u.days.map((d) => h('tr', null,
          h('td', null, d.day), h('td', { class: 'sc-num' }, n0(d.calls)), h('td', { class: 'sc-num' }, n0(d.total_tokens)),
          h('td', { class: 'sc-num' }, n0(d.input_tokens + d.cache_read_tokens + d.cache_write_tokens)), h('td', { class: 'sc-num' }, n0(d.output_tokens)),
          h('td', { class: 'sc-num' }, baht(d.cost_thb))));
        fill(box,
          h('div', { class: 'sc-usage-tiles' },
            tile('วันนี้', baht(u.today.cost_thb), n0(u.today.tokens) + ' tokens · ' + n0(u.today.calls) + ' ครั้ง'),
            tile('เดือนนี้', baht(u.month.cost_thb), n0(u.month.tokens) + ' tokens'),
            tile('คาดการณ์ 30 วัน', baht(u.forecast_30d.cost_thb), u.forecast_30d.based_on_days ? 'เฉลี่ยจาก ' + u.forecast_30d.based_on_days + ' วันที่มีการใช้' : 'ยังไม่มีข้อมูล')),
          u.days.length
            ? h('div', { class: 'sc-scroll' }, h('table', { class: 'sc-usage-table', 'data-sc': 'usage-days' },
              h('thead', null, h('tr', null, h('th', null, 'วันที่'), h('th', null, 'ครั้ง'), h('th', null, 'Tokens รวม'), h('th', null, 'อ่าน (in)'), h('th', null, 'เขียน (out)'), h('th', null, 'ค่าใช้จ่าย'))),
              h('tbody', null, rows)))
            : h('div', { class: 'sc-muted sc-small' }, 'ยังไม่มีการใช้ AI · ตัวเลขจะขึ้นเมื่อมีลูกค้าทักเข้ามา'),
          h('form', { class: 'sc-row-gap', onsubmit: async (e) => {
            e.preventDefault();
            try { const r = await app.api.put('/api/admin/usage-rate', { usd_thb: Number(rate.value) }); draw(r.usage); app.toast('อัปเดตอัตราแลกเปลี่ยนแล้ว', 'ok'); } catch (err) { app.toast(err.message, 'err'); }
          } }, h('label', { class: 'sc-small' }, '1 USD = ฿ '), rate, h('button', { type: 'submit', class: 'sc-btn sc-small' }, 'คำนวณใหม่')),
          h('details', { class: 'sc-small sc-muted' }, h('summary', null, 'ราคาที่ใช้คำนวณ และค่าใช้จ่ายอื่น'),
            h('ul', null,
              u.prices.map((p) => h('li', null, p.label + ': อ่าน $' + p.input + ' · เขียน $' + p.output + ' · cache อ่าน $' + p.cacheRead + ' ต่อ 1 ล้าน tokens')),
              h('li', null, 'ตัวเลขด้านบนเป็นค่า Claude อย่างเดียว คำนวณจาก tokens จริงของแต่ละครั้ง ใบแจ้งหนี้จริงดูที่ console.anthropic.com'),
              h('li', null, 'ค่าคงที่ที่ไม่รวมด้านบน: Supabase Pro $25/เดือน ต่อ org + compute ราว $10/เดือน ต่อ project · Vercel (Hobby ฟรี; ใช้เชิงธุรกิจควรเป็น Pro $20/เดือน) · Telegram ฟรี · LINE OA ตามแพ็กเกจ'))));
      };
      app.api.get('/api/admin/usage?days=30', { silentAuth: true })
        .then((r) => draw(r.usage))
        .catch((err) => {
          if (err.status === 404 || err.status === 403) box.closest('.sc-card')?.remove();
          else fill(box, h('div', { class: 'sc-muted sc-small' }, err.message));
        });
      return section('ค่าใช้จ่าย AI', null, box);
    }

    /** Admin: what customers ask, the answers waiting for approval, and where the copies go. */
    trainingSection() {
      const app = this.app;
      const box = h('div', { class: 'sc-stack', 'data-sc': 'training' }, h('div', { class: 'sc-skel sc-skel-block' }));
      let filter = 'answered';
      // Which fold-outs are open, so saving or approving does not close what the admin is reading.
      const open = { popular: false, settings: false };
      const fold = (key, sc, title, ...body) => h('details', {
        class: 'sc-small', 'data-sc': sc, open: open[key], ontoggle: (e) => { open[key] = e.currentTarget.open; },
      }, h('summary', null, title), body);
      const pill = (status) => h('span', { class: 'sc-tag sc-topic-' + status }, TOPIC_STATUS[status] || status);
      const load = () => app.api.get('/api/admin/training?limit=30' + (filter ? '&status=' + filter : ''), { silentAuth: true }).then(draw);
      const review = async (id, body, okMsg) => {
        try { await app.api.patch('/api/admin/training/' + id, body); app.toast(okMsg, 'ok'); await load(); } catch (err) { app.toast(err.message, 'err'); }
      };
      const draw = (r) => {
        const c = r.counts || {};
        const tab = (id, label) => h('button', {
          type: 'button', class: 'sc-tab' + (filter === id ? ' sc-on' : ''), 'aria-pressed': filter === id ? 'true' : 'false', 'data-topic-filter': id || 'all',
          onclick: () => { filter = id; load().catch((err) => app.toast(err.message, 'err')); },
        }, label, id ? h('span', { class: 'sc-count' }, c[id] || 0) : null);
        const rows = (r.topics || []).map((t) => {
          const answer = h('textarea', { class: 'sc-input', rows: '2', value: t.answer || '', placeholder: 'คำตอบมาตรฐาน', 'aria-label': 'คำตอบของ: ' + t.question });
          const editable = t.status === 'answered' || t.status === 'waiting' || t.status === 'ai_drafted' || t.status === 'rejected';
          return h('div', { class: 'sc-topic', 'data-topic-id': t.id },
            h('div', { class: 'sc-row-gap' }, pill(t.status), t.topic ? h('span', { class: 'sc-muted sc-small' }, t.topic) : null,
              h('span', { class: 'sc-muted sc-small' }, fmtDateTime(t.created_at))),
            h('div', { class: 'sc-topic-q' }, t.question),
            t.reason ? h('div', { class: 'sc-muted sc-small' }, 'AI ไม่ตอบเพราะ: ' + (HANDOFF_REASON[t.reason] || t.reason)) : null,
            editable ? answer : h('div', { class: 'sc-bubble' }, t.answer || '—'),
            t.answered_by ? h('div', { class: 'sc-muted sc-small' }, 'ตอบโดย ' + t.answered_by + (t.approved_by ? ' · อนุมัติโดย ' + t.approved_by : '')) : null,
            h('div', { class: 'sc-row-gap' },
              editable ? h('button', { type: 'button', class: 'sc-btn sc-small sc-primary', 'data-sc': 'topic-approve', onclick: () => review(t.id, { status: 'approved', answer: answer.value }, 'อนุมัติแล้ว AI จะใช้คำตอบนี้ร่างในครั้งถัดไป') }, 'อนุมัติเป็นคำตอบมาตรฐาน') : null,
              t.status === 'approved' ? h('button', { type: 'button', class: 'sc-btn sc-small', onclick: () => review(t.id, { status: 'answered' }, 'ยกเลิกการอนุมัติแล้ว') }, 'ยกเลิกอนุมัติ') : null,
              t.status !== 'rejected' && t.status !== 'approved' ? h('button', { type: 'button', class: 'sc-btn sc-small sc-ghost', onclick: () => review(t.id, { status: 'rejected' }, 'ตั้งเป็นไม่ใช้แล้ว') }, 'ไม่ใช้') : null));
        });
        const popular = (r.popular || []).slice(0, 10);
        const st = r.settings || {};
        const sheets = h('input', { class: 'sc-input', type: 'url', value: st.sheets_url || '', placeholder: 'https://script.google.com/macros/s/…/exec', 'data-sc': 'training-sheets', autocomplete: 'off' });
        const lark = h('input', { class: 'sc-input', type: 'url', value: st.lark_url || '', placeholder: 'https://…larksuite.com/base/automation/webhook/…', 'data-sc': 'training-lark', autocomplete: 'off' });
        const remind = h('input', { class: 'sc-input sc-num', type: 'number', min: '1', max: '1440', value: st.remind_minutes || 10, 'data-sc': 'training-remind' });
        fill(box,
          h('div', { class: 'sc-muted sc-small' }, 'เรื่องที่ AI ตอบไม่ได้ถูกส่งให้แอดมิน Takeover และจดไว้ที่นี่พร้อมคำตอบจริงของแอดมิน คำตอบที่อนุมัติแล้ว AI ใช้ร่างเองได้ในครั้งถัดไป'),
          h('div', { class: 'sc-tabs', role: 'group', 'aria-label': 'กรองสมุดฝึก' },
            tab('answered', 'รออนุมัติ'), tab('waiting', 'รอ Takeover'), tab('approved', 'อนุมัติแล้ว'), tab('ai_drafted', 'AI ร่างได้'), tab('', 'ทั้งหมด')),
          rows.length ? h('div', { class: 'sc-topics' }, rows) : h('div', { class: 'sc-muted sc-small', 'data-sc': 'training-empty' }, 'ยังไม่มีรายการในกลุ่มนี้'),
          fold('popular', 'training-popular', 'คำถามยอดนิยม 30 วัน',
            popular.length
              ? h('div', { class: 'sc-scroll' }, h('table', { class: 'sc-usage-table' },
                h('thead', null, h('tr', null, h('th', null, 'หัวข้อ'), h('th', null, 'ถาม (ครั้ง)'), h('th', null, 'ส่งให้คน'), h('th', null, 'ตัวอย่างคำถาม'))),
                h('tbody', null, popular.map((p) => h('tr', null, h('td', null, p.topic), h('td', { class: 'sc-num' }, p.asked), h('td', { class: 'sc-num' }, p.handed_off), h('td', null, p.example))))))
              : h('div', { class: 'sc-muted' }, 'ยังไม่มีคำถามที่ถูกจด')),
          fold('settings', 'training-settings', 'สำเนาไป Google Sheets / Lark และการเตือนซ้ำ',
            h('form', { class: 'sc-stack', onsubmit: async (e) => {
              e.preventDefault();
              try {
                await app.api.put('/api/admin/training/settings', { sheets_url: sheets.value.trim(), lark_url: lark.value.trim(), remind_minutes: Number(remind.value) });
                app.toast('บันทึกแล้ว ระบบกำลังส่งรายการที่มีอยู่ไปยังสำเนา', 'ok');
                await load();
              } catch (err) { app.toast(err.message, 'err'); }
            } },
              h('div', { class: 'sc-muted' }, 'ส่งข้อความจากแอปเดือนนี้ ' + (r.line_sent_month || 0) + ' ข้อความ (นับโควตา LINE OA)'),
              h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'ลิงก์ Web app ของ Google Sheets (Apps Script)'), sheets),
              h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'ลิงก์ Webhook ของ Lark Base'), lark),
              h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'เตือนซ้ำเมื่อไม่มีคนรับเรื่องภายใน (นาที)'), remind),
              st.sync_key ? h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, 'รหัสสำหรับใส่ในสคริปต์ของ Sheet (ใช้ส่งผลอนุมัติกลับมา)'),
                h('input', { class: 'sc-input', type: 'text', readOnly: true, value: st.sync_key, 'data-sc': 'training-key', onfocus: (e) => e.currentTarget.select() })) : null,
              h('div', null, h('button', { type: 'submit', class: 'sc-btn sc-small sc-primary', 'data-sc': 'training-save' }, 'บันทึก')))));
      };
      load().catch((err) => {
        if (err.status === 404 || err.status === 403) box.closest('.sc-card')?.remove();
        else fill(box, h('div', { class: 'sc-muted sc-small' }, err.message));
      });
      return section('สมุดฝึก AI (แอดมิน)', { sc: 'training-card' }, box);
    }

    /** Admin: paste the LINE and Claude keys here instead of the Supabase dashboard. */
    connectSection() {
      const app = this.app;
      const box = h('div', { 'data-sc': 'connect' }, h('div', { class: 'sc-skel sc-skel-block' }));
      const FIELDS = [
        { field: 'line_channel_secret', name: 'SIDECAR_LINE_CHANNEL_SECRET', label: 'LINE Channel secret',
          hint: 'LINE Developers → channel ของ OA → Basic settings → Channel secret (32 ตัว)' },
        { field: 'line_channel_access_token', name: 'SIDECAR_LINE_CHANNEL_ACCESS_TOKEN', label: 'LINE Channel access token',
          hint: 'channel เดียวกัน → แท็บ Messaging API → ล่างสุด Channel access token → Issue' },
        { field: 'anthropic_api_key', name: 'ANTHROPIC_API_KEY', label: 'Claude API key',
          hint: 'console.anthropic.com → API keys → Create key (ขึ้นต้นด้วย sk-ant-)' },
        { field: 'telegram_bot_token', name: 'SIDECAR_TELEGRAM_BOT_TOKEN', label: 'Telegram bot token (แจ้งเตือนฟรี)', optional: true,
          hint: 'Telegram → @BotFather → /mybots → เลือกบอท → API Token' },
      ].concat(CONFIG.channels.includes('messenger') ? [
        { field: 'fb_page_token', name: 'SIDECAR_FB_PAGE_TOKEN', label: 'Facebook Page access token', optional: true, group: 'facebook',
          hint: 'Meta for Developers → แอปของคุณ → Messenger → Generate access tokens → เลือกเพจ → Generate' },
        { field: 'fb_app_secret', name: 'SIDECAR_FB_APP_SECRET', label: 'Meta App secret', optional: true, group: 'facebook',
          hint: 'แอปเดียวกัน → App settings → Basic → App secret (32 ตัว)' },
      ] : []);
      const LINKS = {
        line_channel_secret: 'https://developers.line.biz/console/',
        line_channel_access_token: 'https://developers.line.biz/console/',
        anthropic_api_key: 'https://console.anthropic.com/settings/keys',
        telegram_bot_token: 'https://t.me/BotFather',
        fb_page_token: 'https://developers.facebook.com/apps/',
        fb_app_secret: 'https://developers.facebook.com/apps/',
      };
      // What Meta asks for when the webhook is entered in the app dashboard.
      const facebookBox = (m) => {
        if (!m || !CONFIG.channels.includes('messenger')) return null;
        const copyField = (label, value, sc) => h('label', { class: 'sc-field' }, h('span', { class: 'sc-label' }, label),
          h('input', { class: 'sc-input', type: 'text', readOnly: true, value, 'data-sc': sc, onfocus: (e) => e.currentTarget.select() }));
        return h('div', { class: 'sc-stack sc-fbbox', 'data-sc': 'connect-facebook' },
          h('div', { class: 'sc-label' }, 'Facebook Page (Messenger)'),
          h('div', { class: m.connected ? 'sc-alert-on' : 'sc-muted sc-small', 'data-sc': m.connected ? 'facebook-on' : 'facebook-off' },
            m.connected ? [icon('check'), h('span', null, 'เชื่อมเพจแล้ว' + (m.page_name ? ' · ' + m.page_name : ''))]
              : 'ยังไม่ได้เชื่อม: วาง Page access token และ App secret ด้านล่าง แล้วใส่ 2 ค่านี้ในหน้า Webhooks ของแอป Meta (Subscribe: messages, message_echoes)'),
          copyField('Callback URL (ใส่ในแอป Meta)', String(app.api.getConfig().baseUrl || '').replace(/\/+$/, '') + (m.webhook_path || '/webhook/messenger'), 'facebook-webhook'),
          copyField('Verify token (ใส่ในแอป Meta)', m.verify_token || '', 'facebook-verify'));
      };
      const draw = (r) => {
        const set = r.secrets || {};
        const done = FIELDS.every((f) => f.optional || set[f.name]);
        const inputs = {};
        const row = (f) => {
          inputs[f.field] = h('input', { class: 'sc-input', type: 'password', autocomplete: 'off', spellcheck: 'false',
            placeholder: set[f.name] ? 'ตั้งไว้แล้ว · วางค่าใหม่เพื่อเปลี่ยน' : 'วางค่าที่นี่', 'data-sc': 'connect-' + f.field });
          return h('label', { class: 'sc-field' },
            h('span', { class: 'sc-label' }, set[f.name] ? '✅ ' : '⬜ ', f.label),
            inputs[f.field],
            h('span', { class: 'sc-muted sc-small' }, f.hint, ' · ', h('a', { href: LINKS[f.field], target: '_blank', rel: 'noopener' }, 'เปิดหน้านั้น')));
        };
        const rows = [FIELDS.filter((f) => !f.group).map(row), facebookBox(r.messenger), FIELDS.filter((f) => f.group).map(row)];
        const save = h('button', { type: 'submit', class: 'sc-btn sc-primary', 'data-sc': 'connect-save' }, 'บันทึกและตรวจสอบ');
        fill(box,
          h('div', { class: done ? 'sc-alert-on' : 'sc-muted sc-small', 'data-sc': done ? 'connect-done' : 'connect-todo' },
            done ? [icon('check'), h('span', null, 'ระบบพร้อมรับข้อความลูกค้า' + (r.oa_basic_id ? ' จาก ' + r.oa_basic_id : '') + (r.telegram_bot ? ' · บอท @' + r.telegram_bot : ''))]
              : 'วางค่าที่ยังขาด แล้วกดบันทึก ระบบตรวจกับ LINE ให้ก่อนเก็บ ค่าถูกเก็บแบบเข้ารหัสและไม่แสดงกลับมาอีก'),
          h('form', { class: 'sc-stack', onsubmit: async (e) => {
            e.preventDefault();
            const body = {};
            for (const f of FIELDS) { const v = inputs[f.field].value.trim(); if (v) body[f.field] = v; }
            if (!Object.keys(body).length) { app.toast('ยังไม่ได้วางค่า', 'err'); return; }
            save.disabled = true;
            try {
              const res = await app.api.put('/api/admin/secrets', body);
              app.toast('บันทึกแล้ว' + (res.oa_basic_id ? ' · เชื่อม OA ' + res.oa_basic_id + ' สำเร็จ' : '') + (res.telegram_bot ? ' · เชื่อมบอท @' + res.telegram_bot + ' สำเร็จ' : ''), 'ok');
              draw(res);
            } catch (err) {
              app.toast(err.message, 'err');
              save.disabled = false;
            }
          } }, rows, h('div', null, save)));
      };
      app.api.get('/api/admin/secrets', { silentAuth: true })
        .then(draw)
        .catch((err) => {
          if (err.status === 503 || err.status === 404) box.closest('.sc-card')?.remove();
          else fill(box, h('div', { class: 'sc-muted sc-small' }, err.message));
        });
      return section('เชื่อมระบบ (แอดมิน)', null, box);
    }

    /** Alerts in the staff member's own Telegram chat with the shop's bot: free, no LINE quota. */
    alertsSection() {
      const app = this.app;
      const box = h('div', { 'data-sc': 'alerts' });
      const stopPoll = () => { clearInterval(this.alertPoll); this.alertPoll = null; };
      const run = async (btn, fn) => {
        btn.disabled = true;
        try { await fn(); } catch (err) { app.toast(err.message, 'err'); }
        btn.disabled = false;
      };
      const draw = () => {
        const linked = !!(app.me && app.me.telegram_linked);
        if (linked) stopPoll();
        fill(box, linked
          ? [
            h('div', { class: 'sc-alert-on', 'data-sc': 'alerts-on' }, icon('check'), h('span', null, 'เปิดอยู่: ลูกค้าใหม่ สลิป และนัดติดตาม จะแจ้งใน Telegram ของคุณ')),
            h('div', { class: 'sc-row-gap' },
              h('button', { type: 'button', class: 'sc-btn sc-small', 'data-sc': 'alerts-test', onclick: (e) => run(e.currentTarget, async () => {
                await app.api.post('/api/staff/notify-test', {});
                app.toast('ส่งข้อความทดสอบแล้ว ดูใน Telegram ได้เลย', 'ok');
              }) }, 'ส่งทดสอบ'),
              h('button', { type: 'button', class: 'sc-btn sc-small sc-ghost', 'data-sc': 'alerts-off', onclick: (e) => run(e.currentTarget, async () => {
                await app.api.del('/api/staff/telegram');
                app.me.telegram_linked = false;
                draw();
              }) }, 'ปิดการแจ้งเตือน')),
          ]
          : [
            h('div', { class: 'sc-muted sc-small' }, 'รับแจ้งเตือนเมื่อมีลูกค้าใหม่ ลูกค้าส่งสลิป หรือถึงเวลาติดตาม ผ่านบอท Telegram ของร้าน ฟรี ไม่ใช้โควตาข้อความ LINE'),
            h('div', null, h('button', { type: 'button', class: 'sc-btn sc-primary', 'data-sc': 'alerts-start', onclick: (e) => run(e.currentTarget, start) }, 'เชื่อม Telegram')),
          ]);
      };
      const start = async () => {
        const r = await app.api.post('/api/staff/telegram-code', {});
        const until = new Date(r.expires_at);
        fill(box,
          h('div', { class: 'sc-alert-code', 'data-sc': 'alerts-code' },
            h('div', { class: 'sc-muted sc-small' }, 'กดปุ่มด้านล่าง แล้วกด Start ใน Telegram (@' + r.bot + ')'),
            h('div', null, h('a', { class: 'sc-btn sc-primary', href: r.link, target: '_blank', rel: 'noopener', 'data-sc': 'alerts-open' }, 'เปิด Telegram แล้วกด Start')),
            h('div', { class: 'sc-muted sc-small' }, 'ลิงก์ใช้ได้ครั้งเดียว ถึง ' + until.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น. · หน้านี้จะเปลี่ยนเองเมื่อเชื่อมสำเร็จ')));
        stopPoll();
        this.alertPoll = setInterval(async () => {
          if (!box.isConnected || Date.now() > until.getTime()) { stopPoll(); if (box.isConnected) draw(); return; }
          try {
            const me = await app.api.get('/api/me');
            if (me.staff && me.staff.telegram_linked) {
              app.me = me.staff;
              draw();
              app.toast('เชื่อม Telegram แล้ว', 'ok');
            }
          } catch (_) { /* try again on the next tick */ }
        }, 3000);
      };
      draw();
      return section('แจ้งเตือนผ่าน Telegram', null, box);
    }
    async linkLine(btn) {
      btn.disabled = true;
      try {
        await this.app.host.linkLine();
        this.app.toast('ผูกบัญชี LINE แล้ว ครั้งหน้าเปิดจาก LINE ได้เลย', 'ok');
      } catch (err) {
        this.app.toast('ผูกบัญชี LINE ไม่สำเร็จ: ' + err.message, 'err');
      }
      btn.disabled = false;
    }
  }

  // ================================================================== app shell
  class App {
    constructor(root, opts) {
      this.root = root;
      this.api = opts.api;
      this.mode = opts.mode === 'inbox' ? 'inbox' : 'panel';
      this.host = opts.host || {};
      this.me = null;
      this.stack = [];
      this.chat = null;
      this.dueCount = 0;
      this.dueTimer = null;
      this.configOpen = false;
      this.staffList = null;
    }

    start() {
      this.root.classList.add('sc-root', 'sc-mode-' + this.mode);
      this.root.replaceChildren();
      this.topbar = h('header', { class: 'sc-topbar' });
      this.main = h('main', { class: 'sc-main' });
      this.toasts = h('div', { class: 'sc-toasts', 'aria-live': 'polite' });
      this.root.append(this.topbar, this.main, this.toasts);
      this.api.onUnauthorized = (err) => this.showConfig(err && err.message);
      // A theme can name the colour of the browser chrome around the page (mobile address bar).
      const chrome = getComputedStyle(this.root).getPropertyValue('--chrome-color').trim();
      const meta = chrome && document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', chrome);
      this.renderTopbar();
      if (!this.api.isConfigured()) this.showConfig();
      else this.boot();
    }

    async boot() {
      fill(this.main, skeleton());
      try {
        const r = await this.api.get('/api/me');
        this.me = r.staff;
        await this.loadConfig();
        this.afterBoot();
      } catch (err) {
        if (err.status === 401) return; // config screen already shown by the hook
        fill(this.main, h('div', { class: 'sc-view' }, errorState(err, () => this.boot()),
          h('div', { style: 'text-align:center' }, h('button', { type: 'button', class: 'sc-btn sc-small sc-ghost', onclick: () => this.showConfig() }, 'ตั้งค่าการเชื่อมต่อ'))));
      }
    }

    /** The deployment's profile. A server without the route keeps the built-in retail profile. */
    async loadConfig() {
      try {
        const r = await this.api.get('/api/config', { silentAuth: true });
        setConfig(r.config);
      } catch (_) {
        setConfig(null);
      }
    }

    async loadStaff() {
      try {
        const r = await this.api.get('/api/staff');
        this.staffList = r.staff || [];
        const v = this.top();
        const lv = v && v.leadView;
        if (lv) lv.renderHead();
      } catch (_) { this.staffList = null; /* the picker falls back to a "claim" button */ }
    }

    afterBoot() {
      this.configOpen = false;
      this.clearStack();
      this.loadStaff();
      if (this.mode === 'inbox') {
        this.home = new InboxView(this, {});
      } else {
        this.home = new ChatView(this);
        if (this.chat) this.home.setChat(this.chat);
        this.pollDue();
        clearInterval(this.dueTimer);
        this.dueTimer = setInterval(() => { if (document.visibilityState === 'visible') this.pollDue(); }, DUE_POLL_MS);
      }
      this.stack = [this.home];
      this.renderTopbar();
      // A link from a LINE alert opens that lead straight away (staff.html?lead=<id>).
      const startLead = Number(this.host.startLeadId);
      if (this.mode === 'inbox' && Number.isInteger(startLead) && startLead > 0) {
        this.host.startLeadId = null;
        this.openLead(startLead);
      }
      this.renderTop();
    }

    // ---- navigation
    top() { return this.stack[this.stack.length - 1]; }
    clearStack() {
      for (const v of this.stack) { if (v.onHide) v.onHide(); if (v.destroy) v.destroy(); }
      this.stack = [];
    }
    renderTop() {
      const v = this.top();
      fill(this.main, v ? v.el : '');
      this.main.scrollTop = (v && v._scroll) || 0;
      if (v && v.onShow) v.onShow();
    }
    push(view) {
      const cur = this.top();
      if (cur) { cur._scroll = this.main.scrollTop; if (cur.onHide) cur.onHide(); }
      this.stack.push(view);
      this.renderTop();
    }
    back() {
      if (this.stack.length <= 1) return;
      const v = this.stack.pop();
      if (v.onHide) v.onHide();
      if (v.destroy) v.destroy();
      this.renderTop();
    }
    popToHome() {
      while (this.stack.length > 1) {
        const v = this.stack.pop();
        if (v.onHide) v.onHide();
        if (v.destroy) v.destroy();
      }
      this.renderTop();
    }
    openLead(id) { this.push(new LeadPage(this, id)); }
    openInbox(tab) { this.push(new InboxView(this, { tab, back: true })); }
    openSettings() { if (!(this.top() instanceof SettingsView)) this.push(new SettingsView(this)); }

    showConfig(message) {
      if (this.configOpen) return;
      this.configOpen = true;
      clearInterval(this.dueTimer);
      this.clearStack();
      const v = new ConfigView(this, message);
      this.stack = [v];
      this.renderTopbar();
      this.renderTop();
    }

    // ---- top bar
    renderTopbar() {
      // A theme can pin the top bar's logo: "dark" (light logo on a dark bar) or "light"
      // (the coloured logo on a light bar), whatever the colour scheme.
      const pinned = getComputedStyle(this.root).getPropertyValue('--topbar-logo').trim();
      const brand = h('div', { class: 'sc-brand', 'data-sc': 'brand' },
        brandLogo('mark', pinned === 'dark' || pinned === 'light' ? pinned : 'auto', 'sc-brand-mark'),
        h('b', null, BRAND.name), h('span', null, this.me ? this.me.name : ''));
      const kids = [brand];
      if (this.me && !this.configOpen) {
        if (this.mode === 'panel') {
          const due = iconBtn('clock', 'ลูกค้าที่ต้องตาม', () => this.openInbox('due'));
          due.dataset.sc = 'open-due';
          if (this.dueCount > 0) due.append(h('span', { class: 'sc-badge', 'data-sc': 'due-badge' }, this.dueCount > 99 ? '99+' : this.dueCount));
          const all = iconBtn('list', 'ลูกค้าทั้งหมด', () => this.openInbox('all'));
          all.dataset.sc = 'open-inbox';
          kids.push(due, all);
        }
        const gear = iconBtn('gear', 'ตั้งค่า', () => this.openSettings());
        gear.dataset.sc = 'open-settings';
        kids.push(gear);
      }
      fill(this.topbar, ...kids);
    }
    setDueCount(n) {
      if (n === this.dueCount) return;
      this.dueCount = n;
      this.renderTopbar();
    }
    async pollDue() {
      try {
        const r = await this.api.get('/api/leads?due=1&limit=1');
        this.setDueCount(Number(r.due_count) || 0);
      } catch (_) { /* badge is best-effort */ }
    }
    notifyChanged() { if (this.mode === 'panel') this.pollDue(); }

    // ---- chat from the host page (panel mode)
    setChat(chatId, name) {
      this.chat = chatId ? { chatId: String(chatId), name: name ? String(name) : '' } : null;
      if (this.mode !== 'panel' || !(this.home instanceof ChatView) || this.configOpen) return;
      const changed = !this.home.chat || !this.chat || this.home.chat.chatId !== this.chat.chatId;
      if (changed && this.stack.length > 1) this.popToHome();
      this.home.setChat(this.chat);
    }

    // ---- feedback
    toast(text, kind) {
      const el = h('div', { class: 'sc-toast' + (kind ? ' sc-' + kind : ''), role: kind === 'err' ? 'alert' : 'status', 'data-sc': 'toast' }, text);
      fill(this.toasts, el); // one at a time, so feedback never piles up over the controls
      setTimeout(() => el.remove(), kind === 'err' ? 5000 : 2600);
    }
    overlayOpen() { return !!this.root.querySelector('.sc-lightbox, .sc-modal-back'); }
    confirm(o) {
      return new Promise((resolve) => {
        const done = (v) => { document.removeEventListener('keydown', onKey, true); back.remove(); resolve(v); };
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(false); } };
        const okBtn = h('button', { type: 'button', class: 'sc-btn ' + (o.danger ? 'sc-danger' : 'sc-primary'), 'data-sc': 'confirm-ok', onclick: () => done(true) }, o.confirmLabel || 'ยืนยัน');
        const back = h('div', { class: 'sc-modal-back', 'data-sc': 'confirm', onclick: (e) => { if (e.target === back) done(false); } },
          h('div', { class: 'sc-modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': o.title },
            h('h3', null, o.title),
            o.body ? h('p', null, o.body) : null,
            h('div', { class: 'sc-modal-actions' },
              h('button', { type: 'button', class: 'sc-btn', 'data-sc': 'confirm-cancel', onclick: () => done(false) }, 'ยังก่อน'),
              okBtn)));
        document.addEventListener('keydown', onKey, true);
        this.root.append(back);
        okBtn.focus();
      });
    }
    async copy(text) {
      const fn = this.host.copy || copyText;
      let ok = false;
      try { ok = await fn(text); } catch (_) { ok = false; }
      this.toast(ok ? 'คัดลอกแล้ว' : 'คัดลอกไม่สำเร็จ ลองเลือกข้อความแล้วคัดลอกเอง', ok ? 'ok' : 'err');
      return ok;
    }
    async insertOrCopy(text) {
      let ok = false;
      if (this.host.insertText) {
        try { ok = !!(await this.host.insertText(text)); } catch (_) { ok = false; }
      }
      if (ok) { this.toast('ใส่ในช่องแชทแล้ว — ตรวจข้อความแล้วกดส่ง', 'ok'); return; }
      const fn = this.host.copy || copyText;
      let copied = false;
      try { copied = await fn(text); } catch (_) { copied = false; }
      this.toast(copied ? 'ใส่ในช่องแชทไม่ได้ — คัดลอกให้แล้ว กดวางในแชทได้เลย' : 'ใส่ในช่องแชทและคัดลอกไม่สำเร็จ', copied ? '' : 'err');
    }

    destroy() {
      clearInterval(this.dueTimer);
      this.clearStack();
      this.root.replaceChildren();
    }
  }

  function mount(rootEl, opts) {
    if (!rootEl || !opts || !opts.api) throw new Error('SidecarUI.mount(rootEl, { api, mode, host })');
    const app = new App(rootEl, opts);
    app.start();
    return {
      setChat: (chatId, name) => app.setChat(chatId, name),
      refresh: () => { const v = app.top(); if (v && v.refresh) v.refresh(); },
      reconnect: () => { app.configOpen = false; app.boot(); },
      destroy: () => app.destroy(),
    };
  }

  global.SidecarUI = {
    mount, createApi, ApiError, localStore, copyText, calcTotals,
    brand: BRAND, brandLogo,
    STAGES: RETAIL_CONFIG.stages.map((s) => ({ id: s.key, label: s.label })),
  };
})(typeof window !== 'undefined' ? window : globalThis);
