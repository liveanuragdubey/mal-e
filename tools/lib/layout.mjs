// lib/layout.mjs: phone layout checks that run inside the page (Chromium and WebKit).
//
//   const sa = await emulateSafeArea(page, DEVICES.iphone.safe)   // before the screenshot
//   const res = await checkLayout(page, { tapMin: 44, safe: sa.applied ? DEVICES.iphone.safe : null })
//   res.faults / res.warnings: [{ kind, msg, sel, text, rect, other? }]
//
// Faults (fail --check):
//   overlap          two tappable things overlap (neither inside the other, neither fixed)
//   covered          a tappable thing cannot be hit even when scrolled into view: something sits on top
//   small-tap        a tap target under tapMin px (44) in width or height
//   sideways-scroll  the page scrolls sideways; offenders are the outermost elements past the edge
//   text-clipped     text cut by a box with overflow hidden/clip
//   under-notch      text or a control in the top (or side) safe area when viewport-fit=cover is set
//   under-home-bar   text or a control in the bottom safe area when viewport-fit=cover is set
// Warnings (reported, never fail):
//   text-truncated   clipped on purpose with an ellipsis or line clamp
//   small-inline-link a link inside a sentence under tapMin (allowed by WCAG 2.5.8)
//   cut-off          content past the right edge while sideways scroll is switched off
//   input-zoom       an input with font-size under 16 px (iPhone zooms in on focus)
// Opt-outs on an element (or an ancestor): data-layout-ok (all checks), data-tap-ok, data-clip-ok.

