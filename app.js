/* からだメモ UI。質問・候補はすべて question-tree（question-tree.js / .json）から読み込む。 */
(function () {
  'use strict';
  var E = window.KaradaEngine;
  var KEY_PROFILE = 'karadamemo.profile.v1';
  var KEY_HISTORY = 'karadamemo.history.v1';
  var mem = {};
  var storageOk = true;

  var store = {
    get: function (k, def) {
      try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : def; }
      catch (e) { storageOk = false; return mem[k] !== undefined ? mem[k] : def; }
    },
    set: function (k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); }
      catch (e) { storageOk = false; mem[k] = v; }
    }
  };

  var S = { tree: null, profile: { sex: '', height: '', weight: '' }, flow: null, selectedPart: null, selectedSide: null, view: 'front' };

  /* ---------- DOM helpers ---------- */
  function h(tag, props) {
    var e = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') e.className = v;
      else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) append(e, arguments[i]);
    return e;
  }
  function append(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(e, x); }); return; }
    e.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
      ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function uid() { return 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  var app = document.getElementById('app');
  var nav = document.getElementById('nav');

  /* ---------- Storage ---------- */
  function loadProfile() {
    var p = store.get(KEY_PROFILE, null);
    if (p) S.profile = { sex: p.sex || '', height: p.height || '', weight: p.weight || '' };
  }
  function saveProfile() { store.set(KEY_PROFILE, S.profile); }
  function loadHistory() { var l = store.get(KEY_HISTORY, []); return Array.isArray(l) ? l : []; }
  function saveHistory(l) { store.set(KEY_HISTORY, l); }

  /* ---------- Routing ---------- */
  // 以前は遷移直後350msのクリックを無視していたが、通常の速いタップ
  // （部位選択→「この部位で進む」等）まで止めて「先に進めない」症状になったため廃止。
  // 未回答のまま結果へ飛ぶ誤作動は、下の未回答ガードと結果ルーティングで防ぐ。
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  // 未回答の質問が残っているか（結果画面は全問回答済みの場合のみ表示する）
  function firstUnansweredStep() {
    if (!S.flow) return -1;
    var part = E.findPart(S.tree, S.flow.part);
    if (!part) return -1;
    var steps = E.stepsFor(S.tree, part, S.flow.answers);
    for (var i = 0; i < steps.length; i++) {
      var v = S.flow.answers[steps[i].id];
      if (v === undefined || v === null) return i;
    }
    return -1;
  }
  function route() {
    var r = (location.hash || '#/home').replace(/^#/, '');
    var parts = r.split('/').filter(Boolean);
    var name = parts[0] || 'home';
    window.scrollTo(0, 0);
    if (!S.tree) return;
    if ((name === 'flow' || name === 'result') && !S.flow) { go('#/home'); return; }
    if (name === 'result' && S.flow) {
      var un = firstUnansweredStep();
      if (un >= 0) { S.flow.done = false; S.flow.step = un; go('#/flow'); return; }
    }
    if (name === 'flow' && S.flow && S.flow.done) { go('#/result'); return; }
    setNav(name === 'history' ? 'history' : name === 'settings' ? 'settings' : name === 'home' ? 'home' : 'check');
    app.textContent = '';
    var screens = { home: viewHome, body: viewBody, flow: viewFlow, result: viewResult, history: viewHistory, settings: viewSettings };
    (screens[name] || viewHome)(parts.slice(1));
    app.focus({ preventScroll: true });
  }
  function setNav(active) {
    nav.querySelectorAll('a').forEach(function (a) {
      a.classList.toggle('on', a.dataset.nav === active);
      if (a.dataset.nav === active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  /* ---------- Shared pieces ---------- */
  function shortDisclaimer() {
    return h('p', { class: 'short-disc' }, 'この内容は一般的な情報であり、診断ではありません。症状が強い・長引く・危険サインがある場合は医療機関へ相談してください。');
  }
  function backBtn(label, fn) { return h('button', { class: 'btn ghost small', type: 'button', onclick: fn }, '← ' + label); }

  /* ---------- Home ---------- */
  function viewHome() {
    var bmiBox = h('p', { class: 'bmi', 'aria-live': 'polite' });
    function updBmi() {
      var b = E.bmi(S.profile.height, S.profile.weight);
      bmiBox.textContent = b ? 'BMI ' + b.value + '（' + b.label + '・一般的な区分の目安）' : 'BMI: 身長と体重を入れると表示されます（任意）';
    }
    function field(label, key, unit, min, max) {
      var inp = h('input', { type: 'number', inputmode: 'decimal', min: min, max: max, step: '0.1', value: S.profile[key],
        oninput: function () { S.profile[key] = inp.value; saveProfile(); updBmi(); } });
      return h('label', { class: 'field' }, h('span', null, label), h('span', { class: 'with-unit' }, inp, h('em', null, unit)));
    }
    var sexes = [['male', '男'], ['female', '女'], ['none', '回答しない']];
    var sexGroup = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '性別' });
    sexes.forEach(function (s) {
      var b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(S.profile.sex === s[0]),
        class: S.profile.sex === s[0] ? 'on' : '',
        onclick: function () {
          S.profile.sex = S.profile.sex === s[0] ? '' : s[0]; saveProfile();
          sexGroup.querySelectorAll('button').forEach(function (x, i) {
            var on = S.profile.sex === sexes[i][0]; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on));
          });
        } }, s[1]);
      sexGroup.appendChild(b);
    });
    var hist = loadHistory();
    app.appendChild(h('section', { class: 'screen' },
      h('div', { class: 'hero' },
        h('h1', null, S.tree.app_name),
        h('p', null, '体の不調がある部位を選び、「どんな時に痛むか」を順に答えていくと、考えられる候補・市販薬のカテゴリ・受診の目安を一般的な情報として整理します。結果は端末内の履歴に残せます。')),
      h('div', { class: 'disc' }, h('strong', null, '免責・ご利用にあたって'), h('p', null, S.tree.disclaimer)),
      h('div', { class: 'card' },
        h('h2', null, 'プロフィール（任意）'),
        h('p', { class: 'hint' }, '未設定でも使えます。入力内容はこの端末内にのみ保存され、外部には送信されません。'),
        h('div', { class: 'field' }, h('span', null, '性別'), sexGroup),
        h('div', { class: 'row2' }, field('身長', 'height', 'cm', 50, 250), field('体重', 'weight', 'kg', 10, 400)),
        bmiBox),
      h('button', { class: 'btn primary big', type: 'button', onclick: startCheck }, 'チェックを始める'),
      hist.length ? h('a', { class: 'btn ghost', href: '#/history' }, '履歴を見る（' + hist.length + '件）') : null,
      storageOk ? null : h('p', { class: 'warn-note' }, 'この環境では端末内保存が使えないため、履歴はこのページを閉じると消えます。')
    ));
    updBmi();
  }

  function startCheck() {
    S.flow = null;
    S.selectedPart = null;
    S.selectedSide = null;
    go('#/body');
  }

  /* ---------- 人体図（シンプルなシルエットSVG） ---------- */
  // zones: view, part, shape（viewBox 0 0 200 440）
  var ZONES = [
    { part: 'head', view: 'front', t: 'ellipse', a: { cx: 100, cy: 24, rx: 21, ry: 15 } },
    { part: 'eye', view: 'front', t: 'ellipse', a: { cx: 100, cy: 36, rx: 18, ry: 6 } },
    { part: 'ear', view: 'front', t: 'ellipse', a: { cx: 76, cy: 38, rx: 5, ry: 9 } },
    { part: 'ear', view: 'front', t: 'ellipse', a: { cx: 124, cy: 38, rx: 5, ry: 9 } },
    { part: 'teeth_jaw', view: 'front', t: 'ellipse', a: { cx: 100, cy: 51, rx: 13, ry: 6 } },
    { part: 'neck', view: 'front', t: 'rect', a: { x: 87, y: 61, width: 26, height: 20, rx: 6 } },
    { part: 'throat', view: 'front', t: 'ellipse', a: { cx: 100, cy: 69, rx: 6, ry: 7 } },
    { part: 'chest', view: 'front', t: 'ellipse', a: { cx: 100, cy: 112, rx: 28, ry: 20 } },
    { part: 'abdomen', view: 'front', t: 'ellipse', a: { cx: 100, cy: 164, rx: 26, ry: 28 } },
    { part: 'wrist', view: 'front', t: 'circle', a: { cx: 40, cy: 212, r: 9 }, mirror: true },
    { part: 'knee', view: 'front', t: 'circle', a: { cx: 84, cy: 312, r: 12 }, mirror: true },
    { part: 'ankle', view: 'front', t: 'circle', a: { cx: 82, cy: 398, r: 10 }, mirror: true },
    { part: 'head', view: 'back', t: 'ellipse', a: { cx: 100, cy: 32, rx: 22, ry: 22 } },
    { part: 'ear', view: 'back', t: 'ellipse', a: { cx: 76, cy: 38, rx: 5, ry: 9 } },
    { part: 'ear', view: 'back', t: 'ellipse', a: { cx: 124, cy: 38, rx: 5, ry: 9 } },
    { part: 'neck', view: 'back', t: 'rect', a: { x: 87, y: 61, width: 26, height: 20, rx: 6 } },
    { part: 'back', view: 'back', t: 'ellipse', a: { cx: 100, cy: 115, rx: 28, ry: 30 } },
    { part: 'lower_back', view: 'back', t: 'ellipse', a: { cx: 100, cy: 172, rx: 25, ry: 17 } },
    // 前後共通
    { part: 'shoulder', view: 'both', t: 'circle', a: { cx: 62, cy: 94, r: 14 }, mirror: true },
    { part: 'elbow', view: 'both', t: 'circle', a: { cx: 52, cy: 152, r: 10 }, mirror: true }
  ];

  function silhouette(sex, wf) {
    var f = sex === 'female';
    var sh = f ? 34 : 40, wa = f ? 22 : 25, hp = f ? 36 : 30; // 肩・腰・腰回りの半幅
    var torso = 'M' + (100 - sh) + ' 86 Q100 76 ' + (100 + sh) + ' 86 L' + (100 + wa) + ' 150 Q' + (100 + hp) + ' 176 ' + (100 + hp) + ' 202 L' + (100 - hp) + ' 202 Q' + (100 - hp) + ' 176 ' + (100 - wa) + ' 150 Z';
    var arm = function (s) {
      var x = function (v) { return 100 + s * (v - 100); };
      return '<path d="M' + x(62) + ' 94 L' + x(52) + ' 152 L' + x(42) + ' 212 L' + x(40) + ' 232" />';
    };
    var leg = function (s) {
      var x = function (v) { return 100 + s * (v - 100); };
      return '<path d="M' + x(86) + ' 214 L' + x(84) + ' 312 L' + x(82) + ' 398 L' + x(80) + ' 418" />';
    };
    return '<g transform="translate(' + (100 * (1 - wf)).toFixed(2) + ' 0) scale(' + wf.toFixed(3) + ' 1)">' +
      '<g class="sil-fill"><circle cx="100" cy="34" r="25" /><rect x="90" y="56" width="20" height="30" rx="8" />' +
      '<path d="' + torso + '" stroke-linejoin="round" /></g>' +
      '<g class="sil-line" stroke-width="17">' + arm(1) + arm(-1) + '</g>' +
      '<g class="sil-line" stroke-width="' + (f ? 27 : 25) + '">' + leg(1) + leg(-1) + '</g>' +
      '@ZONES@</g>';
  }

  function diagramSVG(view) {
    var tree = S.tree;
    var b = E.bmi(S.profile.height, S.profile.weight);
    var wf = b ? Math.max(0.92, Math.min(1.1, 1 + (b.value - 22) * 0.012)) : 1; // 表示の微調整のみ
    var zones = '';
    ZONES.forEach(function (z) {
      if (z.view !== 'both' && z.view !== view) return;
      var part = E.findPart(tree, z.part);
      if (!part) return;
      var items = [z.a];
      if (z.mirror) {
        var m = Object.assign({}, z.a);
        if (m.cx !== undefined) m.cx = 200 - m.cx;
        items.push(m);
      }
      items.forEach(function (a) {
        var attrs = Object.keys(a).map(function (k) { return k + '="' + a[k] + '"'; }).join(' ');
        // 左右のある部位は、タップした側を本人の左右として記録する
        // 前面図: 向かって左（cx<100）が本人の右 / 背面図: 向かって左が本人の左
        var sided = ['shoulder', 'elbow', 'wrist', 'knee', 'ankle', 'ear'].indexOf(z.part) >= 0 && a.cx !== undefined;
        var side = sided ? ((a.cx < 100) === (view === 'front') ? 'right' : 'left') : null;
        var sideTxt = side === 'right' ? '（右）' : side === 'left' ? '（左）' : '';
        zones += '<' + z.t + ' ' + attrs + ' class="zone' + (S.selectedPart === z.part && (!side || S.selectedSide === side) ? ' sel' : '') + '" data-part="' + esc(z.part) +
          (side ? '" data-side="' + side : '') +
          '" role="button" tabindex="0" aria-label="' + esc(part.label + sideTxt) + '" />';
      });
    });
    var skin = E.findPart(tree, 'skin');
    var skinBadge = skin ? '<g class="zone badge' + (S.selectedPart === 'skin' ? ' sel' : '') + '" data-part="skin" role="button" tabindex="0" aria-label="' + esc(skin.label) + '">' +
      '<circle cx="168" cy="52" r="20" /><text x="168" y="57" text-anchor="middle">' + esc(skin.label) + '</text></g>' : '';
    var body = silhouette(S.profile.sex === 'female' ? 'female' : 'male', wf).replace('@ZONES@', zones);
    // 左右ラベル: 前面図は向かって左が本人の右、背面図は向かって左が本人の左
    var leftTxt = view === 'front' ? '右' : '左';
    var rightTxt = view === 'front' ? '左' : '右';
    var sideLabels = '<text class="side-label" x="16" y="24" text-anchor="middle">' + leftTxt + '</text>' +
      '<text class="side-label" x="184" y="24" text-anchor="middle">' + rightTxt + '</text>';
    return '<svg viewBox="0 0 200 430" xmlns="http://www.w3.org/2000/svg" role="group" aria-label="' + (view === 'front' ? '前面（向かって左が本人の右）' : '背面（向かって左が本人の左）') + 'の人体図">' +
      body + skinBadge + sideLabels + '</svg>';
  }

  function viewBody() {
    var diagWrap = h('div', { class: 'diagram' });
    var picked = h('div', { class: 'picked', 'aria-live': 'polite' });
    var chips = h('div', { class: 'chips' });
    var diagNote = h('p', { class: 'hint diagram-note' });
    var nextBtn = h('button', { class: 'btn primary big', type: 'button', onclick: function () {
      if (!S.selectedPart) return;
      nextBtn.disabled = true;
      // 遷移できなかった場合にボタンが無効のまま残らないよう、一定時間で戻す
      setTimeout(function () { nextBtn.disabled = false; }, 800);
      S.flow = { part: S.selectedPart, answers: S.selectedSide ? { side: S.selectedSide } : {}, step: 0, done: false, recordId: null };
      go('#/flow');
    } }, 'この部位で進む');
    function select(id, side) { S.selectedPart = id; S.selectedSide = side || null; refresh(); }
    function refresh() {
      diagWrap.innerHTML = diagramSVG(S.view);
      diagNote.textContent = S.view === 'front'
        ? '前面図です。図の「右」「左」は本人の左右で、向かって左が本人の右です。左右のある部位は、タップした側が左右の質問に引き継がれます。'
        : '背面図です。図の「右」「左」は本人の左右で、向かって左が本人の左です。左右のある部位は、タップした側が左右の質問に引き継がれます。';
      diagWrap.querySelectorAll('[data-part]').forEach(function (z) {
        var id = z.getAttribute('data-part');
        var side = z.getAttribute('data-side');
        z.addEventListener('click', function () { select(id, side); });
        z.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(id, side); } });
      });
      segBtns.forEach(function (b) { b.classList.toggle('on', b.dataset.v === S.view); b.setAttribute('aria-checked', String(b.dataset.v === S.view)); });
      var p = S.selectedPart && E.findPart(S.tree, S.selectedPart);
      var sideTxt = S.selectedSide === 'right' ? '（右）' : S.selectedSide === 'left' ? '（左）' : '';
      picked.textContent = p ? '選択中：' + p.label + sideTxt : '部位をタップするか、下の一覧から選んでください';
      picked.classList.toggle('has', !!p);
      nextBtn.disabled = !p;
      chips.querySelectorAll('button').forEach(function (c) { c.classList.toggle('on', c.dataset.part === S.selectedPart); });
    }
    var segBtns = [['front', '前面'], ['back', '背面']].map(function (v) {
      return h('button', { type: 'button', role: 'radio', 'data-v': v[0], onclick: function () { S.view = v[0]; refresh(); } }, v[1]);
    });
    S.tree.body_parts.forEach(function (p) {
      chips.appendChild(h('button', { type: 'button', class: 'chip', 'data-part': p.id, onclick: function () { select(p.id); } }, p.label));
    });
    app.appendChild(h('section', { class: 'screen' },
      h('h1', { class: 'h1' }, 'どこが気になりますか？'),
      h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '前面・背面の切り替え' }, segBtns),
      diagWrap, diagNote, picked,
      h('div', { class: 'card' }, h('h2', null, '部位名の一覧から選ぶ'),
        h('p', { class: 'hint' }, '皮膚など図で示しにくい部位や、タップしにくい場合はこちらから選べます。'), chips),
      nextBtn));
    refresh();
  }

  /* ---------- 問診フロー ---------- */
  function currentSteps() {
    var part = E.findPart(S.tree, S.flow.part);
    return { part: part, steps: E.stepsFor(S.tree, part, S.flow.answers) };
  }

  function viewFlow() {
    var f = S.flow;
    var cs = currentSteps(), part = cs.part, steps = cs.steps;
    if (f.step >= steps.length) f.step = steps.length - 1;
    var step = steps[f.step];
    var total = steps.length;
    var cur = f.answers[step.id];

    function setAnswer(val) {
      if (step.id === 'scene' && f.answers.scene !== val) {
        // 場面が変わったら、以降の回答は無効（共通質問の回答は残す）
        var oldScene = E.findScene(part, f.answers.scene);
        if (oldScene) oldScene.followups.forEach(function (q) { delete f.answers[q.id]; });
      }
      f.answers[step.id] = val;
      // 条件付き深掘り（方向・角度など）の条件が外れたら、その回答は破棄する
      var sc = E.findScene(part, f.answers.scene);
      if (sc) sc.followups.forEach(function (q) {
        if (q.when && !E.whenSatisfied(q, f.answers)) delete f.answers[q.id];
      });
    }
    function next() {
      // 現在の質問が未回答なら進まない（未回答のまま結果へ飛ぶのを防ぐ）
      var curStep = E.stepsFor(S.tree, part, f.answers)[f.step];
      if (!curStep || f.answers[curStep.id] === undefined || f.answers[curStep.id] === null) return;
      var st = E.stepsFor(S.tree, part, f.answers);
      if (f.step + 1 >= st.length) { f.done = true; go('#/result'); }
      else { f.step++; route(); }
    }
    function back() {
      if (f.step === 0) { go('#/body'); } else { f.step--; route(); }
    }

    var body;
    if (step.type === 'scale_0_10') {
      var grid = h('div', { class: 'scale', role: 'radiogroup', 'aria-label': step.question });
      var guideNow = h('p', { class: 'scale-now', 'aria-live': 'polite' });
      function showGuide(n) {
        var g = typeof n === 'number' ? E.severityGuide(S.tree, n) : null;
        guideNow.textContent = g ? n + '：' + g.label + '（' + g.detail + '）' : '数字を選ぶと目安が表示されます';
        guideRows.forEach(function (r) {
          r.el.classList.toggle('on', !!g && r.min === g.min && r.max === g.max);
        });
      }
      for (var i = 0; i <= 10; i++) {
        (function (n) {
          var g = E.severityGuide(S.tree, n);
          grid.appendChild(h('button', { type: 'button', role: 'radio', 'aria-checked': String(cur === n), class: 'sc' + (cur === n ? ' on' : ''),
            'aria-label': n + (g ? '：' + g.label : ''),
            onclick: function () { setAnswer(n); grid.querySelectorAll('button').forEach(function (b, idx) {
              b.classList.toggle('on', idx === n); b.setAttribute('aria-checked', String(idx === n)); }); nextBtn.disabled = false; showGuide(n); } }, String(n)));
        })(i);
      }
      var guideRows = (step.scale_guide || []).map(function (g) {
        var range = g.min === g.max ? String(g.min) : g.min + '〜' + g.max;
        return { min: g.min, max: g.max,
          el: h('li', null, h('b', null, range), h('span', null, g.label + '（' + g.detail + '）')) };
      });
      body = h('div', null, grid,
        h('div', { class: 'scale-legend' }, h('span', null, '0 = 痛くない'), h('span', null, '10 = 想像できる最大')),
        guideNow,
        h('div', { class: 'card scale-guide' }, h('h2', null, '強さの目安'),
          h('ul', null, guideRows.map(function (r) { return r.el; })),
          step.scale_note ? h('p', { class: 'small' }, step.scale_note) : null));
      showGuide(cur);
    } else {
      body = h('div', { class: 'opts', role: 'radiogroup', 'aria-label': step.question },
        step.options.map(function (o) {
          return h('button', { type: 'button', role: 'radio', 'aria-checked': String(cur === o.id), class: 'opt' + (cur === o.id ? ' on' : ''),
            onclick: function () { setAnswer(o.id); next(); } }, o.label);
        }));
    }
    var nextBtn = h('button', { class: 'btn primary', type: 'button', disabled: cur === undefined || cur === null, onclick: next }, step.id === steps[steps.length - 1].id ? '結果を見る' : '次へ');
    var showNext = step.type === 'scale_0_10' || (cur !== undefined && cur !== null);
    var hint = step.kind === 'common' && step.deepening ? 'わからない場合は「その他・わからない」などを選んでください。' : null;

    app.appendChild(h('section', { class: 'screen' },
      h('div', { class: 'flow-head' }, backBtn('戻る', back), h('span', { class: 'chip static' }, part.label)),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 1, 'aria-valuemax': total, 'aria-valuenow': f.step + 1 },
        h('i', { style: 'width:' + Math.round(((f.step + 1) / total) * 100) + '%' })),
      h('p', { class: 'step-no' }, '質問 ' + (f.step + 1) + (step.kind === 'scene' ? '' : ' / ' + total)),
      h('h1', { class: 'q' }, step.question),
      hint ? h('p', { class: 'hint' }, hint) : null,
      body,
      showNext ? h('div', { class: 'actions' }, nextBtn) : null));
  }

  /* ---------- 結果 ---------- */
  function labelOf(q, id) { var o = E.optionOf(q, id); return o ? o.label : ''; }

  function buildRecord(part, answers, res, rf, existing) {
    var tree = S.tree, scene = E.findScene(part, answers.scene);
    var followups = [];
    if (scene) scene.followups.forEach(function (q) {
      if (answers[q.id]) followups.push({ id: q.id, question: q.question, answer_id: answers[q.id], answer: labelOf(q, answers[q.id]) });
    });
    var common = {};
    tree.common_questions.forEach(function (q) {
      var v = answers[q.id];
      if (v === undefined) return;
      common[q.id] = q.type === 'scale_0_10' ? { question: q.question, value: v } : { question: q.question, answer_id: v, answer: labelOf(q, v) };
    });
    return {
      id: existing ? existing.id : uid(),
      created_at: existing ? existing.created_at : new Date().toISOString(),
      profile_snapshot: { sex: S.profile.sex, height: S.profile.height, weight: S.profile.weight },
      body_part: { id: part.id, label: part.label },
      scene: scene ? { id: scene.id, label: scene.label } : null,
      followup_answers: followups,
      common_answers: common,
      result_candidates: res.top.map(function (x) { return { id: x.candidate.id, name: x.candidate.name_candidate, evidence: x.evidence }; }),
      red_flag_shown: rf.show,
      memo: existing ? existing.memo : '',
      tree_version: tree.version
    };
  }

  // 固定表示と重複する文・記号だけの文を除いた補足文
  function cleanNote(n) {
    if (!n) return '';
    return n.split('。').map(function (x) { return x.trim(); }).filter(function (x) {
      return x && x !== '—' && x.indexOf('商品例は一例') < 0 && x.indexOf('表示を読み、薬剤師等') < 0;
    }).map(function (x) { return x + '。'; }).join('');
  }

  function candidateCard(c, evidence, emph, rank) {
    var otcFoot = h('div', { class: 'otc-foot' },
      h('p', null, '表示を読み、薬剤師等に相談のうえで判断してください。'),
      h('p', null, '用法・用量はここでは示しません。添付文書・薬剤師の説明に従ってください。'),
      h('p', null, '持病がある方・妊娠中の方・服薬中の薬がある方は、使用前に薬剤師や医師へ相談してください。'));
    var otc = (c.otc_categories || []).map(function (o) {
      var ex = (o.product_examples || []).map(function (x) { return /（例）/.test(x) ? x : x + '（例）'; });
      return h('div', { class: 'otc' },
        h('strong', null, o.category),
        o.ingredients_or_examples && o.ingredients_or_examples !== '—' ? h('p', null, '成分・例：' + o.ingredients_or_examples) : null,
        ex.length ? h('p', null, '商品例：' + ex.join('、')) : null,
        ex.length ? h('p', { class: 'small' }, '商品例は一例であり、推奨ではありません。') : null,
        cleanNote(o.note) ? h('p', { class: 'small' }, cleanNote(o.note)) : null);
    });
    var visitCls = 'visit' + (emph && (emph.month || emph.severe || emph.fever) ? ' strong' : '');
    var emphNotes = [];
    if (emph && emph.fever) emphNotes.push('発熱を伴う点にご注意ください。');
    if (emph && emph.severe) emphNotes.push('つらさが強い（8以上）ため、早めの相談を検討してください。');
    if (emph && emph.month) emphNotes.push('1か月以上続く・繰り返しているため、受診の相談を検討してください。');
    return h('article', { class: 'cand' + (E.isEmergencyId(c.id) ? ' urgent' : '') },
      h('div', { class: 'cand-head' }, rank ? h('span', { class: 'rank' }, '候補 ' + rank) : null, h('h3', null, c.name_candidate)),
      h('p', { class: 'desc' }, c.description),
      evidence && evidence.length ? h('div', { class: 'ev' }, h('strong', null, '根拠となった回答'), h('ul', null, evidence.map(function (t) { return h('li', null, t); }))) : null,
      h('div', { class: 'sec' }, h('h4', null, '市販薬のカテゴリ'), otc, otcFoot),
      h('div', { class: 'sec ' + visitCls }, h('h4', null, '受診の目安'), h('p', null, c.visit_guide),
        emphNotes.map(function (t) { return h('p', { class: 'emph' }, t); })),
      c.red_flags && c.red_flags.length ? h('div', { class: 'sec flags' }, h('h4', null, '危険サイン（当てはまる場合は医療機関へ）'),
        h('ul', null, c.red_flags.map(function (t) { return h('li', null, t); }))) : null);
  }

  function warnBanner(rf) {
    return h('div', { class: 'alert', role: 'alert' },
      h('strong', null, '⚠ 危険サインに当てはまる可能性があります'),
      h('p', null, '候補を見る前に、医療機関へ相談してください。急な強い症状・息苦しさ・意識の異常などがある場合は、119番や救急相談（#7119等）を検討してください。'),
      rf.reasons.length ? h('ul', null, rf.reasons.map(function (t) { return h('li', null, t); })) : null,
      rf.flags.length ? h('p', { class: 'small' }, '表示中の候補の危険サイン：' + rf.flags.join('、')) : null);
  }

  function viewResult() {
    var f = S.flow;
    var part = E.findPart(S.tree, f.part);
    var res = E.score(S.tree, part, f.answers);
    var rf = E.redFlagInfo(res.top, f.answers);
    // 履歴へ自動保存（同じチェックの再計算は同じレコードを更新）
    var list = loadHistory();
    var existing = f.recordId ? list.filter(function (r) { return r.id === f.recordId; })[0] : null;
    var rec = buildRecord(part, f.answers, res, rf, existing);
    if (existing) list[list.indexOf(existing)] = rec; else list.unshift(rec);
    f.recordId = rec.id;
    saveHistory(list);

    var memo = h('textarea', { rows: 3, maxlength: 500, placeholder: '例：仕事で長時間パソコンを使った日。受診時に伝えたいこと など', 'aria-label': 'メモ' }, rec.memo || '');
    var saved = h('span', { class: 'saved' }, '');
    memo.addEventListener('input', function () {
      var l = loadHistory(), r = l.filter(function (x) { return x.id === rec.id; })[0];
      if (r) { r.memo = memo.value; saveHistory(l); saved.textContent = '保存しました'; }
    });

    var sideLabel = f.answers.side ? labelOf(E.findCommon(S.tree, 'side'), f.answers.side) : '';
    var sevGuide = typeof f.answers.severity === 'number' ? E.severityGuide(S.tree, f.answers.severity) : null;
    var cards = res.top.length
      ? res.top.map(function (x, i) { return candidateCard(x.candidate, x.evidence, rf.emphasis, i + 1); })
      : [h('div', { class: 'card' }, h('p', null, '今回の回答からは、表示できる候補が見つかりませんでした。気になる症状がある場合は、医療機関や薬剤師へ相談してください。'))];

    app.appendChild(h('section', { class: 'screen' },
      h('div', { class: 'flow-head' }, backBtn('回答を見直す', function () { f.done = false; f.step = Math.max(0, currentSteps().steps.length - 1); go('#/flow'); })),
      h('h1', { class: 'h1' }, '結果'),
      h('p', { class: 'meta' }, part.label + (sideLabel ? '（' + sideLabel + '）' : '') + ' ／ 強さ ' + (typeof f.answers.severity === 'number' ? f.answers.severity : '—') + '/10' + (sevGuide ? '（' + sevGuide.label + '）' : '')),
      rf.show ? warnBanner(rf) : null,
      shortDisclaimer(),
      h('h2', { class: 'sub' }, '考えられる候補（一般的な情報）'),
      cards,
      h('div', { class: 'card saved-note' },
        h('strong', null, '✔ この結果は履歴に保存されました'),
        h('p', { class: 'small' }, '履歴は診断記録ではありません。受診時の説明メモとして使えますが、医療機関の判断の代わりにはなりません。'),
        h('label', { class: 'field' }, h('span', null, 'メモ（任意）'), memo), saved),
      h('div', { class: 'actions col' },
        h('button', { class: 'btn primary', type: 'button', onclick: function () {
          S.flow = { part: part.id, answers: {}, step: 0, done: false, recordId: null }; go('#/flow'); } }, 'もう一度チェックする'),
        h('button', { class: 'btn', type: 'button', onclick: function () { S.flow = null; S.selectedPart = null; S.selectedSide = null; go('#/body'); } }, '部位を変える'),
        h('a', { class: 'btn ghost', href: '#/history' }, '履歴を見る'))));
  }

  /* ---------- 履歴 ---------- */
  function confirmDel(msg) { return window.confirm(msg); }

  function viewHistory(args) {
    if (args && args[0]) return viewHistoryDetail(args[0]);
    var list = loadHistory();
    var box = h('div', { class: 'hist' });
    if (!list.length) {
      box.appendChild(h('div', { class: 'card empty' }, h('p', null, 'まだ履歴はありません。チェックの結果は、表示時にこの端末へ自動で保存されます。')));
    }
    list.forEach(function (r) {
      var sev = r.common_answers && r.common_answers.severity ? r.common_answers.severity.value : null;
      var first = r.result_candidates && r.result_candidates[0] ? r.result_candidates[0].name : '（候補なし）';
      box.appendChild(h('div', { class: 'hist-item' },
        h('a', { class: 'hist-main', href: '#/history/' + encodeURIComponent(r.id) },
          h('span', { class: 'hd' }, fmtDate(r.created_at)),
          h('span', { class: 'hp' }, r.body_part.label, r.red_flag_shown ? h('b', { class: 'tag' }, '危険サイン表示') : null),
          h('span', { class: 'hs' }, '強さ ' + (sev === null ? '—' : sev) + '/10'),
          h('span', { class: 'hc' }, first)),
        h('button', { class: 'btn ghost small danger', type: 'button', 'aria-label': 'この履歴を削除', onclick: function () {
          if (!confirmDel('この履歴を削除しますか？')) return;
          saveHistory(loadHistory().filter(function (x) { return x.id !== r.id; })); route();
        } }, '削除')));
    });
    app.appendChild(h('section', { class: 'screen' },
      h('h1', { class: 'h1' }, '履歴'),
      h('p', { class: 'hint' }, '新しい順です。履歴は診断記録ではなく、いつ・どこがつらかったかを思い出すためのメモです。'),
      box));
  }

  function rowsOfRecord(r) {
    var rows = [['部位', r.body_part.label]];
    if (r.scene) rows.push(['場面', r.scene.label]);
    (r.followup_answers || []).forEach(function (a) { rows.push([a.question, a.answer]); });
    var c = r.common_answers || {};
    Object.keys(c).forEach(function (k) {
      var v = c[k];
      if (v.value !== undefined) {
        var g = E.severityGuide(S.tree, v.value);
        rows.push([v.question, v.value + ' / 10' + (g ? '（' + g.label + '）' : '')]);
      } else rows.push([v.question, v.answer]);
    });
    return rows;
  }

  function viewHistoryDetail(rawId) {
    var id = decodeURIComponent(rawId);
    var list = loadHistory();
    var r = list.filter(function (x) { return x.id === id; })[0];
    if (!r) { go('#/history'); return; }
    var treeById = {};
    S.tree.candidates.forEach(function (c) { treeById[c.id] = c; });
    var emph = E.emphasis({
      duration: r.common_answers.duration && r.common_answers.duration.answer_id,
      severity: r.common_answers.severity && r.common_answers.severity.value,
      fever: r.common_answers.fever && r.common_answers.fever.answer_id
    });
    var cards = (r.result_candidates || []).map(function (x, i) {
      var c = treeById[x.id] || { id: x.id, name_candidate: x.name, description: '', otc_categories: [], visit_guide: '受診の目安は現在のデータから取得できませんでした。', red_flags: [] };
      return candidateCard(c, x.evidence, emph, i + 1);
    });
    var memo = h('textarea', { rows: 3, maxlength: 500, 'aria-label': 'メモ' }, r.memo || '');
    var saved = h('span', { class: 'saved' }, '');
    memo.addEventListener('input', function () {
      var l = loadHistory(), x = l.filter(function (q) { return q.id === id; })[0];
      if (x) { x.memo = memo.value; saveHistory(l); saved.textContent = '保存しました'; }
    });
    var ps = r.profile_snapshot || {};
    var sexTxt = { male: '男', female: '女', none: '回答しない' }[ps.sex] || '';
    var profTxt = [sexTxt, ps.height ? ps.height + 'cm' : '', ps.weight ? ps.weight + 'kg' : ''].filter(Boolean).join(' / ');
    app.appendChild(h('section', { class: 'screen' },
      h('div', { class: 'flow-head' }, backBtn('履歴一覧へ', function () { go('#/history'); })),
      h('h1', { class: 'h1' }, '履歴の詳細'),
      h('p', { class: 'meta' }, fmtDate(r.created_at)),
      h('div', { class: 'disc' }, h('p', null, 'これは診断記録ではありません。受診時に症状を説明するメモとして使えますが、医療機関の判断の代わりにはなりません。')),
      r.red_flag_shown ? h('div', { class: 'alert' }, h('strong', null, '⚠ この時は危険サインの表示がありました'), h('p', null, '症状が続く・強い場合は、医療機関へ相談してください。')) : null,
      h('div', { class: 'card' }, h('h2', null, '回答内容'),
        h('dl', { class: 'rows' }, rowsOfRecord(r).map(function (row) { return [h('dt', null, row[0]), h('dd', null, row[1])]; })),
        profTxt ? h('p', { class: 'small' }, 'その時のプロフィール：' + profTxt) : null),
      h('h2', { class: 'sub' }, '表示された候補'),
      cards.length ? cards : h('div', { class: 'card' }, h('p', null, '表示された候補はありませんでした。')),
      h('div', { class: 'card' }, h('label', { class: 'field' }, h('span', null, 'メモ（任意）'), memo), saved),
      h('button', { class: 'btn danger', type: 'button', onclick: function () {
        if (!confirmDel('この履歴を削除しますか？')) return;
        saveHistory(loadHistory().filter(function (x) { return x.id !== id; })); go('#/history');
      } }, 'この履歴を削除')));
  }

  /* ---------- 設定 ---------- */
  function viewSettings() {
    var n = loadHistory().length;
    app.appendChild(h('section', { class: 'screen' },
      h('h1', { class: 'h1' }, '設定'),
      h('div', { class: 'card' }, h('h2', null, 'データの削除'),
        h('p', { class: 'hint' }, 'すべてのデータはこの端末内（ブラウザ）にのみ保存されています。外部への送信、アカウント登録、クラウド保存はありません。'),
        h('button', { class: 'btn danger', type: 'button', disabled: n === 0, onclick: function () {
          if (!confirmDel('履歴 ' + n + ' 件をすべて削除します。元に戻せません。よろしいですか？')) return;
          saveHistory([]); route();
        } }, '履歴をすべて削除（' + n + '件）'),
        h('button', { class: 'btn danger', type: 'button', onclick: function () {
          if (!confirmDel('プロフィール（性別・身長・体重）を削除しますか？')) return;
          S.profile = { sex: '', height: '', weight: '' }; saveProfile(); route();
        } }, 'プロフィールを削除')),
      h('div', { class: 'card' }, h('h2', null, 'このアプリについて'),
        h('p', null, S.tree.app_name + '（問診データ v' + S.tree.version + '）'),
        h('p', { class: 'small' }, S.tree.disclaimer))));
  }

  /* ---------- 起動 ---------- */
  function boot(tree) {
    S.tree = tree;
    document.title = tree.app_name;
    loadProfile();
    window.addEventListener('hashchange', route);
    route();
  }
  function fail(msg) {
    app.textContent = '';
    app.appendChild(h('div', { class: 'card' }, h('h2', null, '問診データを読み込めませんでした'), h('p', null, msg),
      h('p', { class: 'small' }, 'apply.sh を実行して question-tree.js を再生成してください。')));
  }
  if (window.QUESTION_TREE) boot(window.QUESTION_TREE);
  else fetch('question-tree.json').then(function (r) { return r.json(); }).then(boot).catch(function (e) { fail(String(e)); });
})();
