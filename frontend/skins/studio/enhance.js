/* Studio tooltip: delayed on hover, immediate on keyboard focus, never steals focus. */
MW.Skin.define(add => add('studio-tip', {
  selector:'body', attributes:[],
  mount(body) {
    const tip = document.createElement('div');
    tip.id = 'studioTip'; tip.hidden = true; tip.setAttribute('role','tooltip');
    body.append(tip);
    const events = new AbortController();
    let host, timer;
    function hide() {
      clearTimeout(timer);
      if (host) {
        const rest = (host.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== tip.id);
        if (rest.length) host.setAttribute('aria-describedby', rest.join(' '));
        else host.removeAttribute('aria-describedby');
      }
      host = null; tip.hidden = true;
    }
    function show(event) {
      const el = event.target.closest?.('[data-tip]');
      if (!el || el === host || !el.dataset.tip || event.pointerType === 'touch') return;
      if (event.type === 'focusin' && !el.matches(':focus-visible')) return;
      hide(); host = el;
      timer = setTimeout(() => {
        if (!el.isConnected || !el.getClientRects().length) return hide();
        const box = el.getBoundingClientRect();
        tip.textContent = el.dataset.tip; tip.hidden = false;
        el.setAttribute('aria-describedby', ((el.getAttribute('aria-describedby') || '') + ' ' + tip.id).trim());
        const x = (box.left + box.right - tip.offsetWidth) / 2, h = tip.offsetHeight;
        tip.style.left = Math.max(6, Math.min(innerWidth - tip.offsetWidth - 6, x)) + 'px';
        tip.style.top = Math.max(6, box.bottom + h + 12 < innerHeight ? box.bottom + 7 : box.top - h - 7) + 'px';
      }, event.type === 'focusin' ? 60 : 360);
    }
    function leave(event) { if (host?.contains(event.target) && !host.contains(event.relatedTarget)) hide(); }
    const opts = {capture:true, signal:events.signal};
    for (const name of ['pointerover','focusin']) body.addEventListener(name, show, opts);
    for (const name of ['pointerout','focusout']) body.addEventListener(name, leave, opts);
    for (const name of ['pointerdown','scroll','resize','blur']) window.addEventListener(name, hide, opts);
    window.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); }, opts);
    return () => { events.abort(); hide(); tip.remove(); };
  }
}));
