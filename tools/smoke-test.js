/* smoke-test.js — 核心逻辑冒烟测试（Node 直接运行：node tools/smoke-test.js）。
 * 覆盖：文本归一化、同名实体合并、多答案条目、判题、轮次循环、导入导出。
 * 任何对 js/core.js / js/storage.js 的改动都必须保证本测试全绿。 */
'use strict';

// 模拟浏览器 localStorage（storage.js 依赖）
global.localStorage = {
  _m: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._m, k) ? this._m[k] : null; },
  setItem(k, v) { this._m[k] = String(v); },
  removeItem(k) { delete this._m[k]; },
};

const Core = require('../js/core.js');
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

function t(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ✓', name);
  } catch (e) {
    failed += 1;
    console.error('  ✗', name, '—', e.message);
  }
}

console.log('== 文本归一化 ==');
t('去空白 + 全角转半角 + 剥离线后缀', () => {
  eq(Core.normalizeText('  甲　一 线 '), '甲一', '甲一线');
  eq(Core.normalizeText('ＡＢＣ线'), 'abc', '全角ABC线');
  eq(Core.normalizeText('乙变电站'), '乙变电', '变电站后缀');
  eq(Core.normalizeText('xx Road'), 'xxroad', '英文路名');
});

console.log('== 题库生成 ==');

function sampleDeck() {
  let dk = Core.newDeck();
  dk = Core.upsertEntity(dk, '甲变电站', ['甲一线', '共线']);
  dk = Core.upsertEntity(dk, '甲变电站', ['甲二线', '甲一线']); // 同名站第二次录入（录入层允许重复）
  dk = Core.upsertEntity(dk, '乙变电站', ['共线', '乙一线']);
  return dk;
}

const dk = sampleDeck();

t('同名实体合并后只出一道题，条目取并集', () => {
  const ep = Core.buildPool(dk, 'entity');
  eq(ep.length, 2, '实体题数');
  const jia = ep.find((q) => q.prompt === '甲变电站');
  ok(jia, '存在甲变电站题');
  eq(jia.answers.slice().sort(), ['共线', '甲一线', '甲二线'].sort(), '甲站合并条目');
});

t('条目题按名称合并，多答案条目携带全部对应实体', () => {
  const ip = Core.buildPool(dk, 'item');
  eq(ip.length, 4, '条目题数');
  const gong = ip.find((q) => q.prompt === '共线');
  ok(gong, '存在共线题');
  eq(gong.answers.slice().sort(), ['乙变电站', '甲变电站'].sort(), '共线多答案');
});

t('混合题池 = 实体题 + 条目题', () => {
  eq(Core.buildPool(dk, 'mixed').length, 6, '混合题数');
});

console.log('== 判题 ==');

const jiaQ = Core.buildPool(dk, 'entity').find((q) => q.prompt === '甲变电站');
const gongQ = Core.buildPool(dk, 'item').find((q) => q.prompt === '共线');

t('实体题：全部答对（与顺序无关）', () => {
  const r = Core.gradeEntity(jiaQ, ['甲二线', '共线', '甲一线']);
  ok(r.correct, '应判对');
  eq(r.matched.length, 3, '答对数');
  eq(r.wrong.length, 0, '写错数');
  eq(r.missed.length, 0, '漏答数');
});

t('实体题：漏答检测', () => {
  const r = Core.gradeEntity(jiaQ, ['共线', '甲一线']);
  ok(!r.correct, '应判错');
  eq(r.missed, ['甲二线'], '漏答');
});

t('实体题：写错检测', () => {
  const r = Core.gradeEntity(jiaQ, ['共线', '甲一线', '甲二线', '乙一线']);
  ok(!r.correct, '应判错');
  eq(r.wrong, ['乙一线'], '写错');
});

t('实体题：输入归一化（空格/后缀）后判对', () => {
  const r = Core.gradeEntity(jiaQ, [' 共线 ', '甲一线', '甲二线']);
  ok(r.correct, '归一化后应判对');
});

t('条目题：多答案答任意一个都对', () => {
  ok(Core.gradeItem(gongQ, '乙变电站').correct, '乙变电站应判对');
  ok(Core.gradeItem(gongQ, '甲 变电站').correct, '甲变电站（带空格）应判对');
});

t('条目题：无关答案判错', () => {
  ok(!Core.gradeItem(gongQ, '丙变电站').correct, '丙变电站应判错');
});

console.log('== 练习会话与轮次 ==');

t('一轮内不重复覆盖全部题，轮末无缝进入下一轮且跨轮首题不同', () => {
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

t('错题收集与 give-up 计数', () => {
  const s = Core.createSession(dk, 'item');
  const q = Core.nextQuestion(s);
  Core.answerCurrent(s, Core.gradeItem(q, '不存在的变电站'), false);
  Core.answerCurrent(s, { correct: false, matched: null, allAnswers: [] }, true);
  eq(s.wrong.length, 2, '错题数');
  eq(s.counts.giveUp, 1, '放弃数');
});

console.log('== 存储与导入导出 ==');

t('录入与统计', () => {
  Storage.resetAll();
  Storage.addEntity('甲变电站', ['甲一线', '共线']);
  Storage.addEntity('乙变电站', ['共线']);
  const st = Core.deckStats(Storage.activeDeck());
  eq(st.entityCount, 2, '实体数');
  eq(st.itemCount, 3, '去重后条目数');
});

t('文本导出 → 文本导入还原', () => {
  const text = Storage.exportText();
  ok(text.indexOf('【变电站】甲变电站') !== -1, '文本包含站头');
  Storage.resetAll();
  const st = Storage.importText(text);
  eq(st.entityCount, 2, '导入后实体数');
  eq(st.itemCount, 3, '导入后条目数');
});

t('JSON 导出 → JSON 导入还原', () => {
  const json = Storage.exportJson();
  Storage.resetAll();
  const st = Storage.importJson(json);
  eq(st.entityCount, 2, '导入后实体数');
  eq(st.itemCount, 3, '导入后条目数');
});

t('练习进度保存与恢复', () => {
  Storage.resetAll();
  Storage.addEntity('甲变电站', ['甲一线']);
  const s = Core.createSession(Storage.activeDeck(), 'entity');
  Core.nextQuestion(s);
  Core.answerCurrent(s, { correct: true }, false);
  Storage.savePractice(s);
  const restored = Storage.load().practice;
  ok(restored && restored.counts.total === 1, '进度已持久化');
});

console.log('');
console.log('结果：' + passed + ' 通过，' + failed + ' 失败');
process.exit(failed ? 1 : 0);
