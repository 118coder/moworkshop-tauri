/* Layer: infrastructure
 * Responsibility: HTTP JSON transport adapter (AbortController timeout, JSON envelope parsing/errors) with injected base URL and preflight guard.
 * Depends on: browser fetch/AbortController; injected { baseURL, guard }.
 * Exposes: MW.Infra.createHttp({ baseURL, guard }) -> { request }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Infra = MW.Infra || {};

  function createHttp({ baseURL, guard } = {}) {
    async function request(path, body, timeout = 20000) {
      if (guard) guard(path, body);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      try {
        const res = await fetch(baseURL() + path, {
          method: body === undefined ? 'GET' : 'POST',
          headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: ctrl.signal,
        });
        const text = await res.text();
        let json;
        try { json = text ? JSON.parse(text) : {}; } catch { throw new Error(`服务返回了非 JSON（HTTP ${res.status}）`); }
        if (!res.ok || json.ok === false) {
          const err = new Error((json.error && (json.error.message || json.error.code)) || `HTTP ${res.status}`);
          err.payload = json; err.status = res.status;
          throw err;
        }
        return json;
      } finally { clearTimeout(timer); }
    }
    return { request };
  }

  MW.Infra.createHttp = createHttp;
})();
