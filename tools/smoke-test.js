/* smoke-test.js — 核心逻辑冒烟测试（Node 直接运行：node tools/smoke-test.js）。
 * 覆盖：文本归一化、同名实体合并、多答案条目、判题、轮次循环、导入导出、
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
  dk = Core.upsertEntity(dk, '甲变电站', ['甲一线', '共线']);
  dk = Core.upsertEntity(dk, '甲变电站', ['甲二线', '甲一线']); // 同名站第二次录入（录入层允许重复）
  dk = Core.upsertEntity(dk, '乙变电站', ['共线', '乙一线']);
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

  await t('文本导出 → 文本导入还原（旧明文兼容）', () => {
    const text = Storage.exportText();
    ok(text.indexOf('【变电站】甲变电站') !== -1, '文本包含站头');
    Storage.resetAll();
    const st = Storage.importText(text);
    eq(st.entityCount, 2, '导入后实体数');
    eq(st.itemCount, 3, '导入后条目数');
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
