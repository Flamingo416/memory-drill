/* ui.js — 视图渲染、Toast、模态框。不持有业务状态（状态在 window.App，见 app.js）。
 * 事件通过 data-action / data-form 委托，由 app.js 集中处理。 */
'use strict';

const UI = (() => {
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));

  const app = () => window.App;
  const deck = () => Storage.activeDeck();

  /* ---------- Toast ---------- */

  function toast(msg, type = 'info') {
    const root = document.getElementById('toast-root');
    const t = document.createElement('div');
    t.className = 'toast toast-' + type;
    t.textContent = msg;
    root.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 350);
    }, 2600);
  }

  /* ---------- 模态框（Promise 风格） ---------- */

  /**
   * modal({title, message, input, textarea, value, placeholder, confirmText,
   *        cancelText, danger, allowEmpty, options})
   * 无输入框时 resolve(true/false)；有输入框时 resolve(字符串|null)；
   * options = [{value, label, hint?}] 时渲染为整行选项按钮，点击 resolve(value)。
   */
  function modal(opts = {}) {
    return new Promise((resolve) => {
      const root = document.getElementById('modal-root');
      const overlay = document.createElement('div');
      overlay.className = 'overlay';
      const card = document.createElement('div');
      card.className = 'modal';
      card.setAttribute('role', 'dialog');

      const close = (val) => {
        overlay.remove();
        document.removeEventListener('keydown', onKey);
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') close(null);
      };

      let html = '<h3 class="modal-title">' + esc(opts.title || '') + '</h3>';
      if (opts.message) html += '<p class="modal-msg">' + esc(opts.message) + '</p>';
      const isInput = opts.input || opts.textarea;
      const hasOptions = Array.isArray(opts.options) && opts.options.length > 0;
      if (isInput) {
        const ph = esc(opts.placeholder || '');
        if (opts.textarea) {
          html += '<textarea class="input" rows="' + (opts.rows || 6) + '" placeholder="' + ph + '">' + esc(opts.value || '') + '</textarea>';
        } else {
          html += '<input class="input" type="text" placeholder="' + ph + '" value="' + esc(opts.value || '') + '">';
        }
      }
      if (hasOptions) {
        html += '<div class="modal-options">' + opts.options.map((o) =>
          '<button class="btn btn-block modal-opt" type="button" data-value="' + esc(o.value) + '">' +
          esc(o.label) + (o.hint ? '<span class="hint">' + esc(o.hint) + '</span>' : '') +
          '</button>'
        ).join('') + '</div>';
      } else {
        html += '<div class="modal-actions">' +
          '<button class="btn btn-ghost" data-role="cancel" type="button">' + esc(opts.cancelText || '取消') + '</button>' +
          '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-role="ok" type="button">' + esc(opts.confirmText || '确定') + '</button>' +
          '</div>';
      }
      card.innerHTML = html;
      overlay.appendChild(card);
      root.appendChild(overlay);

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close(null);
      });
      if (hasOptions) {
        card.querySelectorAll('.modal-opt').forEach((btn) => {
          btn.addEventListener('click', () => close(btn.dataset.value));
        });
      } else {
        card.querySelector('[data-role="cancel"]').addEventListener('click', () => close(null));
        card.querySelector('[data-role="ok"]').addEventListener('click', () => {
          if (!isInput) {
            close(true);
            return;
          }
          const el = card.querySelector(opts.textarea ? 'textarea' : 'input');
          if (!opts.allowEmpty && !el.value.trim()) {
            el.focus();
            return;
          }
          close(el.value);
        });
      }

      const field = card.querySelector(opts.textarea ? 'textarea' : 'input');
      if (field) {
        field.focus();
        if (!opts.textarea && !hasOptions) {
          field.select();
          field.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              card.querySelector('[data-role="ok"]').click();
            }
          });
        }
      }
      document.addEventListener('keydown', onKey);
    });
  }

  function promptText(title, opts = {}) {
    return modal({
      title,
      message: opts.message || '',
      input: true,
      value: opts.value || '',
      placeholder: opts.placeholder || '',
      confirmText: opts.confirmText || '保存',
    });
  }

  function promptArea(title, opts = {}) {
    return modal({
      title,
      message: opts.message || '',
      textarea: true,
      value: opts.value || '',
      placeholder: opts.placeholder || '',
      confirmText: opts.confirmText || '确定',
      allowEmpty: !!opts.allowEmpty,
    });
  }

  /**
   * 密码弹窗：single = 输入一次（解密用）；double = 输入两次（导出设密码用）。
   * resolve(密码字符串 | null)。密码不落盘、不记录。
   */
  function passwordDialog(opts = {}) {
    return new Promise((resolve) => {
      const root = document.getElementById('modal-root');
      const overlay = document.createElement('div');
      overlay.className = 'overlay';
      const card = document.createElement('div');
      card.className = 'modal';
      card.setAttribute('role', 'dialog');

      const close = (val) => {
        overlay.remove();
        document.removeEventListener('keydown', onKey);
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') close(null);
      };
      const double = !!opts.double;

      let html = '<h3 class="modal-title">' + esc(opts.title || '密码') + '</h3>';
      if (opts.message) html += '<p class="modal-msg">' + esc(opts.message) + '</p>';
      html += '<input class="input" type="password" data-role="pwd1" placeholder="' + esc(opts.placeholder || '请输入密码') + '" autocomplete="new-password">';
      if (double) {
        html += '<input class="input" type="password" data-role="pwd2" placeholder="再次输入密码确认" autocomplete="new-password" style="margin-top:8px">';
      }
      html += '<div class="form-error" data-role="err"></div>' +
        '<div class="modal-actions">' +
        '<button class="btn btn-ghost" data-role="cancel" type="button">' + esc(opts.cancelText || '取消') + '</button>' +
        '<button class="btn btn-primary" data-role="ok" type="button">' + esc(opts.confirmText || '确定') + '</button>' +
        '</div>';
      card.innerHTML = html;
      overlay.appendChild(card);
      root.appendChild(overlay);

      const p1 = card.querySelector('[data-role="pwd1"]');
      const p2 = card.querySelector('[data-role="pwd2"]');
      const err = card.querySelector('[data-role="err"]');

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close(null);
      });
      card.querySelector('[data-role="cancel"]').addEventListener('click', () => close(null));
      card.querySelector('[data-role="ok"]').addEventListener('click', () => {
        if (!p1.value) {
          err.textContent = '请输入密码';
          p1.focus();
          return;
        }
        if (double && p1.value !== p2.value) {
          err.textContent = '两次输入的密码不一致';
          p2.focus();
          return;
        }
        close(p1.value);
      });
      p1.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (double && !p2.value) p2.focus();
          else card.querySelector('[data-role="ok"]').click();
        }
      });
      if (p2) {
        p2.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            card.querySelector('[data-role="ok"]').click();
          }
        });
      }
      document.addEventListener('keydown', onKey);
      p1.focus();
    });
  }

  /* ---------- 通用片段 ---------- */

  function themeLabel() {
    const t = Storage.getTheme();
    return t === 'auto' ? '🌓 自动' : t === 'light' ? '☀️ 浅色' : '🌙 深色';
  }

  function header(title, back) {
    const backBtn = back
      ? '<button class="btn btn-ghost btn-sm" data-action="goto" data-view="' + esc(back) + '">← 返回</button>'
      : '<div class="brand"><span class="brand-dot"></span>记忆训练</div>';
    return '<header class="topbar">' + backBtn +
      (back ? '<div class="topbar-title">' + esc(title) + '</div>' : '') +
      '<button class="btn btn-ghost btn-sm" data-action="theme">' + themeLabel() + '</button>' +
      '</header>';
  }

  function chipsHtml(list, opts = {}) {
    if (!list.length) {
      return '<div class="chips"><span class="hint">' + esc(opts.empty || '（暂无）') + '</span></div>';
    }
    return '<div class="chips">' + list.map((item) => {
      const label = typeof item === 'string' ? item : item.name;
      const cls = 'chip' + (opts.cls ? ' ' + opts.cls : '');
      return '<span class="' + cls + '">' + esc(label) +
        (opts.removeAction ? '<button class="chip-x" data-action="' + opts.removeAction + '" data-idx="' + item.idx + '" aria-label="移除">×</button>' : '') +
        '</span>';
    }).join('') + '</div>';
  }

  function fmtDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? m + ' 分 ' + s + ' 秒' : s + ' 秒';
  }

  /** 电压等级徽章；level 为空返回 ''。'all' 显示中性徽章。 */
  function lvBadge(level) {
    if (!level) return '';
    const cls = level === 'all' ? 'lvl-badge lvl-badge-all' : 'lvl-badge v' + esc(level);
    return '<span class="' + cls + '">' + esc(level === 'all' ? '全部' : Core.kV(level)) + '</span>';
  }

  /* ---------- 视图：首页 ---------- */

  function renderHome() {
    const d = Storage.load();
    const dk = deck();
    const st = Core.deckStats(dk);
    const levels = Core.levelStats(dk);
    const practice = d.practice;
    const last = d.lastSession;
    const wrongCount = (d.wrongBank || []).length;
    const pct = last && last.counts.total
      ? Math.round((last.counts.correct / last.counts.total) * 100)
      : 0;

    let html = header('记忆训练', null);
    html += '<section class="hero">' +
      '<div class="hero-badge">通用题库 · 数据仅存本机</div>' +
      '<h1>' + esc(dk.title) + '</h1>' +
      '<p>录入数据，循环随机出题。一轮内不重复，一轮结束无缝进入下一轮。</p>' +
      '<div class="stat-row stat-lines">';
    if (levels.length) {
      html += levels.map((x) =>
        '<span class="stat-line">' + esc(Core.kV(x.voltage)) + '：' + x.entityCount + ' 个' +
        esc(dk.entityLabel) + '，' + x.itemCount + ' 条' + esc(dk.itemLabel) + '</span>'
      ).join('');
    } else {
      html += '<span class="stat-line">暂无数据，点击下方开始录入</span>';
    }
    html += '</div></section>';

    if (practice) {
      html += '<div class="card continue-banner">' +
        '<div><strong>有未完成的练习</strong><div class="muted">第 ' + practice.round + ' 轮 · 已答 ' +
        practice.counts.total + ' 题 · 正确 ' + practice.counts.correct + '</div></div>' +
        '<button class="btn btn-primary" data-action="continue-practice">继续练习</button></div>';
    }

    if (last) {
      html += '<div class="card mini-stats"><strong>上次练习</strong>：' + last.counts.total +
        ' 题 · 正确 ' + last.counts.correct + ' · 正确率 ' + pct + '% · 用时 ' +
        fmtDuration(last.durationSec || 0) + '</div>';
    }

    const hasData = st.rawEntityCount > 0;
    html += '<div class="grid">' +
      '<div class="card">' +
      '<h2>📝 记录数据</h2>' +
      '<p>输入' + esc(dk.entityLabel) + '名称，再逐条添加对应的' + esc(dk.itemLabel) + '，按站逐个保存。</p>' +
      '<div class="btn-row">' +
      '<button class="btn btn-primary" data-action="goto" data-view="record-level" data-record-mode="' + (hasData ? 'append' : 'new') + '">' + (hasData ? '继续录入' : '开始录入') + '</button>' +
      (hasData ? '<button class="btn" data-action="goto" data-view="record-level" data-record-mode="new">全新录入</button>' : '') +
      '<button class="btn" data-action="goto" data-view="overview">数据修改</button>' +
      '</div></div>' +
      '<div class="card">' +
      '<h2>🧭 数据总览</h2>' +
      '<p>以层级图查看全部数据：电压等级 → ' + esc(dk.entityLabel) + ' → ' + esc(dk.itemLabel) + '。</p>' +
      '<div class="btn-row">' +
      '<button class="btn btn-primary" data-action="goto" data-view="mindmap">查看总览</button>' +
      '</div></div>' +
      '<div class="card">' +
      '<h2>🧠 出题练习</h2>' +
      '<p>正问、反问、混合随机，持续循环；支持断点续练与错题重练。</p>' +
      '<div class="btn-row">' +
      '<button class="btn btn-primary" data-action="goto" data-view="practice-scope">开始练习</button>' +
      (wrongCount ? '<button class="btn" data-action="goto" data-view="retry-scope">重练错题（' + wrongCount + '）</button>' : '') +
      '</div></div>' +
      '</div>';

    html += '<div class="card"><h2>⚙️ 设置与数据</h2>' +
      '<p class="muted">换设备时用「导出 / 导入」搬运数据；数据不会自动上传。</p>' +
      '<div class="btn-row"><button class="btn" data-action="goto" data-view="settings">导出 / 导入 / 主题</button></div></div>';

    html += '<footer class="foot">v' + esc(Core.APP_VERSION) +
      ' · <a href="https://flamingo416.github.io/memory-drill/" target="_blank" rel="noopener">项目地址</a></footer>';

    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：选择练习方式 ---------- */

  function renderModes() {
    const d = Storage.load();
    const dk = deck();
    const st = Core.deckStats(dk);
    const wrongCount = (d.wrongBank || []).length;
    const scope = app().practiceScope;

    let html = header('选择练习方式', 'home');
    if (!st.entityCount) {
      html += '<div class="card center"><p>题库还是空的，先录入数据再开始练习。</p>' +
        '<button class="btn btn-primary" data-action="goto" data-view="record-level" data-record-mode="new">去录入</button></div>';
      document.getElementById('app').innerHTML = html;
      return;
    }

    html += '<div class="card scope-banner">' +
      '<div class="btn-row">' +
      '<span class="scope-label">当前范围：' + esc(scope === 'all' ? '全部变电站出线' : Core.kV(scope)) + '</span>' +
      '<button class="btn btn-sm btn-ghost" data-action="goto" data-view="practice-scope">更换范围</button>' +
      '</div></div>';

    const modes = [
      { m: 'entity', icon: '🏢', title: esc(dk.entityLabel) + ' → ' + esc(dk.itemLabel), desc: '给一个' + esc(dk.entityLabel) + '，写出它的全部' + esc(dk.itemLabel) + '。' },
      { m: 'item', icon: '⚡', title: esc(dk.itemLabel) + ' → ' + esc(dk.entityLabel), desc: '给一条' + esc(dk.itemLabel) + '，写出对应的' + esc(dk.entityLabel) + '（支持多答案）。' },
      { m: 'mixed', icon: '🔀', title: '混合随机', desc: '两种题型打乱混合，一轮覆盖全部题目。' },
    ];

    html += '<div class="grid">' + modes.map((x) =>
      '<div class="card mode-card">' +
      '<div class="mode-icon">' + x.icon + '</div>' +
      '<h2>' + x.title + '</h2><p>' + x.desc + '</p>' +
      '<button class="btn btn-primary btn-block" data-action="start-practice" data-mode="' + x.m + '">开始练习</button>' +
      '</div>'
    ).join('') + '</div>';

    if (wrongCount) {
      html += '<div class="card"><h3>🔁 错题重练</h3><p>错题库中有 ' + wrongCount +
        ' 道错题（跨练习累计），可按电压等级或全部重练。</p>' +
        '<button class="btn btn-block" data-action="goto" data-view="retry-scope">重练错题（' + wrongCount + ' 题）</button></div>';
    }
    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：记录数据 ---------- */

  function renderRecord(opts = {}) {
    const dk = deck();
    const m = app().record;
    const st = Core.deckStats(dk, m.level);
    const modeLabel = m.mode === 'new' ? '全新录入' : '追加录入';

    let html = header('记录数据', 'home');
    html += '<p class="hint privacy-note">🔒 录入的数据只保存在本机浏览器，不会自动上传到任何服务器。</p>';
    html += '<div class="card">' +
      '<div class="card-head"><h2>' + modeLabel + ' ' + lvBadge(m.level) + '</h2>' +
      '<span class="muted">该等级已保存 ' + st.entityCount + ' 个' + esc(dk.entityLabel) + ' · ' + st.itemCount + ' 条' + esc(dk.itemLabel) + '</span></div>';

    if (m.mode === 'append' && st.rawEntityCount > 0) {
      html += '<p class="hint">在' + (m.level ? esc(Core.kV(m.level)) + ' ' : '') + '已有数据之后追加新的' + esc(dk.entityLabel) + '，不影响已有记录。</p>';
    }
    if (m.mode === 'new') {
      html += '<p class="hint">这是全新录入：保存前可以随时点"全部完成，保存并退出"返回。</p>';
    }

    html += '<label class="field-label" for="record-name">' + esc(dk.entityLabel) + '名称</label>' +
      '<input class="input" id="record-name" placeholder="例如：某某' + esc(dk.entityLabel) + '" value="' + esc(m.name) + '" autocomplete="off">' +
      '<label class="field-label">' + esc(dk.itemLabel) + '（数量不限，可多条）</label>' +
      chipsHtml(m.lines.map((l, i) => ({ name: l, idx: i })), { removeAction: 'remove-record-chip', empty: '尚未添加' + esc(dk.itemLabel) + '，可逐条输入或批量粘贴' }) +
      '<form class="inline-form" data-form="record-add-line">' +
      '<input class="input" name="line" placeholder="输入' + esc(dk.itemLabel) + '后回车添加" autocomplete="off">' +
      '<button class="btn btn-soft" type="submit">添加</button></form>' +
      '<div class="btn-row">' +
      '<button class="btn btn-soft" data-action="batch-paste">📋 批量粘贴</button>' +
      '<button class="btn btn-primary" data-action="save-station">💾 保存此' + esc(dk.entityLabel) + '</button></div>' +
      '<button class="btn btn-success btn-block" data-action="finish-all">✅ 全部完成，保存并退出</button>' +
      '</div>';

    const recent = dk.entities.slice(-6).reverse();
    html += '<div class="card"><h3>最近保存</h3>';
    if (!recent.length) {
      html += '<p class="muted">还没有保存任何记录。</p>';
    } else {
      html += '<ul class="list">' + recent.map((e) =>
        '<li><span class="list-name">' + esc(e.name) + ' ' + lvBadge(e.voltage) + '</span><span class="muted">' + e.items.length + ' 条' + esc(dk.itemLabel) + '</span></li>'
      ).join('') + '</ul>';
    }
    html += '<button class="btn btn-sm" data-action="goto" data-view="overview">查看全部 / 编辑 →</button></div>';

    document.getElementById('app').innerHTML = html;
    if (opts.focusStation !== false) {
      const nameEl = document.getElementById('record-name');
      if (nameEl) {
        nameEl.focus();
        nameEl.setSelectionRange(nameEl.value.length, nameEl.value.length);
      }
    }
  }

  /* ---------- 视图：选择录入电压等级 ---------- */

  function renderRecordLevel() {
    const dk = deck();
    const m = app().record;
    const modeLabel = m.mode === 'new' ? '全新录入' : '继续录入';
    const stats = {};
    for (const e of dk.entities) {
      if (!stats[e.voltage]) stats[e.voltage] = { n: 0, items: 0 };
      stats[e.voltage].n += 1;
      stats[e.voltage].items += e.items.length;
    }

    let html = header('选择电压等级', 'home');
    html += '<p class="hint">' + modeLabel + '：先选择本次录入的电压等级（35kV – 500kV，GB/T 156 标准序列）。</p>';
    if (m.mode === 'new' && dk.entities.length) {
      html += '<p class="hint err-text">⚠️ 全新录入将清空<b>全部电压等级</b>的已保存数据后重新开始。</p>';
    }
    html += '<div class="grid">' + Core.VOLTAGE_LEVELS.map((v) => {
      const st = stats[v];
      return '<div class="card mode-card">' +
        '<div class="mode-icon v' + v + '">⚡</div>' +
        '<h2>' + esc(Core.kV(v)) + '</h2>' +
        '<p class="muted">' + (st ? st.n + ' 个' + esc(dk.entityLabel) + ' · ' + st.items + ' 条' + esc(dk.itemLabel) : '暂无数据') + '</p>' +
        '<button class="btn btn-primary btn-block" data-action="pick-record-level" data-level="' + v + '" data-record-mode="' + esc(m.mode) + '">选择 ' + esc(Core.kV(v)) + '</button>' +
        '</div>';
    }).join('') + '</div>';
    html += '<p class="hint privacy-note">🔒 录入的数据只保存在本机浏览器，不会自动上传到任何服务器。</p>';
    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：选择练习范围 ---------- */

  function renderPracticeScope() {
    const dk = deck();
    const levels = Core.levelStats(dk);

    let html = header('练习范围', 'home');
    if (!dk.entities.length) {
      html += '<div class="card center"><p>题库还是空的，先录入数据再开始练习。</p>' +
        '<button class="btn btn-primary" data-action="goto" data-view="record-level" data-record-mode="new">去录入</button></div>';
      document.getElementById('app').innerHTML = html;
      return;
    }
    const all = Core.deckStats(dk);
    const qCount = (lvl) => Core.buildPool(dk, 'mixed', lvl).length;
    html += '<div class="grid">' +
      '<div class="card mode-card">' +
      '<div class="mode-icon">🔀</div>' +
      '<h2>全部变电站出线</h2>' +
      '<p class="muted">' + all.entityCount + ' 个' + esc(dk.entityLabel) + ' · ' + all.itemCount + ' 条' + esc(dk.itemLabel) + ' · ' + qCount('all') + ' 题/轮</p>' +
      '<button class="btn btn-primary btn-block" data-action="pick-practice-scope" data-level="all">练习全部</button>' +
      '</div>' +
      levels.map((x) =>
        '<div class="card mode-card">' +
        '<div class="mode-icon v' + x.voltage + '">⚡</div>' +
        '<h2>' + esc(Core.kV(x.voltage)) + '</h2>' +
        '<p class="muted">' + x.entityCount + ' 个' + esc(dk.entityLabel) + ' · ' + x.itemCount + ' 条' + esc(dk.itemLabel) + ' · ' + qCount(x.voltage) + ' 题/轮</p>' +
        '<button class="btn btn-primary btn-block" data-action="pick-practice-scope" data-level="' + x.voltage + '">练习 ' + esc(Core.kV(x.voltage)) + '</button>' +
        '</div>'
      ).join('') +
      '</div>';
    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：错题重练范围 ---------- */

  function renderRetryScope() {
    const d = Storage.load();
    const bank = d.wrongBank || [];

    let html = header('错题重练', 'home');
    if (!bank.length) {
      html += '<div class="card center"><p>🎉 暂无错题，继续保持！</p>' +
        '<button class="btn" data-action="goto" data-view="home">返回首页</button></div>';
      document.getElementById('app').innerHTML = html;
      return;
    }
    const byLevel = Core.bankCountsByLevel(bank);
    html += '<p class="hint">错题跨练习累计；重练答对不会自动移除，可随时清空。</p>';
    html += '<div class="grid">' +
      '<div class="card mode-card">' +
      '<div class="mode-icon">🔀</div>' +
      '<h2>全部错题</h2>' +
      '<p class="muted">共 ' + bank.length + ' 题（各电压等级错题合并去重）</p>' +
      '<button class="btn btn-primary btn-block" data-action="pick-retry-scope" data-level="all">重练全部（' + bank.length + ' 题）</button>' +
      '</div>' +
      byLevel.map((x) =>
        '<div class="card mode-card">' +
        '<div class="mode-icon v' + x.voltage + '">⚡</div>' +
        '<h2>' + esc(Core.kV(x.voltage)) + '</h2>' +
        '<p class="muted">' + x.count + ' 道错题</p>' +
        '<button class="btn btn-primary btn-block" data-action="pick-retry-scope" data-level="' + x.voltage + '">重练 ' + esc(Core.kV(x.voltage)) + '</button>' +
        '</div>'
      ).join('') +
      '</div>';
    html += '<div class="card"><div class="btn-row">' +
      '<button class="btn btn-danger" data-action="clear-wrong-bank">🗑 清空错题库（' + bank.length + ' 题）</button>' +
      '</div></div>';
    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：数据总览（思维导图） ---------- */

  function renderMindmap() {
    const dk = deck();
    const levels = Core.VOLTAGE_LEVELS.filter((v) => dk.entities.some((e) => e.voltage === v));

    let html = header('数据总览', 'home');
    if (!dk.entities.length) {
      html += '<div class="card center"><p>还没有任何数据。</p>' +
        '<button class="btn btn-primary" data-action="goto" data-view="record-level" data-record-mode="new">开始录入</button></div>';
      document.getElementById('app').innerHTML = html;
      return;
    }
    const all = Core.deckStats(dk);
    html += '<div class="card mm-root"><div class="mm-root-title">🧭 ' + esc(dk.title) + '</div>' +
      '<div class="muted">' + all.entityCount + ' 个' + esc(dk.entityLabel) + ' · ' + all.itemCount + ' 条' + esc(dk.itemLabel) + ' · ' + levels.length + ' 个电压等级</div></div>';
    html += '<div class="mm-tree">';
    for (const lv of levels) {
      const merged = Core.mergeEntities(dk, lv);
      html += '<details class="mm-level" open>' +
        '<summary>' + lvBadge(lv) +
        '<span class="muted mm-count">' + merged.length + ' 个' + esc(dk.entityLabel) + ' · ' + merged.reduce((s, m) => s + m.items.length, 0) + ' 条' + esc(dk.itemLabel) + '</span></summary>' +
        '<div class="mm-stations">' +
        merged.map((m) =>
          '<details class="mm-station">' +
          '<summary><span class="mm-node"></span>' + esc(m.name) +
          '<span class="muted mm-count">' + m.items.length + ' 条</span></summary>' +
          '<div class="mm-lines">' + chipsHtml(m.items, { empty: '（暂无' + esc(dk.itemLabel) + '）' }) + '</div>' +
          '</details>'
        ).join('') +
        '</div>' +
        '</details>';
    }
    html += '</div>';
    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：数据修改（原数据总览，按电压等级筛选） ---------- */

  function renderOverview() {
    const dk = deck();
    const lv = app().overviewLevel;
    const st = Core.deckStats(dk, lv);
    const levelOptions = Core.VOLTAGE_LEVELS.filter((v) => dk.entities.some((e) => e.voltage === v));

    let html = header('数据修改', 'home');
    html += '<div class="card">' +
      '<div class="chips level-chips">' +
      '<button class="chip level-chip' + (lv === 'all' ? ' is-selected' : '') + '" data-action="overview-level" data-level="all">全部</button>' +
      levelOptions.map((v) =>
        '<button class="chip level-chip' + (lv === v ? ' is-selected' : '') + '" data-action="overview-level" data-level="' + v + '">' + esc(Core.kV(v)) + '</button>'
      ).join('') +
      '</div>' +
      '<div class="stat-row">' +
      '<span class="stat-pill">' + st.entityCount + ' 个' + esc(dk.entityLabel) + '</span>' +
      '<span class="stat-pill">' + st.itemCount + ' 条' + esc(dk.itemLabel) + '</span>' +
      '<span class="stat-pill">原始记录 ' + st.rawEntityCount + ' 条</span>' +
      '</div>' +
      '<div class="btn-row">' +
      '<button class="btn btn-primary" data-action="goto" data-view="record-level" data-record-mode="append">＋ 追加录入</button>' +
      (lv === 'all' ? '<button class="btn btn-danger" data-action="clear-all">🗑 清空全部</button>' : '') +
      '</div></div>';

    const entities = lv === 'all' ? dk.entities : dk.entities.filter((e) => e.voltage === lv);
    if (!dk.entities.length) {
      html += '<div class="card center"><p>还没有任何数据。</p>' +
        '<button class="btn btn-primary" data-action="goto" data-view="record-level" data-record-mode="new">开始录入</button></div>';
      document.getElementById('app').innerHTML = html;
      return;
    }
    if (!entities.length) {
      html += '<div class="card center"><p>该电压等级暂无' + esc(dk.entityLabel) + '。</p></div>';
      document.getElementById('app').innerHTML = html;
      return;
    }

    html += entities.map((e) =>
      '<div class="card entity-card">' +
      '<div class="entity-head"><h3>' + esc(e.name) + (lv === 'all' ? ' ' + lvBadge(e.voltage) : '') + '</h3>' +
      '<span class="muted">' + e.items.length + ' 条</span>' +
      '<div class="entity-actions">' +
      '<button class="btn btn-sm btn-soft" data-action="edit-station" data-id="' + esc(e.id) + '">✏️ 改名</button>' +
      '<button class="btn btn-sm btn-danger" data-action="delete-station" data-id="' + esc(e.id) + '">🗑 删除</button>' +
      '</div></div>' +
      '<div class="chips">' + e.items.map((it) =>
        '<span class="chip">' + esc(it.name) +
        '<button class="chip-edit" data-action="edit-line" data-entity-id="' + esc(e.id) + '" data-item-id="' + esc(it.id) + '" aria-label="编辑">✎</button>' +
        '<button class="chip-x" data-action="delete-line" data-entity-id="' + esc(e.id) + '" data-item-id="' + esc(it.id) + '" aria-label="删除">×</button>' +
        '</span>'
      ).join('') + '</div>' +
      '<button class="btn btn-sm" data-action="add-line-station" data-id="' + esc(e.id) + '">＋ 添加' + esc(dk.itemLabel) + '</button>' +
      '</div>'
    ).join('');

    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：练习 ---------- */

  function renderPractice() {
    const s = app().practice;
    if (!s) return;
    const dk = deck();
    const last = app().lastResult;
    // 关键：答题阶段用“当前题”；结果阶段必须用“刚答的那道题”（App.lastResult.q）。
    // 答完后 session.index 已指向下一题（最后一题答完会越界），不能用 currentQuestion。
    const askQ = app().phase === 'ask' ? Core.currentQuestion(s) : null;
    const resultQ = (app().phase !== 'ask' && last) ? last.q : null;
    const modeNames = {
      entity: esc(dk.entityLabel) + ' → ' + esc(dk.itemLabel),
      item: esc(dk.itemLabel) + ' → ' + esc(dk.entityLabel),
      mixed: '混合随机',
      retry: '错题重练',
    };

    let html = '<header class="topbar">' +
      '<div class="brand"><span class="brand-dot"></span>' + (modeNames[s.mode] || s.mode) +
      '<span class="brand-badge">' + lvBadge(s.scope) + '</span></div>' +
      '<button class="btn btn-ghost btn-sm" data-action="end-practice">结束练习</button></header>';

    html += '<div class="card q-card">' +
      '<div class="q-meta">' +
      '<span class="stat-pill">第 ' + s.round + ' 轮</span>' +
      '<span class="stat-pill">' + Math.min(s.index + 1, s.order.length) + ' / ' + s.order.length + '</span>' +
      '<span class="stat-pill ok">✔ ' + s.counts.correct + '</span>' +
      '<span class="stat-pill err">✘ ' + s.counts.wrong + '</span>' +
      '</div>' +
      '<div class="bar"><div class="bar-fill" style="width:' + Math.round((s.index / s.order.length) * 100) + '%"></div></div>';

    if (app().phase === 'ask') {
      if (!askQ) {
        // 防御：理论上 app.js 已归一化进度，此分支不可达；给出可恢复的出口
        html += '<div class="center"><p class="muted">练习进度异常，请结束练习后重新开始。</p>' +
          '<button class="btn btn-primary" data-action="end-practice">结束练习</button></div>';
      } else {
        html += '<div class="q-type">' + esc(askQ.promptLabel) + ' ' + lvBadge(askQ.voltage) + '</div>' +
          '<div class="q-prompt">' + esc(askQ.prompt) + '</div>';

        if (askQ.type === 'entity') {
          html += chipsHtml(app().chips.map((l, i) => ({ name: l, idx: i })), {
            removeAction: 'remove-chip',
            empty: '写出该' + esc(dk.entityLabel) + '的全部' + esc(dk.itemLabel) + '，逐条输入',
          });
          html += '<form class="inline-form" data-form="practice-add-line">' +
            '<input class="input" name="line" placeholder="输入' + esc(dk.itemLabel) + '后回车添加" autocomplete="off">' +
            '<button class="btn btn-soft" type="submit">添加</button></form>' +
            '<div class="btn-row">' +
            '<button class="btn btn-primary" data-action="submit-entity">提交答案</button>' +
            '<button class="btn btn-ghost" data-action="give-up">想不起来</button></div>';
        } else {
          html += '<form data-form="answer-item">' +
            '<input class="input input-lg" name="answer" placeholder="输入对应的' + esc(dk.entityLabel) + '" autocomplete="off">' +
            '<div class="btn-row">' +
            '<button class="btn btn-primary" type="submit">确定</button>' +
            '<button class="btn btn-ghost" data-action="give-up" type="button">想不起来</button></div></form>';
        }
      }
    } else {
      const res = last ? last.result : null;
      if (last && res && resultQ) {
        html += '<div class="result-q"><span class="q-type">' + esc(resultQ.promptLabel) + '</span> ' +
          lvBadge(resultQ.voltage) + ' ' + esc(resultQ.prompt) + '</div>';
        html += '<div class="result ' + (res.correct ? 'result-ok' : 'result-bad') + '">' +
          (res.correct ? '✅ 回答正确' : '❌ 回答错误' + (last.gaveUp ? '（已放弃）' : '')) + '</div>';

        if (resultQ.type === 'entity') {
          if (res.matched.length) {
            html += '<div class="result-row"><span class="tag ok">答对</span>' + chipsHtml(res.matched, { cls: 'chip-ok' }) + '</div>';
          }
          if (res.wrong.length) {
            html += '<div class="result-row"><span class="tag err">写错</span>' + chipsHtml(res.wrong, { cls: 'chip-err' }) + '</div>';
          }
          if (res.missed.length) {
            html += '<div class="result-row"><span class="tag warn">漏答</span>' + chipsHtml(res.missed, { cls: 'chip-warn' }) + '</div>';
          }
          if (!res.correct) {
            html += '<div class="result-row"><span class="tag">正确答案</span>' + chipsHtml(res.allAnswers, { cls: 'chip-ok' }) + '</div>';
          }
        } else {
          html += '<div class="result-row"><span class="tag">对应' + esc(dk.entityLabel) + '</span>' + chipsHtml(res.allAnswers, { cls: 'chip-ok' }) + '</div>';
          if (res.matched) {
            html += '<p class="hint">你答出的「' + esc(res.matched) + '」是其中之一 ✅</p>';
          } else if (!last.gaveUp) {
            html += '<p class="hint">你输入的答案不在记录中。</p>';
          }
        }
      }
      html += '<div class="btn-row">' +
        '<button class="btn btn-primary" data-action="next-question">下一题 →</button>' +
        '<button class="btn" data-action="end-practice">结束练习</button></div>';
    }
    html += '</div>';
    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：练习结算 ---------- */

  function renderSummary() {
    const d = Storage.load();
    const s = d.lastSession;
    if (!s) {
      renderHome();
      return;
    }
    const dk = deck();
    const pct = s.counts.total ? Math.round((s.counts.correct / s.counts.total) * 100) : 0;

    let html = header('练习总结', 'home');
    html += '<section class="hero hero-small">' +
      '<div class="stat-row">' +
      '<span class="stat-pill">总题数 ' + s.counts.total + '</span>' +
      '<span class="stat-pill">正确 ' + s.counts.correct + '</span>' +
      '<span class="stat-pill">正确率 ' + pct + '%</span>' +
      '<span class="stat-pill">用时 ' + fmtDuration(s.durationSec || 0) + '</span>' +
      '</div></section>';

    if (s.wrong.length) {
      html += '<div class="card"><h2>❌ 错题清单（' + s.wrong.length + '）</h2>' +
        s.wrong.map((q) =>
          '<div class="wrong-item">' +
          '<div class="q-type">' + esc(q.type === 'entity' ? dk.entityLabel : dk.itemLabel) + ' ' + lvBadge(q.voltage) + '</div>' +
          '<div class="wrong-prompt">' + esc(q.prompt) + '</div>' +
          '<div class="result-row"><span class="tag">正确答案</span>' + chipsHtml(q.answers, { cls: 'chip-ok' }) + '</div>' +
          '</div>'
        ).join('') + '</div>';
    } else {
      html += '<div class="card center"><p>🎉 全部答对，没有错题！</p></div>';
    }

    html += '<div class="btn-row">' +
      '<button class="btn" data-action="goto" data-view="retry-scope">🔁 重练错题</button>' +
      '<button class="btn btn-primary" data-action="goto" data-view="modes">再来一次</button>' +
      '<button class="btn" data-action="goto" data-view="home">返回首页</button>' +
      '</div>';

    document.getElementById('app').innerHTML = html;
  }

  /* ---------- 视图：设置 ---------- */

  function renderSettings() {
    const dk = deck();
    const bank = (Storage.load().wrongBank || []).length;
    const es = app().exportScope;
    const levelOptions = Core.VOLTAGE_LEVELS.filter((v) => dk.entities.some((e) => e.voltage === v));

    let html = header('设置与数据', 'home');

    html += '<div class="card"><h2>📤 数据导出（加密）</h2>' +
      '<p class="muted">导出内容一律 AES-256 加密，需先设置密码；请务必牢记密码，忘记后数据无法恢复。导出后通过微信/邮件等发到另一台设备导入。</p>' +
      '<div class="chips level-chips">' +
      '<button class="chip level-chip' + (es === 'all' ? ' is-selected' : '') + '" data-action="export-level" data-level="all">全部数据</button>' +
      levelOptions.map((v) =>
        '<button class="chip level-chip' + (es === v ? ' is-selected' : '') + '" data-action="export-level" data-level="' + v + '">' + esc(Core.kV(v)) + '</button>'
      ).join('') +
      '</div>' +
      '<p class="hint">单等级导出只包含该等级的数据（不含练习进度与错题库）。</p>' +
      '<div class="btn-row">' +
      '<button class="btn" data-action="export-json">导出加密 JSON 文件</button>' +
      '<button class="btn" data-action="export-text">复制加密文本</button>' +
      '</div></div>';

    html += '<div class="card"><h2>📥 数据导入</h2>' +
      '<p class="muted">自动识别加密文件（需输入密码）与旧版明文文件；导入时可选择全部或某个电压等级；旧版无等级数据导入时需先选择目标等级。⚠️ 导入会覆盖本机当前的全部数据。</p>' +
      '<div class="btn-row">' +
      '<button class="btn" data-action="import-json">选择 JSON 文件</button>' +
      '<button class="btn" data-action="import-text">粘贴导入（加密/旧明文）</button>' +
      '</div></div>';

    html += '<div class="card"><h2>🎨 外观</h2>' +
      '<p class="muted">明暗主题跟随系统或手动切换。</p>' +
      '<div class="btn-row"><button class="btn" data-action="theme">当前：' + themeLabel() + '（点击切换）</button></div></div>';

    html += '<div class="card"><h2>⚠️ 危险区</h2>' +
      '<div class="btn-row">' +
      '<button class="btn btn-danger" data-action="reset-data">🗑 清空全部数据</button>' +
      (bank ? '<button class="btn btn-danger" data-action="clear-wrong-bank">🗑 清空错题库（' + bank + '）</button>' : '') +
      '</div></div>';

    html += '<div class="card"><h2>ℹ️ 关于</h2>' +
      '<ul class="list">' +
      '<li>版本：v' + esc(Core.APP_VERSION) + '</li>' +
      '<li>🔒 隐私保证：录入的数据只保存在本机浏览器（localStorage），绝不自动上传；页面已通过内容安全策略（connect-src \'self\'）从浏览器层面禁止一切外部网络请求。</li>' +
      '<li>协作文档：AGENTS.md / CHANGELOG.md（供迭代的 AI 助手阅读）</li>' +
      '<li>项目地址：<a href="https://flamingo416.github.io/memory-drill/" target="_blank" rel="noopener">flamingo416.github.io/memory-drill</a></li>' +
      '</ul></div>';

    document.getElementById('app').innerHTML = html;
  }

  return {
    esc,
    toast,
    modal,
    promptText,
    promptArea,
    passwordDialog,
    fmtDuration,
    renderHome,
    renderModes,
    renderRecord,
    renderRecordLevel,
    renderPracticeScope,
    renderRetryScope,
    renderMindmap,
    renderOverview,
    renderPractice,
    renderSummary,
    renderSettings,
  };
})();

if (typeof window !== 'undefined') window.UI = UI;
if (typeof module !== 'undefined' && module.exports) module.exports = UI;
