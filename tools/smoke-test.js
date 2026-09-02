/* smoke-test.js — 核心逻辑冒烟测试（Node 直接运行：node tools/smoke-test.js）。
 * 覆盖：文本归一化、同名实体合并、多答案条目、判题、轮次循环、导入导出、
 *       电压等级（分层建题/统计/错题库）、schema v1→v2 迁移、范围导入导出、
 *       加密导出/导入（真 AES-256-GCM + PBKDF2，Node 内置 WebCrypto）。
 * 任何对 js/*.js 的改动都必须保证本测试全绿。 */
'use strict';

// 模拟浏览器 localStorage（storage.js 依赖）
global.localStorage = {
  _m: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._m, k) ? this._m[k] : null; },
  setItem(k, v) { this._m[k] = String(v); },
  removeItem(k) { delete this._m[k]; },
};

const Core = require('../js/core.js');
const CryptoModule = require('../js/crypto.js');
const Storage = require('../js/storage.js');

let passed = 0;
let failed = 0;

function eq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(msg + '：期望 ' + b + '，实际 ' + a);
}

function ok(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function throwsAsync(fn, msg) {
  let threw = false;
  try {
    await fn();
  } catch (err) {
    threw = true;
  }
  if (!threw) throw new Error(msg + '：应当抛错但没有');
}

function throws(fn, msg) {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
  }
  if (!threw) throw new Error(msg + '：应当抛错但没有');
}

async function t(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ✓', name);
  } catch (e) {
    failed += 1;
    console.error('  ✗', name, '—', e.message);
  }
}

function sampleDeck() {
  let dk = Core.newDeck();
  dk = Core.upsertEntity(dk, '甲变电站', ['甲一线', '共线'], null, '35');
  dk = Core.upsertEntity(dk, '甲变电站', ['甲二线', '甲一线'], null, '35'); // 同名站第二次录入（录入层允许重复）
  dk = Core.upsertEntity(dk, '乙变电站', ['共线', '乙一线'], null, '35');
  return dk;
}

// 双电压等级：35kV 甲站(甲一线/共线)；110kV 同名甲站(乙一线)、丙站(共线)
function twoLevelDeck() {
  let dk = Core.newDeck();
  dk = Core.upsertEntity(dk, '甲变电站', ['甲一线', '共线'], null, '35');
  dk = Core.upsertEntity(dk, '甲变电站', ['乙一线'], null, '110');
  dk = Core.upsertEntity(dk, '丙变电站', ['共线'], null, '110');
  return dk;
}

