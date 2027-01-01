// Small helpers shared by the client view and the control panel.
export const $ = (id) => document.getElementById(id);

// Text always goes in as text, never as HTML: spreadsheet content is not trusted.
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && !k.includes('-')) n[k] = v;
    else if (v !== null && v !== undefined) n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}
export const int = (n) => Math.round(n).toLocaleString('en-US');
export const money = (n) => (n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, '')}M` : `$${int(n)}`);
export const acresText = (n) => `${n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 2 : 1 })} ac`;
export const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
export const load = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

export function showDialog(...kids) { const d = $('dialog'); d.replaceChildren(...kids.flat().filter(Boolean)); if (!d.open) d.showModal(); }
export const closeDialog = () => $('dialog').close();
export const tell = (title, msg) => showDialog(el('h2', {}, title), el('p', {}, msg), el('div', { className: 'actions' }, el('button', { onclick: closeDialog }, 'Close')));
