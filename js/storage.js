/* storage.js — localStorage 持久化、schema 迁移、导出/导入。
 * 数据结构变更必须先递增 Core.SCHEMA_VERSION 并在 migrate() 中写逐级迁移（见 AGENTS.md）。 */
'use strict';

const Storage = (() => {
  const Core = (typeof window !== 'undefined' && window.Core)
    ? window.Core
    : require('./core.js');

  const CryptoModule = (typeof window !== 'undefined' && window.CryptoModule)
    ? window.CryptoModule
    : require('./crypto.js');

  const KEY = 'memorydrill.data.v1';
  const SETTINGS_KEY = 'memorydrill.settings.v1';

  let data = null;

  function load() {
    if (data) return data;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) data = migrate(JSON.parse(raw));
    } catch (err) {
      console.warn('[memory-drill] 本地数据读取失败，将使用空数据：', err);
    }
    if (!data) {
      data = Core.newData();
      persist();
    }
    return data;
  }

  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch (err) {
      console.error('[memory-drill] 数据保存失败：', err);
    }
  }

  /**
   * 逐级迁移：schemaVersion 每递增一次，在此追加一段"旧版本 → 新版本"的转换。
   * 当前只到 v1（初始版本）。禁止跳过迁移直接改数据结构。
   */
  function migrate(d) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return Core.newData();
    if (!Number.isFinite(d.schemaVersion)) d.schemaVersion = 0;
    // v0 -> v1（占位，未来在此追加迁移段）
    if (d.schemaVersion < 1) d.schemaVersion = 1;
    if (d.schemaVersion > Core.SCHEMA_VERSION) {
      throw new Error('数据来自更新版本的应用，请先升级本应用');
    }
    if (!Array.isArray(d.decks) || !d.decks.length) {
      const deck = Core.newDeck();
      d.decks = [deck];
      d.activeDeckId = deck.id;
    }
    if (!d.decks.some((x) => x.id === d.activeDeckId)) d.activeDeckId = d.decks[0].id;
    d.decks = d.decks.map((nd) => {
      const base = Core.newDeck({ id: nd.id || 'main' });
      const merged = Object.assign(base, nd);
      merged.entities = Array.isArray(merged.entities) ? merged.entities : [];
      return merged;
    });
    if (!d.practice) d.practice = null;
    if (!d.lastSession) d.lastSession = null;
    if (!Array.isArray(d.lastWrongQuestions)) d.lastWrongQuestions = [];
    return d;
  }

  function activeDeck() {
    const d = load();
    return d.decks.find((x) => x.id === d.activeDeckId) || d.decks[0];
  }

  function replaceDeck(nd) {
    const d = load();
    d.decks = d.decks.map((x) => (x.id === nd.id ? nd : x));
    persist();
  }

  /* ---------- 数据操作（作用于当前 Deck） ---------- */

  function addEntity(name, itemNames) {
    replaceDeck(Core.upsertEntity(activeDeck(), name, itemNames));
  }

  function renameEntity(id, name) {
    replaceDeck(Core.renameEntity(activeDeck(), id, name));
  }

  function deleteEntity(id) {
    replaceDeck(Core.deleteEntity(activeDeck(), id));
  }

  function renameItem(entityId, itemId, name) {
    replaceDeck(Core.renameItem(activeDeck(), entityId, itemId, name));
  }

  function deleteItem(entityId, itemId) {
    replaceDeck(Core.deleteItem(activeDeck(), entityId, itemId));
  }

  function addItems(entityId, names) {
    replaceDeck(Core.addItems(activeDeck(), entityId, names));
  }

  function resetAll() {
    data = Core.newData();
    persist();
  }

  function replaceData(d2) {
    data = migrate(d2);
    persist();
  }

  /* ---------- 练习进度与总结 ---------- */

  function savePractice(p) {
    load().practice = p;
    persist();
  }

  function clearPractice() {
    load().practice = null;
    persist();
  }

  function saveSessionSummary(s) {
    const d = load();
    d.lastSession = s;
    d.lastWrongQuestions = s.wrong.slice();
    d.practice = null;
    persist();
  }

  /* ---------- 导出 / 导入 ---------- */

  /** 明文 JSON（仅供内部使用，UI 导出入口一律走加密版本） */
  function exportJson() {
    return JSON.stringify(load(), null, 2);
  }

  /** 加密 JSON 文件内容（信封 JSON，肉眼不可读） */
  async function exportEncryptedJson(password) {
    return JSON.stringify(await CryptoModule.encrypt(exportJson(), password), null, 2);
  }

  /** 加密文本（单行 "MDENC1:" + base64，可走剪贴板/微信） */
  async function exportEncryptedText(password) {
    return CryptoModule.encryptToText(exportJson(), password);
  }

  /** 识别导入内容格式：encrypted-text | encrypted-json | plain-json | plain-text */
  function detectFormat(text) {
    return CryptoModule.detect(text);
  }

  /**
   * 导入任意格式（加密格式需密码）。返回 Core.deckStats 结果。
   * 旧明文 JSON / 旧明文文本保持兼容。
   */
  async function importAny(text, password = null) {
    const fmt = CryptoModule.detect(text);
    if (fmt === 'encrypted-json' || fmt === 'encrypted-text') {
      if (!password) throw new Error('需要解密密码');
      const plain = await CryptoModule.decryptAny(text, password);
      return importJson(plain);
    }
    if (fmt === 'plain-json') return importJson(text);
    if (fmt === 'plain-text') return importText(text);
    throw new Error('无法识别的数据格式');
  }

  /** 文本格式：以「【变电站】名称」开头的区块，区块内每行一条线路。 */
  function exportText() {
    const dk = activeDeck();
    const lines = [
      '记忆训练 · 数据导出（文本格式 v1）',
      '生成时间：' + Core.nowIso(),
      '导入方法：另一台设备上进入「设置与数据 → 粘贴导入」，粘贴全部内容。',
      '',
    ];
    for (const e of dk.entities) {
      lines.push('【变电站】' + e.name);
      for (const it of e.items) lines.push(it.name);
      lines.push('');
    }
    return lines.join('\n').replace(/\n+$/, '\n');
  }

  function importJson(text) {
    const obj = JSON.parse(text);
    data = migrate(obj);
    persist();
    return Core.deckStats(activeDeck());
  }

  function importText(text) {
    const entities = [];
    let current = null;
    for (const rawLine of String(text).split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const m = line.match(/^【变电站】\s*(.+)$/) || line.match(/^##\s*(.+)$/);
      if (m) {
        current = { name: m[1].trim(), items: [] };
        entities.push(current);
        continue;
      }
      if (current) current.items.push(line);
    }
    if (!entities.length) throw new Error('未识别到任何变电站条目（请使用导出的文本格式）');
    const deck = Core.newDeck();
    deck.entities = entities.map((e) => ({
      id: Core.uid('e_'),
      name: e.name,
      items: Core.dedupeNames(e.items).map((n) => ({ id: Core.uid('i_'), name: n })),
      createdAt: Core.nowIso(),
      updatedAt: Core.nowIso(),
    }));
    const d = Core.newData();
    d.decks = [deck];
    d.activeDeckId = deck.id;
    data = d;
    persist();
    return Core.deckStats(deck);
  }

  /* ---------- 设置 ---------- */

  function getSettings() {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    } catch (err) {
      return {};
    }
  }

  function getTheme() {
    return getSettings().theme || 'auto';
  }

  function setTheme(t) {
    const s = getSettings();
    s.theme = t;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch (err) {
      console.warn('[memory-drill] 设置保存失败：', err);
    }
  }

  return {
    load,
    activeDeck,
    addEntity,
    renameEntity,
    deleteEntity,
    renameItem,
    deleteItem,
    addItems,
    resetAll,
    replaceData,
    exportJson,
    exportEncryptedJson,
    exportEncryptedText,
    exportText,
    detectFormat,
    importAny,
    importJson,
    importText,
    savePractice,
    clearPractice,
    saveSessionSummary,
    getTheme,
    setTheme,
  };
})();

if (typeof window !== 'undefined') window.Storage = Storage;
if (typeof module !== 'undefined' && module.exports) module.exports = Storage;