async function main() {
  console.log('== 文本归一化 ==');
  await t('去空白 + 全角转半角 + 剥离线后缀', () => {
    eq(Core.normalizeText('  甲　一 线 '), '甲一', '甲一线');
    eq(Core.normalizeText('ＡＢＣ线'), 'abc', '全角ABC线');
    eq(Core.normalizeText('乙变电站'), '乙变电', '变电站后缀');
    eq(Core.normalizeText('xx Road'), 'xxroad', '英文路名');
  });

  console.log('== 题库生成 ==');
  const dk = sampleDeck();

  await t('同名实体合并后只出一道题，条目取并集', () => {
    const ep = Core.buildPool(dk, 'entity');
    eq(ep.length, 2, '实体题数');
    const jia = ep.find((q) => q.prompt === '甲变电站');
    ok(jia, '存在甲变电站题');
    eq(jia.answers.slice().sort(), ['共线', '甲一线', '甲二线'].sort(), '甲站合并条目');
  });

  await t('条目题按名称合并，多答案条目携带全部对应实体', () => {
    const ip = Core.buildPool(dk, 'item');
    eq(ip.length, 4, '条目题数');
    const gong = ip.find((q) => q.prompt === '共线');
    ok(gong, '存在共线题');
    eq(gong.answers.slice().sort(), ['乙变电站', '甲变电站'].sort(), '共线多答案');
  });

  await t('混合题池 = 实体题 + 条目题', () => {
    eq(Core.buildPool(dk, 'mixed').length, 6, '混合题数');
  });

  await t('混合题池同时包含两种题型（回归 v0.2.0 显示错位问题）', () => {
    const mixed = Core.buildPool(dk, 'mixed');
    ok(mixed.some((q) => q.type === 'entity'), '混合应含实体题');
    ok(mixed.some((q) => q.type === 'item'), '混合应含条目题');
  });

  await t('answerCurrent 后 currentQuestion 指向下一题（结果页必须用已答题目渲染）', () => {
    const s = Core.createSession(dk, 'mixed');
    const first = Core.currentQuestion(s);
    Core.answerCurrent(s, { correct: true }, false);
    ok(Core.currentQuestion(s).id !== first.id, '索引已推进到下一题');
  });

  console.log('== 判题 ==');
  const jiaQ = Core.buildPool(dk, 'entity').find((q) => q.prompt === '甲变电站');
  const gongQ = Core.buildPool(dk, 'item').find((q) => q.prompt === '共线');

  await t('实体题：全部答对（与顺序无关）', () => {
    const r = Core.gradeEntity(jiaQ, ['甲二线', '共线', '甲一线']);
    ok(r.correct, '应判对');
    eq(r.matched.length, 3, '答对数');
    eq(r.wrong.length, 0, '写错数');
    eq(r.missed.length, 0, '漏答数');
  });

  await t('实体题：漏答检测', () => {
    const r = Core.gradeEntity(jiaQ, ['共线', '甲一线']);
    ok(!r.correct, '应判错');
    eq(r.missed, ['甲二线'], '漏答');
  });

  await t('实体题：写错检测', () => {
    const r = Core.gradeEntity(jiaQ, ['共线', '甲一线', '甲二线', '乙一线']);
    ok(!r.correct, '应判错');
    eq(r.wrong, ['乙一线'], '写错');
  });

  await t('实体题：输入归一化（空格/后缀）后判对', () => {
    const r = Core.gradeEntity(jiaQ, [' 共线 ', '甲一线', '甲二线']);
    ok(r.correct, '归一化后应判对');
  });

  await t('条目题：多答案答任意一个都对', () => {
    ok(Core.gradeItem(gongQ, '乙变电站').correct, '乙变电站应判对');
    ok(Core.gradeItem(gongQ, '甲 变电站').correct, '甲变电站（带空格）应判对');
  });

  await t('条目题：无关答案判错', () => {
    ok(!Core.gradeItem(gongQ, '丙变电站').correct, '丙变电站应判错');
  });

  console.log('== 电压等级 ==');
  const two = twoLevelDeck();

  await t('电压等级常量 / kV / isLevel', () => {
    eq(Core.VOLTAGE_LEVELS, ['35', '66', '110', '220', '330', '500'], '国标等级序列');
    eq(Core.kV('110'), '110kV', 'kV 展示');
    ok(Core.isLevel('500'), '500 是合法等级');
    ok(!Core.isLevel('10'), '10 不是合法等级');
  });

  await t('upsertEntity：非法等级抛错，更新不改等级', () => {
    let d = Core.newDeck();
    throws(() => Core.upsertEntity(d, '站', ['线'], null, '10'), '非法等级');
    d = Core.upsertEntity(d, '甲变电站', ['甲一线'], null, '35');
    const eid = d.entities[0].id;
    d = Core.upsertEntity(d, '甲变电站', ['甲二线'], eid, '110'); // 更新路径：电压参数被忽略
    eq(d.entities[0].voltage, '35', '更新不改等级');
    eq(d.entities[0].items.length, 1, '条目已更新');
  });

  await t('levelStats：仅含有线路的等级、按国标顺序', () => {
    let dk = Core.newDeck();
    dk = Core.upsertEntity(dk, '甲站', ['甲一线'], null, '110');
    dk = Core.upsertEntity(dk, '乙站', ['乙一线'], null, '35');
    dk = Core.upsertEntity(dk, '空站', [], null, '220'); // 无线路：不进统计
    const st = Core.levelStats(dk);
    eq(st.map((x) => x.voltage), ['35', '110'], '只含有线路的等级且有序');
    eq(st[0].itemCount, 1, '35kV 线路数');
    eq(st[1].entityCount, 1, '110kV 变电站数');
  });

  await t('单等级题库不混入其他等级', () => {
    const p35 = Core.buildPool(two, 'entity', '35');
    eq(p35.length, 1, '35kV 实体题数');
    eq(p35[0].id, 'e:35:' + Core.normalizeText('甲变电站'), 'id 带等级');
    eq(p35[0].voltage, '35', '题带等级字段');
    const p110 = Core.buildPool(two, 'entity', '110');
    eq(p110.length, 2, '110kV 实体题数');
  });

  await t('同名站跨等级 = 两道独立实体题', () => {
    const all = Core.buildPool(two, 'entity', 'all');
    const jia = all.filter((q) => q.prompt === '甲变电站');
    eq(jia.length, 2, '同名站两道题');
    eq(jia.map((q) => q.id).sort(),
      ['e:35:' + Core.normalizeText('甲变电站'), 'e:110:' + Core.normalizeText('甲变电站')].sort(),
      'id 各带等级');
  });

  await t('条目题答案仅含本等级变电站', () => {
    const i35 = Core.buildPool(two, 'item', '35').find((q) => q.prompt === '共线');
    eq(i35.answers, ['甲变电站'], '35kV 共线只答 35kV 甲站');
    const i110 = Core.buildPool(two, 'item', '110').find((q) => q.prompt === '共线');
    eq(i110.answers, ['丙变电站'], '110kV 共线只答 110kV 丙站');
  });

  await t('all 并集 = 各等级题库之和，按国标顺序分块', () => {
    const all = Core.buildPool(two, 'mixed', 'all');
    eq(all.length, 7, '35(3) + 110(4) = 7');
    ok(all.slice(0, 3).every((q) => q.voltage === '35'), '35kV 块在前');
    ok(all.slice(3).every((q) => q.voltage === '110'), '110kV 块在后');
    eq(all[0].type, 'entity', '等级块内实体题在前');
  });

  await t('会话记录范围 scope', () => {
    const s = Core.createSession(two, 'mixed', null, '110');
    eq(s.scope, '110', '范围已写入会话');
    eq(Core.createSession(two, 'entity').scope, 'all', '默认全部');
  });

  await t('mergeWrongBank：跨范围同题去重', () => {
    const w35 = Core.buildPool(two, 'entity', '35')[0];
    const wAll = Core.buildPool(two, 'entity', 'all').find((q) => q.id === w35.id);
    ok(wAll, '全部范围含同 id 题目');
    let bank = Core.mergeWrongBank([], [w35]);
    bank = Core.mergeWrongBank(bank, [wAll]); // 全部范围再错同一题
    eq(bank.length, 1, '跨范围同题只留一条');
    const other = Core.buildPool(two, 'entity', '110')[0];
    bank = Core.mergeWrongBank(bank, [other]);
    eq(bank.length, 2, '新错题追加');
  });

  await t('bankCountsByLevel 按国标顺序统计', () => {
    const q35 = Core.buildPool(two, 'entity', '35')[0];
    const q110 = Core.buildPool(two, 'entity', '110')[0];
    const bank = [q110, q35];
    eq(Core.bankCountsByLevel(bank),
      [{ voltage: '35', count: 1 }, { voltage: '110', count: 1 }], '排序与计数');
  });

  await t('错题重练按等级过滤', () => {
    const q35 = Core.buildPool(two, 'entity', '35')[0];
    const q110 = Core.buildPool(two, 'entity', '110')[0];
    const filtered = [q35, q110].filter((q) => q.voltage === '35');
    eq(filtered.length, 1, '仅 35kV 错题');
    eq(filtered[0].id, q35.id, '过滤正确');
  });

  console.log('== 练习会话与轮次 ==');
  await t('一轮内不重复覆盖全部题，轮末无缝进入下一轮且跨轮首题不同', () => {
    const s = Core.createSession(dk, 'mixed');
    eq(s.order.length, 6, '一轮题数');
    const seen = [];
    for (let i = 0; i < 6; i++) {
      const q = Core.nextQuestion(s);
      ok(seen.indexOf(q.id) === -1, '轮内出现重复题：' + q.id);
      seen.push(q.id);
      Core.answerCurrent(s, { correct: i % 2 === 0 }, false);
    }
    eq(s.round, 1, '仍在第一轮');
    eq(s.counts.total, 6, '已答 6 题');
    eq(s.counts.correct, 3, '答对 3 题');
    const q7 = Core.nextQuestion(s);
    eq(s.round, 2, '已进入第二轮');
    ok(q7.id !== seen[5], '跨轮首题与上轮末题相同');
  });

  await t('错题收集与 give-up 计数', () => {
    const s = Core.createSession(dk, 'item');
    const q = Core.nextQuestion(s);
    Core.answerCurrent(s, Core.gradeItem(q, '不存在的变电站'), false);
    Core.answerCurrent(s, { correct: false, matched: null, allAnswers: [] }, true);
    eq(s.wrong.length, 2, '错题数');
    eq(s.counts.giveUp, 1, '放弃数');
  });

  console.log('== 存储与导入导出 ==');
  await t('录入与统计', () => {
    Storage.resetAll();
    Storage.addEntity('甲变电站', ['甲一线', '共线']);
    Storage.addEntity('乙变电站', ['共线']);
    const st = Core.deckStats(Storage.activeDeck());
    eq(st.entityCount, 2, '实体数');
    eq(st.itemCount, 3, '去重后条目数');
  });

  await t('文本导出 → 文本导入还原（旧明文兼容，导入需指定等级）', () => {
    const text = Storage.exportText();
    ok(text.indexOf('【变电站】甲变电站') !== -1, '文本包含站头');
    Storage.resetAll();
    const st = Storage.importText(text, '35');
    eq(st.entityCount, 2, '导入后实体数');
    eq(st.itemCount, 3, '导入后条目数');
    ok(Storage.activeDeck().entities.every((e) => e.voltage === '35'), '导入实体为 35kV');
  });

  await t('JSON 导出 → JSON 导入还原（旧明文兼容）', () => {
    const json = Storage.exportJson();
    Storage.resetAll();
    const st = Storage.importJson(json);
    eq(st.entityCount, 2, '导入后实体数');
    eq(st.itemCount, 3, '导入后条目数');
  });

  await t('练习进度保存与恢复', () => {
    Storage.resetAll();
    Storage.addEntity('甲变电站', ['甲一线']);
    const s = Core.createSession(Storage.activeDeck(), 'entity');
    Core.nextQuestion(s);
    Core.answerCurrent(s, { correct: true }, false);
    Storage.savePractice(s);
    const restored = Storage.load().practice;
    ok(restored && restored.counts.total === 1, '进度已持久化');
  });

  await t('会话结算合并进错题库（跨会话累积）', () => {
    Storage.resetAll();
    Storage.addEntity('甲变电站', ['甲一线']);
    const s = Core.createSession(Storage.activeDeck(), 'entity');
    const q = Core.nextQuestion(s);
    Core.answerCurrent(s, { correct: false, matched: [], wrong: [], missed: q.answers, allAnswers: q.answers }, false);
    Core.finishSession(s);
    Storage.saveSessionSummary(s);
    eq(Storage.load().wrongBank.length, 1, '错题库累积 1 条');
    const s2 = Core.createSession(Storage.activeDeck(), 'entity');
    const q2 = Core.nextQuestion(s2);
    Core.answerCurrent(s2, { correct: false, matched: [], wrong: [], missed: q2.answers, allAnswers: q2.answers }, false);
    Core.finishSession(s2);
    Storage.saveSessionSummary(s2);
    eq(Storage.load().wrongBank.length, 1, '同题再次错误不重复累积');
    Storage.clearWrongBank();
    eq(Storage.load().wrongBank.length, 0, '清空错题库');
    eq(Storage.load().lastWrongQuestions.length, 0, '旧字段同步清空');
  });

  console.log('== 迁移 v1→v2 ==');
  const legacyData = () => JSON.stringify({
    schemaVersion: 1,
    appVersion: '0.2.1',
    activeDeckId: 'main',
    decks: [{
      id: 'main', title: '变电站 ↔ 出线', type: 'entity-to-items',
      entityLabel: '变电站', itemLabel: '线路',
      createdAt: '2026-08-23T00:00:00.000Z', updatedAt: '2026-08-23T00:00:00.000Z',
      entities: [
        {
          id: 'e_1', name: '甲变电站',
          items: [{ id: 'i_1', name: '甲一线' }],
          createdAt: '2026-08-23T00:00:00.000Z', updatedAt: '2026-08-23T00:00:00.000Z',
        },
      ],
    }],
    practice: {
      id: 's_1', mode: 'mixed',
      startedAt: '2026-08-23T00:00:00.000Z', updatedAt: '2026-08-23T00:00:00.000Z',
      deckRevision: '2026-08-23T00:00:00.000Z', round: 1, index: 0, finished: false,
      pool: [{ id: 'e:甲变电站', type: 'entity', prompt: '甲变电站', answers: ['甲一线'], promptLabel: '变电站', answerLabel: '线路' }],
      order: [{ id: 'e:甲变电站', type: 'entity', prompt: '甲变电站', answers: ['甲一线'], promptLabel: '变电站', answerLabel: '线路' }],
      answered: [{
        qid: 'e:甲变电站', prompt: '甲变电站', type: 'entity', answers: ['甲一线'],
        result: { correct: false }, gaveUp: false, at: '2026-08-23T00:00:00.000Z',
      }],
      wrong: [],
      counts: { total: 1, correct: 0, wrong: 1, giveUp: 0 },
    },
    lastSession: null,
    lastWrongQuestions: [{
      id: 'e:甲变电站', type: 'entity', prompt: '甲变电站', answers: ['甲一线'],
      promptLabel: '变电站', answerLabel: '线路',
    }],
  });

  await t('v1 → v2：实体默认 35kV、错题库播种、id 重写', () => {
    Storage.importJson(legacyData());
    const d = Storage.load();
    eq(d.schemaVersion, 2, 'schema 已升 v2');
    eq(d.decks[0].entities[0].voltage, '35', '实体默认 35kV');
    eq(d.wrongBank.length, 1, '错题库已播种');
    eq(d.wrongBank[0].id, 'e:35:甲变电站', '错题 id 重写（保留原始名称段）');
    eq(d.wrongBank[0].voltage, '35', '错题等级补齐');
    eq(d.practice.pool[0].id, 'e:35:甲变电站', '续练题目 id 重写');
    eq(d.practice.answered[0].qid, 'e:35:甲变电站', '已答记录 qid 重写');
  });

  await t('v1 → v2：名称含冒号的旧 id 不重写（guard）', () => {
    const legacy = JSON.parse(legacyData());
    legacy.lastWrongQuestions[0].id = 'e:甲:乙变电站';
    Storage.importJson(JSON.stringify(legacy));
    const d = Storage.load();
    eq(d.wrongBank[0].id, 'e:甲:乙变电站', '含冒号 id 原样保留');
    eq(d.wrongBank[0].voltage, '35', '等级字段仍补齐');
  });

  console.log('== 范围导入导出 ==');
  await t('范围导出：单等级干净数据 / 全部导出含错题库', () => {
    Storage.resetAll();
    Storage.addEntity('甲变电站', ['甲一线', '共线'], '35');
    Storage.addEntity('甲变电站', ['乙一线'], '110');
    Storage.addEntity('丙变电站', ['共线'], '110');
    const parsed = JSON.parse(Storage.exportJson('110'));
    ok(parsed.decks[0].entities.every((e) => e.voltage === '110'), '仅 110kV 实体');
    eq(parsed.decks[0].entities.length, 2, '110kV 实体数');
    ok(parsed.wrongBank === undefined, '不含错题库');
    ok(parsed.practice === undefined, '不含练习进度');
    const all = JSON.parse(Storage.exportJson('all'));
    ok(Array.isArray(all.wrongBank), '全部导出含错题库');
    eq(all.decks[0].entities.length, 3, '全部实体数');
  });

  await t('范围导入：filterLevel 只导入该等级', () => {
    const json = Storage.exportJson('all');
    Storage.resetAll();
    const st = Storage.importPrepared(json, { filterLevel: '110' });
    eq(st.entityCount, 2, '仅 110kV 两个站');
    ok(Storage.activeDeck().entities.every((e) => e.voltage === '110'), '实体等级正确');
  });

  await t('无等级 JSON 导入：assignLevel 分配等级并剥离运行时字段', () => {
    Storage.importPrepared(legacyData(), { assignLevel: '220' });
    const d = Storage.load();
    eq(d.decks[0].entities[0].voltage, '220', '全部实体归 220kV');
    eq(d.wrongBank.length, 0, '源错题被剥离');
    eq(d.practice, null, '源练习进度被剥离');
  });

  await t('明文文本导入：指定等级 + 非法等级抛错', () => {
    Storage.resetAll();
    Storage.addEntity('甲变电站', ['甲一线', '共线'], '35');
    Storage.addEntity('甲变电站', ['乙一线'], '110');
    Storage.addEntity('丙变电站', ['共线'], '110');
    const text = Storage.exportText();
    Storage.resetAll();
    const st = Storage.importText(text, '66');
    eq(st.entityCount, 2, '同名站合并后实体数');
    eq(st.itemCount, 4, '合并后条目数（甲站 3 条 + 丙站 1 条）');
    ok(Storage.activeDeck().entities.every((e) => e.voltage === '66'), '实体等级 66kV');
    throws(() => Storage.importText(text, '10'), '非法等级');
  });

  await t('inspectImport：识别有等级/无等级/明文文本', async () => {
    Storage.resetAll();
    Storage.addEntity('甲变电站', ['甲一线'], '35');
    Storage.addEntity('丙变电站', ['丙一线'], '110');
    const leveled = await Storage.inspectImport(Storage.exportJson('all'));
    eq(leveled.kind, 'leveled', '新格式识别为有等级');
    eq(leveled.levels, ['35', '110'], '等级列表有序');
    eq(leveled.entityCount, 2, '实体统计');
    const legacy = await Storage.inspectImport(legacyData());
    eq(legacy.kind, 'level-less', 'v1 JSON 识别为无等级');
    const txt = await Storage.inspectImport(Storage.exportText());
    eq(txt.kind, 'level-less', '明文文本识别为无等级');
    eq(txt.entityCount, 2, '文本实体统计');
  });

  console.log('== 加密导出 / 导入 ==');

  await t('WebCrypto 可用', () => {
    ok(CryptoModule.isSupported(), 'crypto.subtle 应可用');
  });

  await t('加密信封 → 解密还原（JSON 通道）', async () => {
    const plain = '{"schemaVersion":1,"测试":"变电站机密数据"}';
    const envelope = await CryptoModule.encrypt(plain, 'pw-12345678');
    eq(envelope.format, 'memorydrill.encrypted', '信封格式');
    eq(envelope.version, 1, '信封版本');
    const back = await CryptoModule.decrypt(envelope, 'pw-12345678');
    eq(back, plain, '解密还原');
  });

  await t('同一明文两次加密产生不同密文（随机盐/IV）', async () => {
    const e1 = await CryptoModule.encrypt('abc', 'pw-12345678');
    const e2 = await CryptoModule.encrypt('abc', 'pw-12345678');
    ok(e1.kdf.salt !== e2.kdf.salt, '盐应不同');
    ok(e1.cipher.data !== e2.cipher.data, '密文应不同');
  });

  await t('格式识别：加密文本/加密JSON/明文JSON/明文文本', () => {
    eq(CryptoModule.detect('MDENC1:eyJmb3JtYXQiOiJtZW1vcnlkcmlsbC5lbmNyeXB0ZWQifQ=='), 'encrypted-text', '加密文本');
    eq(CryptoModule.detect('{"format":"memorydrill.encrypted","version":1}'), 'encrypted-json', '加密JSON');
    eq(CryptoModule.detect('{"schemaVersion":1,"decks":[]}'), 'plain-json', '明文JSON');
    eq(CryptoModule.detect('【变电站】甲变电站\n甲一线'), 'plain-text', '明文文本');
  });

  await t('加密文本通道 → 解密还原', async () => {
    const txt = await CryptoModule.encryptToText('机密明文', 'pw-12345678');
    ok(txt.indexOf('MDENC1:') === 0, '文本前缀');
    eq(await CryptoModule.decryptAny(txt, 'pw-12345678'), '机密明文', '文本通道还原');
  });

  await t('错误密码解密失败', async () => {
    const env = await CryptoModule.encrypt('机密', 'correct-password');
    await throwsAsync(() => CryptoModule.decrypt(env, 'wrong-password'), '错误密码');
  });

  await t('篡改密文被 GCM 完整性校验拦截', async () => {
    const env = await CryptoModule.encrypt('机密', 'pw-12345678');
    const tampered = JSON.parse(JSON.stringify(env));
    const data = tampered.cipher.data;
    tampered.cipher.data = (data.charAt(0) === 'A' ? 'B' : 'A') + data.slice(1);
    await throwsAsync(() => CryptoModule.decrypt(tampered, 'pw-12345678'), '篡改检测');
  });

  await t('加密格式版本过高被拒绝', async () => {
    const env = await CryptoModule.encrypt('机密', 'pw-12345678');
    env.version = 999;
    await throwsAsync(() => CryptoModule.decrypt(env, 'pw-12345678'), '版本检测');
  });

  await t('Storage 加密 JSON 导出 → 自动识别 → 密码导入还原', async () => {
    Storage.resetAll();
    Storage.addEntity('甲变电站', ['甲一线', '共线']);
    Storage.addEntity('乙变电站', ['共线']);
    const enc = await Storage.exportEncryptedJson('pw-12345678');
    eq(Storage.detectFormat(enc), 'encrypted-json', '识别加密JSON');
    Storage.resetAll();
    const st = await Storage.importAny(enc, 'pw-12345678');
    eq(st.entityCount, 2, '解密导入后实体数');
    eq(st.itemCount, 3, '解密导入后条目数');
  });

  await t('Storage 加密文本导出 → 密码导入还原', async () => {
    Storage.resetAll();
    Storage.addEntity('丙变电站', ['丙一线']);
    const enc = await Storage.exportEncryptedText('pw-12345678');
    eq(Storage.detectFormat(enc), 'encrypted-text', '识别加密文本');
    Storage.resetAll();
    const st = await Storage.importAny(enc, 'pw-12345678');
    eq(st.entityCount, 1, '解密导入后实体数');
  });

  await t('加密范围导出（110kV）→ 导入还原', async () => {
    Storage.resetAll();
    Storage.addEntity('甲变电站', ['甲一线'], '35');
    Storage.addEntity('丙变电站', ['丙一线'], '110');
    const enc = await Storage.exportEncryptedText('pw-12345678', '110');
    Storage.resetAll();
    const st = await Storage.importAny(enc, 'pw-12345678');
    eq(st.entityCount, 1, '仅 110kV 站');
    eq(Storage.activeDeck().entities[0].voltage, '110', '等级正确');
  });

  await t('加密导入密码错误时报错且不覆盖本地数据', async () => {
    Storage.resetAll();
    Storage.addEntity('丁变电站', ['丁一线']);
    const enc = await Storage.exportEncryptedJson('pw-12345678');
    await throwsAsync(() => Storage.importAny(enc, 'wrong-password'), '错误密码导入');
    eq(Core.deckStats(Storage.activeDeck()).entityCount, 1, '本地数据未被覆盖');
  });

  console.log('');
  console.log('结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('测试运行异常：', err);
  process.exit(1);
});
