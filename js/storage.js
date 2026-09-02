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
    // v1 -> v2：引入电压等级——旧数据实体默认 '35'；lastWrongQuestions 播种 wrongBank；
    // 遗留题目 id 'e:name'/'i:name' → 'e:35:name'/'i:35:name'（仅当名称部分不含冒号，guard 见下）。
    if (d.schemaVersion < 2) {
      const upgradeQ = (q) => {
        if (!q || typeof q !== 'object') return q;
        const m = /^([ei]):([^:]+)$/.exec(String(q.id));
        const next = Object.assign({}, q);
        if (m) {
          next.id = m[1] + ':35:' + m[2];
          next.voltage = '35';
        } else if (next.voltage === undefined) {
          next.voltage = '35';
        }
        return next;
      };
      const upgradeSession = (s) => {
        if (!s) return s;
        if (Array.isArray(s.pool)) s.pool = s.pool.map(upgradeQ);
        if (Array.isArray(s.order)) s.order = s.order.map(upgradeQ);
        if (Array.isArray(s.wrong)) s.wrong = s.wrong.map(upgradeQ);
        if (Array.isArray(s.answered)) {
          s.answered = s.answered.map((a) => {
            if (!a || typeof a !== 'object') return a;
            const m = /^([ei]):([^:]+)$/.exec(String(a.qid));
            return m ? Object.assign({}, a, { qid: m[1] + ':35:' + m[2] }) : a;
          });
        }
        return s;
      };
      for (const dk of Array.isArray(d.decks) ? d.decks : []) {
        if (Array.isArray(dk.entities)) {
          for (const e of dk.entities) {
            if (e && typeof e === 'object' && e.voltage === undefined) e.voltage = '35';
          }
        }
      }
      const seed = Array.isArray(d.lastWrongQuestions) ? d.lastWrongQuestions : [];
      d.wrongBank = seed.map(upgradeQ);
      if (Array.isArray(d.lastWrongQuestions)) d.lastWrongQuestions = d.lastWrongQuestions.map(upgradeQ);
      d.practice = upgradeSession(d.practice);
      d.lastSession = upgradeSession(d.lastSession);
      d.schemaVersion = 2;
    }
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
    if (!Array.isArray(d.wrongBank)) d.wrongBank = [];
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

  function addEntity(name, itemNames, voltage = null) {
    replaceDeck(Core.upsertEntity(activeDeck(), name, itemNames, null, voltage));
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
    d.wrongBank = Core.mergeWrongBank(d.wrongBank, s.wrong);
    d.practice = null;
    persist();
  }

  /** 清空跨会话错题库（不影响已录入数据与练习进度）。 */
  function clearWrongBank() {
    const d = load();
    d.wrongBank = [];
    d.lastWrongQuestions = [];
    persist();
  }

  /* ---------- 导出 / 导入 ---------- */

  /** 单等级导出的干净数据对象：仅该等级实体，不含练习/会话/错题等运行时字段。 */
  function scopedData(level) {
    const d = load();
    return {
      schemaVersion: Core.SCHEMA_VERSION,
      appVersion: Core.APP_VERSION,
      activeDeckId: d.activeDeckId,
      decks: d.decks.map((dk) => Object.assign({}, dk, {
        entities: (dk.entities || []).filter((e) => e.voltage === level),
      })),
    };
  }

  /** 明文 JSON（仅供内部使用，UI 导出入口一律走加密版本）。scope: 'all' 或具体等级。 */
  function exportJson(scope = 'all') {
    return scope === 'all'
      ? JSON.stringify(load(), null, 2)
      : JSON.stringify(scopedData(scope), null, 2);
  }

  /** 加密 JSON 文件内容（信封 JSON，肉眼不可读）。scope: 'all' 或具体等级。 */
  async function exportEncryptedJson(password, scope = 'all') {
    return JSON.stringify(await CryptoModule.encrypt(exportJson(scope), password), null, 2);
  }

  /** 加密文本（单行 "MDENC1:" + base64，可走剪贴板/微信）。scope: 'all' 或具体等级。 */
  async function exportEncryptedText(password, scope = 'all') {
    return CryptoModule.encryptToText(exportJson(scope), password);
  }

  /** 识别导入内容格式：encrypted-text | encrypted-json | plain-json | plain-text */
  function detectFormat(text) {
    return CryptoModule.detect(text);
  }

  /**
   * 导入任意格式（加密格式需密码）。opts 与 importPrepared 相同；向后兼容（默认全部导入）。
   * 返回 Core.deckStats 结果。旧明文 JSON / 旧明文文本保持兼容。
   */
  async function importAny(text, password = null, opts = {}) {
    const fmt = CryptoModule.detect(text);
    if (fmt === 'encrypted-json' || fmt === 'encrypted-text') {
      if (!password) throw new Error('需要解密密码');
      const plain = await CryptoModule.decryptAny(text, password);
      return importPrepared(plain, opts);
    }
    if (fmt === 'plain-json') return importPrepared(text, opts);
    if (fmt === 'plain-text') return importText(text, opts.assignLevel || '35');
    throw new Error('无法识别的数据格式');
  }

  /**
   * 导入前检视（不解密到本地数据）：返回格式、是否有电压等级、文件内等级列表与统计。
   * 加密格式在此内部解密，密码错误等异常原样上抛，本地数据不受影响。
   */
  async function inspectImport(text, password = null) {
    const fmt = CryptoModule.detect(text);
    if (fmt === 'encrypted-json' || fmt === 'encrypted-text') {
      if (!password) throw new Error('需要解密密码');
      const plain = await CryptoModule.decryptAny(text, password);
      return inspectPreparedJson(plain, fmt);
    }
    if (fmt === 'plain-json') return inspectPreparedJson(text, fmt);
    if (fmt === 'plain-text') {
      const ent = parsePlainText(text);
      return {
        format: fmt,
        kind: 'level-less',
        levels: [],
        entityCount: ent.length,
        itemCount: ent.reduce((s, e) => s + Core.dedupeNames(e.items).length, 0),
        plain: text,
      };
    }
    throw new Error('无法识别的数据格式');
  }

  function inspectPreparedJson(plain, fmt) {
    let obj;
    try {
      obj = JSON.parse(plain);
    } catch (err) {
      throw new Error('无法识别的数据格式');
    }
    const levels = [];
    let entityCount = 0;
    let itemCount = 0;
    for (const dk of Array.isArray(obj.decks) ? obj.decks : []) {
      for (const e of Array.isArray(dk.entities) ? dk.entities : []) {
        entityCount += 1;
        itemCount += Array.isArray(e.items) ? e.items.length : 0;
        if (e && Core.isLevel(e.voltage) && levels.indexOf(e.voltage) === -1) levels.push(e.voltage);
      }
    }
    levels.sort((a, b) => Core.VOLTAGE_LEVELS.indexOf(a) - Core.VOLTAGE_LEVELS.indexOf(b));
    const kind = obj.schemaVersion >= 2 && levels.length > 0 ? 'leveled' : 'level-less';
    return { format: fmt, kind, levels, entityCount, itemCount, plain };
  }

  /**
   * 导入已解析的 JSON 明文（覆盖全部本地数据）。
   * opts.filterLevel：仅导入该等级实体；opts.assignLevel：全部实体分配该等级。
   * 两种非默认路径都会剥离练习/会话/错题等运行时字段（跨等级引用无保留价值）。
   */
  function importPrepared(plain, opts = {}) {
    const obj = migrate(JSON.parse(plain));
    const filterLevel = opts.filterLevel || null;
    const assignLevel = opts.assignLevel || null;
    if (filterLevel !== null) {
      if (!Core.isLevel(filterLevel)) throw new Error('无效的电压等级：' + filterLevel);
      obj.decks = obj.decks.map((dk) => Object.assign({}, dk, {
        entities: (dk.entities || []).filter((e) => e.voltage === filterLevel),
      }));
      obj.practice = null;
      obj.lastSession = null;
      obj.lastWrongQuestions = [];
      obj.wrongBank = [];
    }
    if (assignLevel !== null) {
      if (!Core.isLevel(assignLevel)) throw new Error('无效的电压等级：' + assignLevel);
      obj.decks = obj.decks.map((dk) => Object.assign({}, dk, {
        entities: (dk.entities || []).map((e) => Object.assign({}, e, { voltage: assignLevel })),
      }));
      obj.practice = null;
      obj.lastSession = null;
      obj.lastWrongQuestions = [];
      obj.wrongBank = [];
    }
    data = obj;
    persist();
    return Core.deckStats(activeDeck());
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

  /** 解析旧明文文本格式（【变电站】区块），返回 [{name, items}]。 */
  function parsePlainText(text) {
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
    return entities;
  }

  /** 旧明文文本导入：该格式不含电压等级，须指定 assignLevel 分配给全部实体。 */
  function importText(text, assignLevel) {
    if (!Core.isLevel(assignLevel)) throw new Error('无效的电压等级：' + assignLevel);
    const entities = parsePlainText(text);
    const deck = Core.newDeck();
    deck.entities = entities.map((e) => ({
      id: Core.uid('e_'),
      name: e.name,
      voltage: assignLevel,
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
    parsePlainText,
    inspectImport,
    importPrepared,
    savePractice,
    clearPractice,
    saveSessionSummary,
    clearWrongBank,
    getTheme,
    setTheme,
  };
})();

if (typeof window !== 'undefined') window.Storage = Storage;
if (typeof module !== 'undefined' && module.exports) module.exports = Storage;
