// Contrast check: every visible text element on the main staff screens, in light and
// dark, for the default and the Globallink theme, must meet WCAG AA (4.5:1, 3:1 for
// large text). Exits non-zero on any failure. Screenshots go to extension/dev/shots-contrast.
//
//   npm run test:contrast
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8798, BASE = `http://localhost:${PORT}`, OUT = path.join(ROOT, 'extension/dev/shots-contrast');
mkdirSync(OUT, { recursive: true });
spawnSync(process.execPath, ['scripts/build-brand.mjs', 'globallink'], { cwd: ROOT, env: { ...process.env, BRAND_API_URL: '' } });
const srv = spawn(process.execPath, ['dev/server.ts'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), PROFILE: 'real_estate' }, stdio: ['ignore', 'pipe', 'pipe'] });
const wait = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await new Promise((r) => setTimeout(r, 150)); } throw new Error('timeout'); };

function audit() {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const blend = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  function bgOf(el) {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== 'none' && /gradient/.test(cs.backgroundImage)) {
        // Gradient layers sit on the element's own background colour (or white): blend each
        // stop onto it. Stops that are (nearly) transparent are glows and sheens, not the fill.
        const own = parse(cs.backgroundColor);
        const base = own && own.a >= 0.99 ? own : { r: 255, g: 255, b: 255, a: 1 };
        let stops = [...cs.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map((m) => parse(m[0])).filter(Boolean);
        // linear-gradient(c, c) padding-box, <border gradient>: only the solid first layer is behind the text.
        const solid = stops.length >= 2 && JSON.stringify(stops[0]) === JSON.stringify(stops[1]);
        stops = (solid ? [stops[0]] : stops).filter((c) => c.a > 0.3);
        const cols = solid ? stops.map((c) => blend(c, base)) : [base, ...stops.map((c) => blend(c, base))];
        stack.push({ grad: cols });
        break;
      }
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { stack.push(c); if (c.a >= 0.99) break; }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    const last = stack[stack.length - 1];
    let worst = null;
    const candidates = last && last.grad ? last.grad.map((g) => ({ ...g, a: 1 })) : [base];
    return candidates.map((b0) => { let b = b0; for (let i = stack.length - (last && last.grad ? 2 : 1); i >= 0; i--) if (!stack[i].grad) b = blend(stack[i], b); return b; });
  }
  const out = [];
  const seen = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (!el.getClientRects().length) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
    const ph = (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && !el.value ? el.getAttribute('placeholder') : null;
    if (!own && !ph) continue;
    const cs = getComputedStyle(el, ph ? '::placeholder' : null);
    if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    let fg = parse(cs.color); if (!fg) continue;
    let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    const bgs = bgOf(el);
    const size = parseFloat(cs.fontSize), weight = Number(cs.fontWeight) || 400;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    let ratio = 99;
    for (const bg of bgs) {
      const f = blend({ ...fg, a: fg.a * op }, bg);
      const L1 = lum(f), L2 = lum(bg);
      ratio = Math.min(ratio, (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05));
    }
    const need = large ? 3 : 4.5;
    if (ratio < need) {
      const sel = el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '') + (el.dataset.sc ? `[data-sc=${el.dataset.sc}]` : '') + (ph ? '::placeholder' : '');
      const key = sel + '|' + cs.color;
      if (seen.has(key)) continue; seen.add(key);
      out.push({ ratio: Math.round(ratio * 100) / 100, need, sel, color: cs.color, text: (ph || own).slice(0, 40) });
    }
  }
  return out.sort((a, b) => a.ratio - b.ratio);
}

const report = {};
try {
  await wait(async () => (await fetch(BASE + '/health')).ok);
  const b = await chromium.launch();
  for (const theme of ['default', 'globallink']) for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'th-TH', colorScheme: scheme });
    await ctx.addInitScript((o) => { localStorage.setItem('sidecarApiUrl', JSON.stringify(o)); localStorage.setItem('sidecarToken', JSON.stringify('dev-staff-token')); }, BASE);
    if (theme === 'globallink') {
      await ctx.route(/\/extension\/(brand\.js|brand\/.*)$/, (route) => {
        const rel = new URL(route.request().url()).pathname.replace(/^\/extension\//, '');
        const file = path.join(ROOT, 'dist/globallink/extension', rel);
        if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
        const ext = path.extname(file);
        route.fulfill({ body: readFileSync(file), contentType: { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' }[ext] || 'application/octet-stream' });
      });
    }
    const p = await ctx.newPage();
    const key = theme + '/' + scheme;
    report[key] = {};
    const shot = async (name) => { report[key][name] = await p.evaluate(audit); await p.screenshot({ path: `${OUT}/${theme}-${scheme}-${name}.png` }); };
    await p.goto(BASE + '/staff.html');
    await p.locator('[data-sc="inbox-list"] .sc-row').first().waitFor();
    await p.waitForTimeout(300);
    await shot('inbox');
    await p.locator('[data-sc="inbox-list"] .sc-row').nth(1).click();
    await p.locator('[data-sc="lead-page"] [data-sc="lead-name"]').waitFor();
    await p.waitForTimeout(400);
    await shot('lead');
    for (const tab of ['order', 'notes', 'album']) {
      await p.locator(`[data-sc="lead-page"] [data-tab-view="${tab}"]`).click();
      await p.waitForTimeout(250);
      await shot(tab);
    }
    await p.locator('[aria-label="ตั้งค่า"]').first().click();
    await p.waitForTimeout(600);
    await shot('settings');
    await ctx.close();
  }
  await b.close();
} finally { srv.kill(); }
let failures = 0;
for (const [k, screens] of Object.entries(report)) {
  const all = Object.entries(screens).flatMap(([s, list]) => list.map((x) => ({ ...x, s })));
  const uniq = new Map(); for (const x of all) { const kk = x.sel + x.color; if (!uniq.has(kk) || uniq.get(kk).ratio > x.ratio) uniq.set(kk, x); }
  failures += uniq.size;
  console.log(`== ${k}: ${uniq.size} failing styles`);
  for (const x of [...uniq.values()].sort((a, b) => a.ratio - b.ratio).slice(0, 40)) console.log(`${String(x.ratio).padEnd(5)} <${x.need} ${x.s.padEnd(8)} ${x.color.padEnd(22)} ${x.sel.slice(0, 60)} «${x.text}»`);
}
console.log(failures ? `CONTRAST FAILED — ${failures} styles below WCAG AA` : 'CONTRAST OK — every text style meets WCAG AA in 4 theme/scheme pairs × 6 screens');
process.exit(failures ? 1 : 0);
