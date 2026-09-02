/* app.js — 路由、事件绑定与交互状态（window.App）。
 * 视图渲染在 ui.js；业务状态唯一来源在本文件。 */
'use strict';

(() => {
  const App = window.App = {
    currentView: 'home',
    practice: null,        // 当前练习会话（Core.createSession 的结果，可序列化）
    phase: 'ask',          // 'ask' | 'result'
    lastResult: null,      // 最近一次判题结果
    chips: [],             // 实体题答题过程中已输入的条目
    record: { mode: 'append', name: '', lines: [], level: null }, // level = 本次录入电压等级
    practiceScope: 'all',  // 练习范围：'all' 或具体等级
    overviewLevel: 'all',  // 数据修改当前筛选等级
    exportScope: 'all',    // 设置页导出范围
  };

  /* ---------- 基础 ---------- */

  function deck() {
    return Storage.activeDeck();
  }

  function resetRecordState(mode) {
    App.record = { mode, name: '', lines: [], level: null };
  }

  function gotoView(view, opts = {}) {
    if (view === 'record') {
      // 未选电压等级先回等级选择页
      if (!App.record.level) {
        view = 'record-level';
      } else {
        App.record.mode = opts.recordMode || App.record.mode;
      }
    }
    if (view === 'record-level') {
      App.record.mode = opts.recordMode ||
        (deck().entities.length ? 'append' : 'new');
    }
    const sameView = view === App.currentView;
    App.currentView = view;
    const renderers = {
      home: UI.renderHome,
      modes: UI.renderModes,
      record: UI.renderRecord,
      'record-level': UI.renderRecordLevel,
      'practice-scope': UI.renderPracticeScope,
      'retry-scope': UI.renderRetryScope,
      mindmap: UI.renderMindmap,
      overview: UI.renderOverview,
      practice: UI.renderPractice,
      summary: UI.renderSummary,
      settings: UI.renderSettings,
    };
    (renderers[view] || UI.renderHome)();
    if (!sameView) window.scrollTo({ top: 0 });
  }

  function rerender() {
    gotoView(App.currentView);
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', Storage.getTheme());
  }

  /* ---------- 练习流程 ---------- */

  function startSession(mode, extraPool, scope) {
    const dk = deck();
    const s = Core.createSession(dk, mode, extraPool, scope);
    if (!s) {
      UI.toast('题库为空，请先录入数据', 'warn');
      gotoView('record-level', { recordMode: 'new' });
      return;
    }
    App.practice = s;
    App.phase = 'ask';
    App.lastResult = null;
    App.chips = [];
    Storage.savePractice(s);
    gotoView('practice');
  }

  function startPractice(mode) {
    startSession(mode, null, App.practiceScope);
  }

  function retryWrong(level = 'all') {
    const bank = Storage.load().wrongBank || [];
    const pool = level === 'all' ? bank : bank.filter((q) => q.voltage === level);
    if (!pool.length) {
      UI.toast('暂无错题', 'warn');
      return;
    }
    startSession('retry', pool, level);
  }

  async function resumePractice() {
    const p = Storage.load().practice;
    if (!p) return;
    // 进度自检：结构缺失或题库为空 → 作废；索引越界（上一轮最后一题已答但未取下一题）→ 推进到下一轮
    if (!p || !Array.isArray(p.order) || !p.order.length || !Array.isArray(p.pool) || !p.pool.length) {
      Storage.clearPractice();
      UI.toast('练习进度已失效，请重新开始', 'warn');
      gotoView('modes');
      return;
    }
    if (!Number.isFinite(p.index) || p.index >= p.order.length) Core.nextQuestion(p);
    if (p.deckRevision && deck().updatedAt && p.deckRevision !== deck().updatedAt) {
      const ok = await UI.modal({
        title: '数据已更新',
        message: '练习开始后题库数据被修改过，本次进度将作废。是否重新开始？',
        confirmText: '重新开始',
      });
      if (!ok) return;
      Storage.clearPractice();
      gotoView('modes');
      return;
    }
    Storage.savePractice(p);
    App.practice = p;
    App.phase = 'ask';
    App.lastResult = null;
    App.chips = [];
    gotoView('practice');
  }

  function recordAnswer(result, gaveUp) {
    const s = App.practice;
    if (!s) return;
    const q = Core.currentQuestion(s);
    Core.answerCurrent(s, result, gaveUp);
    App.lastResult = { q, result, gaveUp };
    App.phase = 'result';
    Storage.savePractice(s);
    UI.renderPractice();
  }

  function submitEntity() {
    if (!App.chips.length) {
      UI.toast('请先添加答案', 'warn');
      return;
    }
    const q = Core.currentQuestion(App.practice);
    recordAnswer(Core.gradeEntity(q, App.chips), false);
  }

  function submitItem(form) {
    const v = (form.elements.answer.value || '').trim();
    if (!v) {
      UI.toast('请输入答案', 'warn');
      return;
    }
    const q = Core.currentQuestion(App.practice);
    recordAnswer(Core.gradeItem(q, v), false);
  }

  function giveUp() {
    const s = App.practice;
    if (!s) return;
    const q = Core.currentQuestion(s);
    const result = q.type === 'entity'
      ? { correct: false, matched: [], wrong: [], missed: q.answers, allAnswers: q.answers }
      : { correct: false, matched: null, allAnswers: q.answers };
    recordAnswer(result, true);
  }

  function nextQuestion() {
    const s = App.practice;
    if (!s) return;
    App.phase = 'ask';
    App.lastResult = null;
    App.chips = [];
    Core.nextQuestion(s);
    Storage.savePractice(s);
    UI.renderPractice();
  }

  async function endPractice() {
    const s = App.practice;
    if (!s) return;
    const ok = await UI.modal({
      title: '结束练习',
      message: '将结算本次练习并查看成绩，确定结束吗？',
      confirmText: '结束并查看成绩',
    });
    if (!ok) return;
    Core.finishSession(s);
    Storage.saveSessionSummary(s);
    App.practice = null;
    App.phase = 'ask';
    App.lastResult = null;
    App.chips = [];
    gotoView('summary');
  }

  /* ---------- 录入流程 ---------- */

  function focusRecordLineInput() {
    const input = document.querySelector('form[data-form="record-add-line"] input[name="line"]');
    if (input) input.focus();
  }

  function addRecordLines(arr) {
    let added = 0;
    for (const raw of arr) {
      const n = String(raw).trim();
      if (!n) continue;
      const key = Core.normalizeText(n);
      if (App.record.lines.some((l) => Core.normalizeText(l) === key)) {
        UI.toast('「' + n + '」已存在，已跳过', 'warn');
        continue;
      }
      App.record.lines.push(n);
      added += 1;
    }
    if (added && App.currentView === 'record') UI.renderRecord({ focusStation: false });
    return added;
  }

  async function saveStation() {
    const name = (App.record.name || '').trim();
    if (!name) {
      UI.toast('请先输入' + deck().entityLabel + '名称', 'warn');
      return;
    }
    if (!App.record.lines.length) {
      UI.toast('请至少添加一条' + deck().itemLabel, 'warn');
      return;
    }
    const level = App.record.level;
    if (!Core.isLevel(level)) {
      UI.toast('请先选择电压等级', 'warn');
      gotoView('record-level', { recordMode: App.record.mode });
      return;
    }
    const dk = deck();
    const merged = Core.mergeEntities(dk, level);
    const dup = merged.some((m) => Core.normalizeText(m.name) === Core.normalizeText(name));
    if (dup) {
      const ok = await UI.modal({
        title: '重复提醒',
        message: Core.kV(level) + ' 已存在同名' + dk.entityLabel + '「' + name + '」。仍要保存吗？（出题时仅在' + Core.kV(level) + '内按名称合并）',
        confirmText: '仍要保存',
      });
      if (!ok) return;
    }
    Storage.addEntity(name, App.record.lines, level);
    const count = App.record.lines.length;
    App.record.lines = [];
    App.record.name = '';
    UI.toast('已保存「' + name + '」（' + Core.kV(level) + ' · ' + count + ' 条' + deck().itemLabel + '）', 'success');
    UI.renderRecord();
  }

  async function finishAll() {
    const hasUnsaved = (App.record.name || '').trim() || App.record.lines.length;
    if (hasUnsaved) {
      const ok = await UI.modal({
        title: '退出录入',
        message: '当前表单还有未保存的内容，退出后将丢失。确定退出吗？',
        confirmText: '退出',
        danger: true,
      });
      if (!ok) return;
    }
    App.record.name = '';
    App.record.lines = [];
    const st = Core.deckStats(deck());
    gotoView('home');
    UI.toast('已完成录入：共 ' + st.entityCount + ' 个' + deck().entityLabel +
      '、' + st.itemCount + ' 条' + deck().itemLabel, 'success');
  }

  async function batchPaste() {
    const text = await UI.promptArea('批量粘贴' + deck().itemLabel, {
      message: '每行一条，支持用逗号、顿号、分号分隔。',
      placeholder: '例如：\n甲一线\n甲二线, 甲三线',
    });
    if (!text) return;
    const parts = String(text).split(/[\r\n,，、;；]+/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) {
      UI.toast('没有识别到内容', 'warn');
      return;
    }
    addRecordLines(parts);
    focusRecordLineInput();
    UI.toast('已批量添加', 'success');
  }

  /* ---------- 数据总览操作 ---------- */

  async function editStation(id) {
    const ent = deck().entities.find((e) => e.id === id);
    if (!ent) return;
    const name = await UI.promptText('修改' + deck().entityLabel + '名称', { value: ent.name });
    if (name && name.trim() && name.trim() !== ent.name) {
      Storage.renameEntity(id, name.trim());
      UI.toast('已修改', 'success');
      UI.renderOverview();
    }
  }

  async function deleteStation(id) {
    const ent = deck().entities.find((e) => e.id === id);
    if (!ent) return;
    const ok = await UI.modal({
      title: '删除' + deck().entityLabel,
      message: '确定删除「' + ent.name + '」及其 ' + ent.items.length + ' 条' + deck().itemLabel + '吗？',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    Storage.deleteEntity(id);
    UI.toast('已删除「' + ent.name + '」', 'success');
    UI.renderOverview();
  }

  async function editLine(entityId, itemId) {
    const ent = deck().entities.find((e) => e.id === entityId);
    const it = ent && ent.items.find((x) => x.id === itemId);
    if (!it) return;
    const name = await UI.promptText('修改' + deck().itemLabel + '名称', { value: it.name });
    if (name && name.trim() && name.trim() !== it.name) {
      Storage.renameItem(entityId, itemId, name.trim());
      UI.toast('已修改', 'success');
      UI.renderOverview();
    }
  }

  async function deleteLine(entityId, itemId) {
    const ent = deck().entities.find((e) => e.id === entityId);
    const it = ent && ent.items.find((x) => x.id === itemId);
    if (!it) return;
    const ok = await UI.modal({
      title: '删除' + deck().itemLabel,
      message: '确定删除「' + it.name + '」吗？',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    Storage.deleteItem(entityId, itemId);
    UI.toast('已删除「' + it.name + '」', 'success');
    UI.renderOverview();
  }

  async function addLineToStation(id) {
    const text = await UI.promptArea('添加' + deck().itemLabel, {
      message: '可一次输入多条（每行一条，支持逗号、顿号、分号分隔）。',
    });
    if (!text) return;
    const parts = String(text).split(/[\r\n,，、;；]+/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) {
      UI.toast('没有识别到内容', 'warn');
      return;
    }
    Storage.addItems(id, parts);
    UI.toast('已添加', 'success');
    UI.renderOverview();
  }

  async function clearAll() {
    const ok = await UI.modal({
      title: '清空全部数据',
      message: '将删除所有已保存的记录，且无法恢复。确定吗？',
      confirmText: '清空',
      danger: true,
    });
    if (!ok) return;
    Storage.resetAll();
    App.practice = null;
    resetRecordState('append');
    gotoView('home');
    UI.toast('数据已清空', 'success');
  }

  /* ---------- 导出 / 导入（一律加密，旧明文导入兼容） ---------- */

  async function exportJson() {
    if (!CryptoModule.isSupported()) {
      UI.toast('当前环境不支持加密导出，请改用网址版（https）', 'error');
      return;
    }
    const pwd = await UI.passwordDialog({
      title: '设置导出密码',
      message: '导出文件将被加密（AES-256）。请务必牢记密码：忘记密码将无法恢复数据。建议 10 位以上混合字母数字。',
      placeholder: '输入导出密码',
      confirmText: '加密并导出',
      double: true,
    });
    if (!pwd) return;
    try {
      const content = await Storage.exportEncryptedJson(pwd, App.exportScope);
      const blob = new Blob([content], { type: 'application/json' });
      const a = document.createElement('a');
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      a.href = URL.createObjectURL(blob);
      a.download = '记忆训练数据-加密' + (App.exportScope !== 'all' ? '-' + Core.kV(App.exportScope) : '') +
        '-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
      a.click();
      URL.revokeObjectURL(a.href);
      UI.toast('已导出加密 JSON 文件（' + (App.exportScope === 'all' ? '全部' : Core.kV(App.exportScope)) + '）', 'success');
    } catch (err) {
      UI.toast('导出失败：' + err.message, 'error');
    }
  }

  async function exportText() {
    if (!CryptoModule.isSupported()) {
      UI.toast('当前环境不支持加密导出，请改用网址版（https）', 'error');
      return;
    }
    const pwd = await UI.passwordDialog({
      title: '设置导出密码',
      message: '导出的加密文本将通过剪贴板传输。请务必牢记密码：忘记密码将无法恢复数据。',
      placeholder: '输入导出密码',
      confirmText: '加密并复制',
      double: true,
    });
    if (!pwd) return;
    try {
      const text = await Storage.exportEncryptedText(pwd, App.exportScope);
      try {
        await navigator.clipboard.writeText(text);
        UI.toast('已复制加密文本到剪贴板（' + (App.exportScope === 'all' ? '全部' : Core.kV(App.exportScope)) + '），可粘贴到微信/邮件传输', 'success');
      } catch (err) {
        await UI.promptArea('手动复制', {
          message: '自动复制失败，请手动全选复制以下加密文本：',
          value: text,
          confirmText: '关闭',
          allowEmpty: true,
        });
      }
    } catch (err) {
      UI.toast('导出失败：' + err.message, 'error');
    }
  }

  async function doImport(text, source) {
    const fmt = Storage.detectFormat(text);
    let plain = null;
    if (fmt === 'encrypted-json' || fmt === 'encrypted-text') {
      const pwd = await UI.passwordDialog({
        title: '输入解密密码',
        message: '该数据已加密（来源：' + source + '）。请输入导出时设置的密码。',
        placeholder: '输入解密密码',
        confirmText: '解密',
      });
      if (!pwd) return;
      try {
        plain = await CryptoModule.decryptAny(text, pwd);
      } catch (err) {
        UI.toast('解密失败：' + err.message, 'error');
        return;
      }
    }
    let info;
    try {
      info = await Storage.inspectImport(plain !== null ? plain : text);
    } catch (err) {
      UI.toast('读取失败：' + err.message, 'error');
      return;
    }
    let choice = null;
    if (info.kind === 'leveled') {
      choice = await UI.modal({
        title: '选择导入范围',
        message: '该数据包含电压等级。选择「全部」或只导入其中一个等级（其他等级的数据将被丢弃）。',
        options: [{ value: 'all', label: '全部导入（' + info.entityCount + ' 个' + deck().entityLabel + '）' }]
          .concat(info.levels.map((v) => ({
            value: v,
            label: '仅导入 ' + Core.kV(v),
          }))),
      });
    } else {
      choice = await UI.modal({
        title: '选择目标电压等级',
        message: '该数据不包含电压等级信息，导入时全部数据将归入所选等级。',
        options: Core.VOLTAGE_LEVELS.map((v) => ({ value: v, label: Core.kV(v) })),
      });
    }
    if (!choice) return;
    const ok = await UI.modal({
      title: '导入数据',
      message: '导入将覆盖本机当前的全部数据（来源：' + source + '），确定继续吗？',
      confirmText: '覆盖导入',
      danger: true,
    });
    if (!ok) return;
    try {
      let stats;
      if (info.format === 'plain-text') {
        stats = Storage.importText(text, choice);
      } else if (info.kind === 'leveled') {
        stats = Storage.importPrepared(info.plain, choice === 'all' ? {} : { filterLevel: choice });
      } else {
        stats = Storage.importPrepared(info.plain, { assignLevel: choice });
      }
      App.practice = null;
      resetRecordState('append');
      UI.toast('导入成功：' + stats.entityCount + ' 个' + deck().entityLabel +
        '、' + stats.itemCount + ' 条' + deck().itemLabel, 'success');
      gotoView('overview');
    } catch (err) {
      UI.toast('导入失败：' + err.message, 'error');
    }
  }

  async function importTextDialog() {
    const text = await UI.promptArea('粘贴导入', {
      message: '粘贴加密文本（MDENC1: 开头）、加密 JSON、旧版明文 JSON 或旧版文本格式，应用会自动识别。',
      placeholder: '在此粘贴……',
    });
    if (!text) return;
    await doImport(text, '粘贴内容');
  }

  /* ---------- 事件绑定 ---------- */

  function bindEvents() {
    document.addEventListener('click', async (e) => {
      const el = e.target.closest('[data-action]');
      if (!el) return;
      const act = el.dataset.action;

      switch (act) {
        case 'goto': {
          gotoView(el.dataset.view, { recordMode: el.dataset.recordMode });
          break;
        }
        case 'pick-record-level': {
          const level = el.dataset.level;
          const mode = el.dataset.recordMode || 'append';
          if (mode === 'new' && deck().entities.length) {
            const ok = await UI.modal({
              title: '全新录入',
              message: '将清空已保存的全部电压等级的数据后重新开始，确定吗？',
              confirmText: '清空并重新录入',
              danger: true,
            });
            if (!ok) return;
            Storage.resetAll();
            App.practice = null;
          }
          resetRecordState(mode);
          App.record.level = level;
          gotoView('record', { recordMode: mode });
          break;
        }
        case 'pick-practice-scope': {
          App.practiceScope = el.dataset.level || 'all';
          gotoView('modes');
          break;
        }
        case 'pick-retry-scope': retryWrong(el.dataset.level || 'all'); break;
        case 'overview-level': {
          App.overviewLevel = el.dataset.level || 'all';
          UI.renderOverview();
          break;
        }
        case 'export-level': {
          App.exportScope = el.dataset.level || 'all';
          UI.renderSettings();
          break;
        }
        case 'clear-wrong-bank': {
          const bank = Storage.load().wrongBank || [];
          if (!bank.length) {
            UI.toast('暂无错题', 'warn');
            break;
          }
          const ok = await UI.modal({
            title: '清空错题库',
            message: '将清空全部 ' + bank.length + ' 道错题记录（不影响已录入数据与练习进度）。确定吗？',
            confirmText: '清空',
            danger: true,
          });
          if (!ok) break;
          Storage.clearWrongBank();
          UI.toast('错题库已清空', 'success');
          rerender();
          break;
        }
        case 'start-practice': startPractice(el.dataset.mode); break;
        case 'continue-practice': resumePractice(); break;
        case 'submit-entity': submitEntity(); break;
        case 'give-up': giveUp(); break;
        case 'next-question': nextQuestion(); break;
        case 'end-practice': endPractice(); break;
        case 'remove-chip': {
          App.chips.splice(Number(el.dataset.idx), 1);
          UI.renderPractice();
          break;
        }
        case 'remove-record-chip': {
          App.record.lines.splice(Number(el.dataset.idx), 1);
          UI.renderRecord({ focusStation: false });
          focusRecordLineInput();
          break;
        }
        case 'save-station': saveStation(); break;
        case 'finish-all': finishAll(); break;
        case 'batch-paste': batchPaste(); break;
        case 'edit-station': editStation(el.dataset.id); break;
        case 'delete-station': deleteStation(el.dataset.id); break;
        case 'edit-line': editLine(el.dataset.entityId, el.dataset.itemId); break;
        case 'delete-line': deleteLine(el.dataset.entityId, el.dataset.itemId); break;
        case 'add-line-station': addLineToStation(el.dataset.id); break;
        case 'clear-all':
        case 'reset-data': clearAll(); break;
        case 'export-json': exportJson(); break;
        case 'export-text': exportText(); break;
        case 'import-json': document.getElementById('import-file').click(); break;
        case 'import-text': importTextDialog(); break;
        case 'theme': {
          const order = ['auto', 'light', 'dark'];
          const next = order[(order.indexOf(Storage.getTheme()) + 1) % order.length];
          Storage.setTheme(next);
          applyTheme();
          rerender();
          break;
        }
      }
    });

    document.addEventListener('submit', (e) => {
      const f = e.target.closest('form[data-form]');
      if (!f) return;
      e.preventDefault();
      switch (f.dataset.form) {
        case 'record-add-line': {
          const v = (f.elements.line.value || '').trim();
          if (v) {
            addRecordLines([v]);
            f.reset();
            focusRecordLineInput();
          }
          break;
        }
        case 'practice-add-line': {
          const v = (f.elements.line.value || '').trim();
          if (!v) return;
          const key = Core.normalizeText(v);
          if (App.chips.some((c) => Core.normalizeText(c) === key)) {
            UI.toast('已添加过该答案', 'warn');
          } else {
            App.chips.push(v);
          }
          f.reset();
          UI.renderPractice();
          break;
        }
        case 'answer-item': submitItem(f); break;
      }
    });

    document.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'record-name') {
        App.record.name = e.target.value;
      }
    });

    // 练习结果页：按回车直接进入下一题（输入框/按钮/弹窗内不劫持）
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'button' || tag === 'select' || tag === 'a' ||
          (e.target && e.target.isContentEditable)) return;
      if (App.currentView === 'practice' && App.phase === 'result' && App.practice) {
        e.preventDefault();
        nextQuestion();
      }
    });

    document.getElementById('import-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const text = await file.text();
      await doImport(text, '文件「' + file.name + '」');
    });
  }

  /* ---------- 启动 ---------- */

  function registerSW() {
    if ('serviceWorker' in navigator &&
        (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('[memory-drill] Service Worker 注册失败（file:// 下为正常现象）：', err);
        });
      });
    }
  }

  function init() {
    Storage.load();
    applyTheme();
    bindEvents();
    registerSW();
    gotoView('home');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
