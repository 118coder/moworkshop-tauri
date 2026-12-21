/* Layer: domain
 * Responsibility: Canonical Echo Workshop (RplGen Studio) 16 label colors with Chinese display names, WCAG-AA text ink, and bilingual lookup (no DOM, no app state).
 * Source: 回声工坊源码参考 core/Utils.py:239-242 / frontend/skins/echo/tokens.css.
 * Exposes: MW.EchoLabels = { LIST, MAP, resolve, options, keys, labelZh }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});

  const LIST = [
    { key: 'Violet',    zh: '紫罗兰紫', hex: '#a690e0', ink: '#1b1428' },
    { key: 'Iris',      zh: '鸢尾花蓝', hex: '#729acc', ink: '#111a26' },
    { key: 'Caribbean', zh: '加勒比海绿', hex: '#29d698', ink: '#0c241b' },
    { key: 'Lavender',  zh: '薰衣草粉', hex: '#e384e3', ink: '#1f1020' },
    { key: 'Cerulean',  zh: '天青蓝',   hex: '#2fbfde', ink: '#0a2228' },
    { key: 'Forest',    zh: '森林绿',   hex: '#51b858', ink: '#0f2611' },
    { key: 'Rose',      zh: '玫瑰粉',   hex: '#f76fa4', ink: '#2a0d19' },
    { key: 'Mango',     zh: '芒果橙',   hex: '#eda63b', ink: '#241705' },
    { key: 'Purple',    zh: '深紫',     hex: '#970097', ink: '#ffffff' },
    { key: 'Blue',      zh: '纯蓝',     hex: '#3c3cff', ink: '#ffffff' },
    { key: 'Teal',      zh: '蓝绿',     hex: '#008080', ink: '#ffffff' },
    { key: 'Magenta',   zh: '品红',     hex: '#e732e7', ink: '#1f081f' },
    { key: 'Tan',       zh: '棕褐',     hex: '#cec195', ink: '#211d11' },
    { key: 'Green',     zh: '深绿',     hex: '#1d7021', ink: '#ffffff' },
    { key: 'Brown',     zh: '褐棕',     hex: '#8b4513', ink: '#ffffff' },
    { key: 'Yellow',    zh: '明黄',     hex: '#e2e264', ink: '#242407' },
  ];

  const MAP = new Map();
  for (const item of LIST) {
    MAP.set(item.key.toLowerCase(), item);
    MAP.set(item.zh, item);
  }
  // 常见简称兼容
  const ALIASES = {
    '紫罗兰': 'Violet', '鸢尾': 'Iris', '加勒比': 'Caribbean', '薰衣草': 'Lavender',
    '天青': 'Cerulean', '森林': 'Forest', '玫瑰': 'Rose', '芒果': 'Mango',
    '紫色': 'Purple', '蓝色': 'Blue', '青绿': 'Teal', '洋红': 'Magenta',
    '棕色': 'Tan', '绿色': 'Green', '褐色': 'Brown', '黄色': 'Yellow',
  };
  for (const [alias, key] of Object.entries(ALIASES)) {
    const found = MAP.get(key.toLowerCase());
    if (found) MAP.set(alias, found);
  }

  function resolve(raw) {
    const s = String(raw == null ? '' : raw).trim().replace(/^['"]|['"]$/g, '');
    if (!s) return null;
    return MAP.get(s.toLowerCase()) || MAP.get(s) || null;
  }

  function options() {
    return LIST.map((it) => ({ v: it.key, t: `${it.zh}` }));
  }

  function keys() {
    return LIST.map((it) => it.key);
  }

  function labelZh(raw) {
    const hit = resolve(raw);
    return hit ? hit.zh : String(raw || '');
  }

  MW.EchoLabels = { LIST, MAP, resolve, options, keys, labelZh };
})();
