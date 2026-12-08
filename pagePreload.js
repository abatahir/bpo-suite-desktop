// Runs inside the BPO web pages (isolated world). Offers to save / autofill sign-in details.
const { ipcRenderer } = require('electron');

const visible = (el) => { const r = el.getBoundingClientRect(), st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
const pwField = () => [...document.querySelectorAll('input[type=password]')].find(visible) || null;
function userField(pw) {
  let best = null;
  for (const i of document.querySelectorAll('input')) {
    const t = (i.type || 'text').toLowerCase();
    if (!['text', 'email', 'tel'].includes(t) || i.disabled || !visible(i)) continue;
    if (i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING) best = i; // nearest field before the password
  }
  return best;
}
function setVal(el, v) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function capture() {
  const pw = pwField(); if (!pw || !pw.value) return;
  const u = userField(pw);
  ipcRenderer.send('pw-submit', { user: u ? u.value : '', pass: pw.value });
}
document.addEventListener('submit', capture, true);
document.addEventListener('click', (e) => { const b = e.target && e.target.closest && e.target.closest('button, input[type=submit], [role=button]'); if (b) capture(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Enter') capture(); }, true);

let lastHas = null, timer = null, filledFor = null;
async function tick() {
  const pw = pwField();
  const has = !!pw;
  if (has !== lastHas) { lastHas = has; ipcRenderer.send('pw-state', { has }); }
  if (pw && filledFor !== pw) {
    filledFor = pw;
    try {
      const c = await ipcRenderer.invoke('pw-get');
      if (c && !pw.value) {
        const u = userField(pw);
        if (u && !u.value) setVal(u, c.user);
        setVal(pw, c.pass);
      }
    } catch {}
  }
}
const schedule = () => { clearTimeout(timer); timer = setTimeout(tick, 300); };
window.addEventListener('DOMContentLoaded', () => { tick(); new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] }); });
window.addEventListener('load', schedule);
