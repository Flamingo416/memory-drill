/* core.js — 纯逻辑层（无 DOM 依赖，可被 Node 直接 require，见 tools/smoke-test.js）。
 * 职责：数据模型、文本归一化、题库生成、判题、练习会话轮次逻辑。
 * 修改判题/轮次规则前，先阅读仓库根目录 AGENTS.md 与 CHANGELOG.md。
 * APP_VERSION 与 SCHEMA_VERSION 是本文件内的版本来源。 */
'use strict';

const Core = (() => {
  const APP_VERSION = '0.3.0';
  const SCHEMA_VERSION = 2;
  // 判题时允许从名称末尾剥离的单字后缀（两侧对称剥离，只用于比较，不用于显示）
  const SUFFIX_STRIP = ['线', '路', '站'];
  // 电压等级（GB/T 156 标准电压序列，35kV 起 500kV 止），顺序即展示与出题顺序
  const VOLTAGE_LEVELS = ['35', '66', '110', '220', '330', '500'];

  /** 电压等级展示文案：'35' → '35kV' */
  function kV(level) {
    return String(level) + 'kV';
  }

  function isLevel(v) {
    return VOLTAGE_LEVELS.indexOf(v) !== -1;
  }

  /* ---------- 工具 ---------- */

  function uid(prefix) {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return prefix + '_' + crypto.randomUUID();
    }
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  /**
   * 文本归一化：NFKC（全角转半角）→ 小写 → 去所有空白 →
   * 从末尾反复剥离 线/路/站 单字后缀。仅用于比较与合并，显示一律用原文。
   */
  function normalizeText(raw) {
    if (raw == null) return '';
    let s = String(raw).normalize('NFKC').toLowerCase();
    s = s.replace(/\s+/g, '');
    while (s.length > 1 && SUFFIX_STRIP.indexOf(s[s.length - 1]) !== -1) {
      s = s.slice(0, -1);
    }
    return s;
  }

  function dedupeNames(names) {
    const seen = new Set();
    const out = [];
    for (const raw of names) {
      const n = String(raw == null ? '' : raw).trim();
      if (!n) continue;
      const key = normalizeText(n);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(n);
    }
    return out;
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  /* ---------- 数据模型 ---------- */

  function newDeck(opts = {}) {
    return {
      id: opts.id || 'main',
      title: opts.title || '变电站 ↔ 出线',
      type: opts.type || 'entity-to-items',
      entityLabel: opts.entityLabel || '变电站',
      itemLabel: opts.itemLabel || '线路',
      createdAt: nowIso(),
      updatedAt: nowIso(),
      entities: [],
    };
  }

  function newData() {
    const deck = newDeck();
    return {
      schemaVersion: SCHEMA_VERSION,
      appVersion: APP_VERSION,
      activeDeckId: deck.id,
      decks: [deck],
      practice: null,
      lastSession: null,
      lastWrongQuestions: [],
      wrongBank: [],
    };
  }

  function touchDeck(deck) {
    return Object.assign({}, deck, { updatedAt: nowIso() });
  }

  function upsertEntity(deck, name, itemNames, existingId = null, voltage = null) {
    const items = dedupeNames(itemNames).map((n) => ({ id: uid('i_'), name: n }));
    const entities = deck.entities.slice();
    if (existingId) {
      const idx = entities.findIndex((e) => e.id === existingId);
      if (idx === -1) throw new Error('未找到实体：' + existingId);
      // 更新不改电压等级
      entities[idx] = Object.assign({}, entities[idx], {
        name: String(name).trim(),
        items,
        updatedAt: nowIso(),
      });
    } else {
      const lv = voltage === null ? '35' : voltage;
      if (!isLevel(lv)) throw new Error('无效的电压等级：' + lv);
      entities.push({
        id: uid('e_'),
        name: String(name).trim(),
        voltage: lv,
        items,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
    }
    return touchDeck(Object.assign({}, deck, { entities }));
  }

  function renameEntity(deck, id, name) {
    const entities = deck.entities.map((e) =>
      e.id === id ? Object.assign({}, e, { name: String(name).trim(), updatedAt: nowIso() }) : e
    );
    return touchDeck(Object.assign({}, deck, { entities }));
  }

  function deleteEntity(deck, id) {
    const entities = deck.entities.filter((e) => e.id !== id);
    return touchDeck(Object.assign({}, deck, { entities }));
  }

  function renameItem(deck, entityId, itemId, name) {
    const entities = deck.entities.map((e) => {
      if (e.id !== entityId) return e;
      const items = e.items.map((it) =>
        it.id === itemId ? Object.assign({}, it, { name: String(name).trim() }) : it
      );
      return Object.assign({}, e, { items, updatedAt: nowIso() });
    });
    return touchDeck(Object.assign({}, deck, { entities }));
  }

  function deleteItem(deck, entityId, itemId) {
    const entities = deck.entities.map((e) => {
      if (e.id !== entityId) return e;
      return Object.assign({}, e, {
        items: e.items.filter((it) => it.id !== itemId),
        updatedAt: nowIso(),
      });
    });
    return touchDeck(Object.assign({}, deck, { entities }));
  }

  function addItems(deck, entityId, names) {
    const incoming = dedupeNames(names);
    const entities = deck.entities.map((e) => {
      if (e.id !== entityId) return e;
      const items = e.items.slice();
      for (const n of incoming) {
        const key = normalizeText(n);
        if (!items.some((x) => normalizeText(x.name) === key)) {
          items.push({ id: uid('i_'), name: n });
        }
      }
      return Object.assign({}, e, { items, updatedAt: nowIso() });
    });
    return touchDeck(Object.assign({}, deck, { entities }));
  }

  function clearEntities(deck) {
    return touchDeck(Object.assign({}, deck, { entities: [] }));
  }

  /**
   * 同名实体合并（按归一化名称，仅在同一电压等级内）：同名实体的条目取并集。
   * 实体唯一键 = 电压等级 + 归一化名称；出题与统计均基于合并结果；录入层仍保留原始重复记录。
   * level 为 null 时不按等级过滤（兼容旧调用；出题路径一律显式传等级）。
   */
  function mergeEntities(deck, level = null) {
    const map = new Map();
    for (const e of deck.entities) {
      if (level !== null && e.voltage !== level) continue;
      const key = normalizeText(e.name);
      if (!map.has(key)) map.set(key, { name: e.name, voltage: e.voltage || '35', items: [] });
      const m = map.get(key);
      for (const it of e.items) {
        const ik = normalizeText(it.name);
        if (!m.items.some((x) => normalizeText(x) === ik)) m.items.push(it.name);
      }
    }
    return Array.from(map.values());
  }

  function deckStats(deck, level = null) {
    const src = level === null ? deck.entities : deck.entities.filter((e) => e.voltage === level);
    const merged = mergeEntities(deck, level);
    let rawItemCount = 0;
    for (const e of src) rawItemCount += e.items.length;
    return {
      entityCount: merged.length,
      itemCount: merged.reduce((s, m) => s + m.items.length, 0),
      rawEntityCount: src.length,
      rawItemCount,
    };
  }

  /** 各电压等级统计（仅含有线路的等级，按国标顺序）——首页蓝框数据来源。 */
  function levelStats(deck) {
    const out = [];
    for (const lv of VOLTAGE_LEVELS) {
      const st = deckStats(deck, lv);
      if (st.itemCount > 0) {
        out.push({
          voltage: lv,
          entityCount: st.entityCount,
          itemCount: st.itemCount,
          rawEntityCount: st.rawEntityCount,
          rawItemCount: st.rawItemCount,
        });
      }
    }
    return out;
  }

  /* ---------- 题库生成 ---------- */

  /** 实体题（单等级）：level 为 null 时不分级（旧行为兼容），否则仅该等级且 id 带等级段。 */
  function buildEntityQuestions(deck, level = null) {
    return mergeEntities(deck, level)
      .filter((m) => level !== null || m.items.length > 0)
      .map((m) => ({
        id: level === null ? 'e:' + normalizeText(m.name) : 'e:' + level + ':' + normalizeText(m.name),
        type: 'entity',
        prompt: m.name,
        answers: m.items,
        promptLabel: deck.entityLabel,
        answerLabel: deck.itemLabel,
        voltage: level,
      }));
  }

  /** 条目题（单等级）：答案仅含该等级变电站；多答案（同等级内同名条目）答一即对。 */
  function buildItemQuestions(deck, level = null) {
    const map = new Map();
    for (const e of deck.entities) {
      if (level !== null && e.voltage !== level) continue;
      for (const it of e.items) {
        const key = normalizeText(it.name);
        if (!map.has(key)) map.set(key, { name: it.name, answers: [] });
        const m = map.get(key);
        if (m.answers.indexOf(e.name) === -1) m.answers.push(e.name);
      }
    }
    return Array.from(map.values()).map((m) => ({
      id: level === null ? 'i:' + normalizeText(m.name) : 'i:' + level + ':' + normalizeText(m.name),
      type: 'item',
      prompt: m.name,
      answers: m.answers,
      promptLabel: deck.itemLabel,
      answerLabel: deck.entityLabel,
      voltage: level,
    }));
  }

  function buildPoolForLevel(deck, mode, level) {
    const questions = [];
    if (mode === 'entity' || mode === 'mixed') questions.push.apply(questions, buildEntityQuestions(deck, level));
    if (mode === 'item' || mode === 'mixed') questions.push.apply(questions, buildItemQuestions(deck, level));
    return questions;
  }

  /**
   * mode: 'entity' | 'item' | 'mixed'；scope: 'all' 或具体等级。
   * 'all' = 按国标顺序并集各等级题库（每道题仍归属单一等级，禁止跨等级合并建题）。
   */
  function buildPool(deck, mode, scope = 'all') {
    if (scope !== 'all') return buildPoolForLevel(deck, mode, scope);
    const questions = [];
    for (const lv of VOLTAGE_LEVELS) {
      const qs = buildPoolForLevel(deck, mode, lv);
      for (const q of qs) questions.push(q);
    }
    return questions;
  }

  /* ---------- 判题 ---------- */

  /** 实体题：答出全部条目。对错与输入顺序无关；返回 答对/写错/漏答 三类。 */
  function gradeEntity(q, inputs) {
    const user = dedupeNames(inputs);
    const userKeys = user.map(normalizeText);
    const matched = q.answers.filter((a) => userKeys.indexOf(normalizeText(a)) !== -1);
    const wrong = user.filter((u) => q.answers.map(normalizeText).indexOf(normalizeText(u)) === -1);
    const missed = q.answers.filter((a) => userKeys.indexOf(normalizeText(a)) === -1);
    return {
      correct: wrong.length === 0 && missed.length === 0,
      matched,
      wrong,
      missed,
      allAnswers: q.answers,
    };
  }

  /** 条目题：多答案，答出任意一个对应实体即对。 */
  function gradeItem(q, input) {
    const key = normalizeText(input);
    const matched = q.answers.find((a) => normalizeText(a) === key) || null;
    return { correct: !!matched, matched, allAnswers: q.answers };
  }

  /* ---------- 练习会话 ---------- */

  function currentQuestion(session) {
    return session.order[session.index];
  }

  function createSession(deck, mode, extraPool = null, scope = 'all') {
    const pool = extraPool ? extraPool.slice() : buildPool(deck, mode, scope);
    if (!pool.length) return null;
    return {
      id: uid('s_'),
      mode,
      scope,
      startedAt: nowIso(),
      updatedAt: nowIso(),
      deckRevision: deck.updatedAt,
      pool,
      order: shuffle(pool),
      round: 1,
      index: 0,
      answered: [],
      wrong: [],
      counts: { total: 0, correct: 0, wrong: 0, giveUp: 0 },
      finished: false,
    };
  }

  /** 取下一题；一轮耗尽则静默进入下一轮（跨轮首题避免与上轮末题相同）。 */
  function nextQuestion(session) {
    if (session.index >= session.order.length) {
      session.round += 1;
      const last = session.order[session.order.length - 1];
      const order = shuffle(session.pool);
      if (order.length > 1 && order[0].id === last.id) {
        const j = 1 + Math.floor(Math.random() * (order.length - 1));
        const tmp = order[0];
        order[0] = order[j];
        order[j] = tmp;
      }
      session.order = order;
      session.index = 0;
    }
    return session.order[session.index];
  }

  function answerCurrent(session, result, gaveUp) {
    const q = currentQuestion(session);
    session.answered.push({
      qid: q.id,
      prompt: q.prompt,
      type: q.type,
      answers: q.answers,
      result,
      gaveUp: !!gaveUp,
      at: nowIso(),
    });
    if (result.correct) {
      session.counts.correct += 1;
    } else {
      session.counts.wrong += 1;
      if (gaveUp) session.counts.giveUp += 1;
      if (!session.wrong.some((w) => w.id === q.id)) session.wrong.push(q);
    }
    session.counts.total += 1;
    session.index += 1;
    session.updatedAt = nowIso();
    return session;
  }

  function finishSession(session) {
    session.finished = true;
    session.endedAt = nowIso();
    const start = Date.parse(session.startedAt);
    const end = Date.parse(session.endedAt);
    session.durationSec = Number.isFinite(start) && Number.isFinite(end)
      ? Math.max(0, Math.round((end - start) / 1000))
      : 0;
    return session;
  }

  /* ---------- 错题库（跨会话累积） ---------- */

  /** 把一次会话的错题并入错题库：按题目 id 去重，保留原顺序，追加新错题。 */
  function mergeWrongBank(bank, wrongs) {
    const out = (Array.isArray(bank) ? bank : []).slice();
    const seen = new Set();
    for (const q of out) {
      if (q && q.id !== undefined) seen.add(q.id);
    }
    for (const q of wrongs || []) {
      if (!q || seen.has(q.id)) continue;
      seen.add(q.id);
      out.push(q);
    }
    return out;
  }

  /** 错题库各电压等级题数（按国标顺序，仅含有错题的等级）。 */
  function bankCountsByLevel(bank) {
    const counts = {};
    for (const q of bank || []) {
      if (!q || VOLTAGE_LEVELS.indexOf(q.voltage) === -1) continue;
      counts[q.voltage] = (counts[q.voltage] || 0) + 1;
    }
    return VOLTAGE_LEVELS
      .filter((lv) => counts[lv])
      .map((lv) => ({ voltage: lv, count: counts[lv] }));
  }

  return {
    APP_VERSION,
    SCHEMA_VERSION,
    VOLTAGE_LEVELS,
    kV,
    isLevel,
    uid,
    nowIso,
    normalizeText,
    dedupeNames,
    newDeck,
    newData,
    upsertEntity,
    renameEntity,
    deleteEntity,
    renameItem,
    deleteItem,
    addItems,
    clearEntities,
    mergeEntities,
    deckStats,
    levelStats,
    buildPool,
    buildEntityQuestions,
    buildItemQuestions,
    gradeEntity,
    gradeItem,
    createSession,
    currentQuestion,
    nextQuestion,
    answerCurrent,
    finishSession,
    mergeWrongBank,
    bankCountsByLevel,
  };
})();

if (typeof window !== 'undefined') window.Core = Core;
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