// Playwright cannot emulate iOS safe areas: env(safe-area-inset-*) is always 0. When the page sets
// viewport-fit=cover, this rewrites env(safe-area-inset-*) in its same-origin CSS to the device's
// numbers, so the screenshot and the checks see what an iPhone shows.
export async function emulateSafeArea(page, insets) {
  return page.evaluate((ins) => {
    const meta = [...document.querySelectorAll('meta[name="viewport"]')].map((m) => m.content).join(',');
    const cover = /viewport-fit\s*=\s*cover/i.test(meta);
    const any = ins && (ins.top || ins.right || ins.bottom || ins.left);
    const out = { cover, applied: false, rules: 0, unreadableSheets: 0 };
    if (!cover || !any) return out;
    const swap = (txt) => {
      let res = '';
      let i = 0;
      const re = /env\(\s*safe-area-inset-(top|right|bottom|left)/g;
      let m;
      while ((m = re.exec(txt))) {
        res += txt.slice(i, m.index);
        // find the closing paren of env(...), allowing a nested fallback such as calc(...)
        let depth = 0; let j = m.index + 3;
        for (; j < txt.length; j++) {
          if (txt[j] === '(') depth++;
          else if (txt[j] === ')') { depth--; if (depth === 0) break; }
        }
        res += `${ins[m[1]] || 0}px`;
        i = j + 1;
        re.lastIndex = i;
      }
      return res + txt.slice(i);
    };
    const walk = (rules) => {
      for (const r of rules) {
        if (r.style && /safe-area-inset/.test(r.style.cssText)) { r.style.cssText = swap(r.style.cssText); out.rules++; }
        if (r.cssRules) walk(r.cssRules);
      }
    };
    for (const sh of document.styleSheets) {
      let rules;
      try { rules = sh.cssRules; } catch { out.unreadableSheets++; continue; }
      walk(rules);
    }
    for (const el of document.querySelectorAll('[style*="safe-area-inset"]')) { el.style.cssText = swap(el.style.cssText); out.rules++; }
    out.applied = true;
    return out;
  }, insets || null);
}

export async function checkLayout(page, opts = {}) {
  return page.evaluate(layoutProbe, { tapMin: 44, minOverlap: 2, mobile: true, safe: null, max: 30, ...opts });
}

// Draws outlines over the faults (red) and warnings (amber) for a picture, then removes them.
export async function drawFaults(page, result) {
  await page.evaluate((res) => {
    const box = document.createElement('div');
    box.id = '__vibe_faults';
    box.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none';
    const add = (r, color, label) => {
      if (!r) return;
      const d = document.createElement('div');
      d.style.cssText = `position:absolute;left:${r.x}px;top:${r.y}px;width:${Math.max(r.w, 2)}px;height:${Math.max(r.h, 2)}px;outline:3px solid ${color};background:${color}22;box-sizing:border-box`;
      const t = document.createElement('span');
      t.textContent = label;
      t.style.cssText = `position:absolute;left:0;top:-14px;font:bold 10px/12px system-ui,sans-serif;color:#fff;background:${color};padding:0 3px;white-space:nowrap`;
      d.appendChild(t);
      box.appendChild(d);
    };
    for (const f of res.faults) { add(f.rect, '#e00000', f.kind); if (f.other) add(f.other.rect, '#e00000', ''); }
    for (const w of res.warnings) add(w.rect, '#d98200', w.kind);
    document.documentElement.appendChild(box);
  }, result);
}
export async function clearFaults(page) {
  await page.evaluate(() => { const b = document.getElementById('__vibe_faults'); if (b) b.remove(); });
}

// Runs in the page. Must not reference anything outside itself.
function layoutProbe(o) {
  const faults = [];
  const warnings = [];
  const counts = {};
  const se = document.scrollingElement || document.documentElement;
  const start = { x: window.scrollX, y: window.scrollY };
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const cs = (el) => getComputedStyle(el);
  const optedOut = (el, attr) => !!(el.closest && (el.closest('[data-layout-ok]') || (attr && el.closest(`[${attr}]`))));

  const sel = (el) => {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return `#${CSS.escape(el.id)}`;
    const parts = [];
    let cur = el;
    for (let depth = 0; cur && cur.nodeType === 1 && depth < 4; depth++) {
      let s = cur.tagName.toLowerCase();
      if (cur.id) { parts.unshift(`#${CSS.escape(cur.id)}`); break; }
      const cls = [...cur.classList].filter((c) => !/^(css|sc|jsx|_)-?[a-z0-9]{4,}$/i.test(c)).slice(0, 2);
      if (cls.length) s += '.' + cls.map((c) => CSS.escape(c)).join('.');
      const p = cur.parentElement;
      if (p) {
        const same = [...p.children].filter((c) => c.tagName === cur.tagName);
        if (same.length > 1) s += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(s);
      if (cur.tagName === 'BODY') break;
      cur = p;
    }
    return parts.join(' > ');
  };
  const label = (el) => {
    const t = (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder'))) || el.innerText || el.value || el.textContent || '';
    return String(t).replace(/\s+/g, ' ').trim().slice(0, 40);
  };
  const docRect = (r) => ({ x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) });
  const info = (el, r) => ({ sel: sel(el), text: label(el), rect: docRect(r || el.getBoundingClientRect()) });
  const push = (list, kind, msg, el, extra) => {
    counts[kind] = (counts[kind] || 0) + 1;
    if (counts[kind] > o.max) return;
    list.push({ kind, msg, ...info(el, extra && extra.r), ...(extra && extra.other ? { other: info(extra.other) } : {}) });
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true });
    for (let c = el; c && c.nodeType === 1; c = c.parentElement) {
      const s = cs(c);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    }
    return true;
  };
  const isFixed = (el) => {
    for (let c = el; c && c.nodeType === 1 && c !== document.body; c = c.parentElement) {
      const p = cs(c).position;
      if (p === 'fixed' || p === 'sticky') return true;
    }
    return false;
  };
  const hidden = (el) => el.closest('[aria-hidden="true"], [inert], [hidden]');

  // ---- tap targets ---------------------------------------------------------
  const Q = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"], [onclick], [tabindex]:not([tabindex="-1"])';
  const seen = new Set();
  const targets = [];
  for (const raw of document.querySelectorAll(Q)) {
    if (hidden(raw)) continue;
    let el = raw;
    if (raw.tagName === 'INPUT' && /^(checkbox|radio|file)$/i.test(raw.type)) {
      const lab = raw.closest('label') || (raw.id && document.querySelector(`label[for="${CSS.escape(raw.id)}"]`));
      if (lab) el = lab;
    }
    if (seen.has(el)) continue;
    // a control inside another control (an icon inside a button) is part of it
    const outer = el.parentElement && el.parentElement.closest(Q);
    if (outer && outer !== el && !hidden(outer) && visible(outer)) continue;
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) continue; // visually hidden
    seen.add(el);
    targets.push({ el, r, fixed: isFixed(el) });
    if (targets.length >= 400) break;
  }

  for (const t of targets) {
    if (optedOut(t.el, 'data-tap-ok')) continue;
    const w = Math.round(t.r.width); const h = Math.round(t.r.height);
    if (w >= o.tapMin && h >= o.tapMin) continue;
    const s = cs(t.el);
    const inlineLink = t.el.tagName === 'A' && s.display === 'inline' && t.el.parentElement &&
      [...t.el.parentElement.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (inlineLink) push(warnings, 'small-inline-link', `inline link ${w}x${h} px (allowed inside a sentence)`, t.el);
    else push(faults, 'small-tap', `tap target ${w}x${h} px, under ${o.tapMin} px`, t.el);
  }

  // ---- overlap between in-flow targets --------------------------------------
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      const a = targets[i]; const b = targets[j];
      if (a.fixed || b.fixed) continue; // handled by the "covered" check below
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (optedOut(a.el) || optedOut(b.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > o.minOverlap && h > o.minOverlap) {
        push(faults, 'overlap', `overlaps ${sel(b.el)} "${label(b.el)}" by ${Math.round(w)}x${Math.round(h)} px`, a.el, { other: b.el });
      }
    }
  }

  // ---- covered: scroll each target into view and hit-test its centre ----------
  const coveredSeen = new Set();
  for (const t of targets) {
    if (optedOut(t.el)) continue;
    try { t.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch { /* old engine */ }
    const r = t.el.getBoundingClientRect();
    const cx = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
    const cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    if (r.right < 0 || r.left > vw || r.bottom < 0 || r.top > vh) continue;
    const hit = document.elementFromPoint(cx, cy);
    if (!hit || hit === t.el || t.el.contains(hit) || hit.contains(t.el)) continue;
    if (hit.id === '__vibe_faults' || (hit.closest && hit.closest('#__vibe_faults'))) continue;
    if (t.el.tagName === 'LABEL' && t.el.control && (hit === t.el.control)) continue;
    const key = sel(t.el);
    if (coveredSeen.has(key)) continue;
    coveredSeen.add(key);
    const cover = hit.closest(Q) || hit;
    push(faults, 'covered', `cannot be tapped: ${sel(cover)}${label(cover) ? ` "${label(cover)}"` : ''} sits on top of it, even scrolled into view`, t.el, { r, other: cover });
  }
  window.scrollTo(0, 0);

  // ---- sideways scroll -------------------------------------------------------
  // Chromium's mobile emulation will not scroll sideways under script, so the page's own
  // overflow-x setting decides: hidden or clip on html/body cuts the content off instead.
  window.scrollTo(100000, window.scrollY);
  const movedX = window.scrollX > 0 || se.scrollLeft > 0;
  window.scrollTo(0, 0);
  const cut = (el) => el && /^(hidden|clip)$/.test(cs(el).overflowX);
  const canScrollX = movedX || !(cut(document.documentElement) || cut(document.body));
  const docW = Math.max(se.scrollWidth, document.body ? document.body.scrollWidth : 0);
  if (docW > vw + 1) {
    const offenders = [];
    const scrollsX = (el) => {
      for (let c = el.parentElement; c && c !== document.body && c !== document.documentElement; c = c.parentElement) {
        if (cs(c).overflowX !== 'visible') return true;
      }
      return false;
    };
    for (const el of document.body ? document.body.querySelectorAll('*') : []) {
      if (offenders.length >= 8) break;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (r.right <= vw + 1 && r.left >= -1) continue;
      if (isFixed(el) || scrollsX(el) || !visible(el)) continue;
      if (offenders.some((p) => p.contains(el))) continue;
      offenders.push(el);
    }
    const list = offenders.length ? offenders : [document.body];
    for (const el of list) {
      if (optedOut(el)) continue;
      const r = el.getBoundingClientRect();
      if (canScrollX) push(faults, 'sideways-scroll', `page scrolls sideways (${docW}px wide in a ${vw}px screen); this reaches ${Math.round(r.right)}px`, el);
      else push(warnings, 'cut-off', `content reaches ${Math.round(r.right)}px in a ${vw}px screen and is cut off (sideways scroll is switched off)`, el);
    }
  }

  // ---- clipped text ------------------------------------------------------------
  const clipBox = (node) => {
    for (let c = node.parentElement; c && c !== document.body && c !== document.documentElement; c = c.parentElement) {
      const s = cs(c);
      if (/(hidden|clip|auto|scroll)/.test(s.overflowX + ' ' + s.overflowY)) return { c, s };
    }
    return null;
  };
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  const clipSeen = new Set();
  let n = 0;
  for (let node = walker.nextNode(); node && n < 5000; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue;
    const p = node.parentElement;
    if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TEXTAREA)$/.test(p.tagName)) continue;
    n++;
    const box = clipBox(node);
    if (!box) continue;
    const { c, s } = box;
    if (/(auto|scroll)/.test(s.overflowX + ' ' + s.overflowY)) continue; // the user can scroll to it
    if (clipSeen.has(c) || optedOut(c, 'data-clip-ok') || !visible(p)) continue;
    const cr = c.getBoundingClientRect();
    if (cr.width <= 2 || cr.height <= 2) continue; // screen-reader-only text
    const inner = {
      left: cr.left + c.clientLeft, top: cr.top + c.clientTop,
      right: cr.left + c.clientLeft + c.clientWidth, bottom: cr.top + c.clientTop + c.clientHeight,
    };
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) continue;
    const inside = (r) => r.left >= inner.left - 1 && r.right <= inner.right + 1 && r.top >= inner.top - 1 && r.bottom <= inner.bottom + 1;
    const outside = (r) => r.right <= inner.left || r.left >= inner.right || r.bottom <= inner.top || r.top >= inner.bottom;
    if (rects.every(inside)) continue;
    if (rects.every(outside)) continue; // wholly hidden on purpose (a slide, a collapsed panel)
    clipSeen.add(c);
    const onPurpose = s.textOverflow === 'ellipsis' || cs(p).textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none');
    const txt = node.textContent.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (onPurpose) push(warnings, 'text-truncated', `text cut with an ellipsis: "${txt}"`, c);
    else push(faults, 'text-clipped', `text cut off by its box (overflow ${s.overflowX}/${s.overflowY}): "${txt}"`, c);
  }

  // ---- safe areas (only with viewport-fit=cover) -----------------------------------
  const sa = o.safe;
  if (sa && (sa.top || sa.bottom || sa.left || sa.right)) {
    const things = [];
    for (const t of targets) things.push({ el: t.el, rects: () => [t.el.getBoundingClientRect()], fixed: t.fixed });
    const tw = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let k = 0;
    for (let node = tw.nextNode(); node && k < 3000; node = tw.nextNode()) {
      if (!node.textContent.trim()) continue;
      const p = node.parentElement;
      if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName) || !visible(p)) continue;
      k++;
      things.push({ el: p, rects: () => { const r = document.createRange(); r.selectNodeContents(node); return [...r.getClientRects()].filter((x) => x.width > 0 && x.height > 0); }, fixed: isFixed(p) });
    }
    const bandHit = (r, band) => {
      if (band === 'top') return sa.top && r.top < sa.top && r.bottom > 0 && r.right > 0 && r.left < vw;
      if (band === 'bottom') return sa.bottom && r.bottom > vh - sa.bottom && r.top < vh && r.right > 0 && r.left < vw;
      if (band === 'left') return sa.left && r.left < sa.left && r.right > 0 && r.bottom > 0 && r.top < vh;
      if (band === 'right') return sa.right && r.right > vw - sa.right && r.left < vw && r.bottom > 0 && r.top < vh;
      return false;
    };
    const flagged = new Set();
    const scan = (when) => {
      for (const t of things) {
        if (flagged.has(t.el) || optedOut(t.el)) continue;
        for (const r of t.rects()) {
          let band = null;
          if (when === 'top') band = bandHit(r, 'top') ? 'top' : bandHit(r, 'left') ? 'left' : bandHit(r, 'right') ? 'right' : (t.fixed && bandHit(r, 'bottom')) ? 'bottom' : null;
          else band = (!t.fixed && bandHit(r, 'bottom')) ? 'bottom' : null;
          if (!band) continue;
          flagged.add(t.el);
          if (band === 'bottom') push(faults, 'under-home-bar', `in the bottom ${sa.bottom}px safe area (home bar)${t.fixed ? '' : ' at the end of the page'}`, t.el, { r });
          else push(faults, 'under-notch', `in the ${band} ${sa[band]}px safe area (status bar, notch)`, t.el, { r });
          break;
        }
      }
    };
    window.scrollTo(0, 0);
    scan('top');
    window.scrollTo(0, se.scrollHeight);
    scan('bottom');
    window.scrollTo(0, 0);
  }

  // ---- inputs that make iPhone zoom ----------------------------------------------
  if (o.mobile) {
    for (const el of document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]), select, textarea')) {
      if (!visible(el) || optedOut(el)) continue;
      const fs = parseFloat(cs(el).fontSize);
      if (fs < 16) push(warnings, 'input-zoom', `font-size ${fs}px under 16px: iPhone zooms in when it is focused`, el);
    }
  }

  window.scrollTo(start.x, start.y);
  return {
    faults, warnings, counts,
    metrics: { viewport: `${vw}x${vh}`, docWidth: docW, docHeight: se.scrollHeight, targets: targets.length, textNodes: n },
  };
}
