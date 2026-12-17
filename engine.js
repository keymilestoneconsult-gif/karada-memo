/* からだメモ: スコアリング・危険サイン判定などの純粋ロジック（DOM非依存）。
 * ブラウザでは window.KaradaEngine、Nodeでは require() で使える。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KaradaEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_SHOWN = 3;

  function isEmergencyId(id) {
    return /emergency|redflag/.test(id);
  }
  function findPart(tree, id) {
    return tree.body_parts.filter(function (p) { return p.id === id; })[0] || null;
  }
  function findScene(part, id) {
    if (!part) return null;
    return part.scenes.filter(function (s) { return s.id === id; })[0] || null;
  }
  function findCommon(tree, id) {
    return tree.common_questions.filter(function (q) { return q.id === id; })[0] || null;
  }
  function optionOf(q, id) {
    if (!q || !q.options) return null;
    return q.options.filter(function (o) { return o.id === id; })[0] || null;
  }
  /* 複数選択の回答（配列）と、旧形式の単一選択（文字列）の両方をID配列にそろえる */
  function answerIds(v) {
    if (Array.isArray(v)) return v.filter(function (x) { return x !== undefined && x !== null && x !== ''; });
    return v === undefined || v === null || v === '' ? [] : [v];
  }
  function isAnswered(v) {
    return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null;
  }

  /* 条件付き深掘り（方向・角度など）: when の回答条件を満たす場合のみ表示・加点する */
  function whenSatisfied(f, answers) {
    if (!f.when) return true;
    return (f.when.options || []).indexOf(answers && answers[f.when.question]) >= 0;
  }
  /* きっかけ等、部位で出し分ける選択肢（parts がない選択肢は全部位） */
  function optionsForPart(q, part) {
    return (q.options || []).filter(function (o) {
      return !o.parts || o.parts.indexOf(part.id) >= 0;
    });
  }
  /* 痛みスケールの目安（我慢して維持できるのは4〜6が目安） */
  function severityGuide(tree, value) {
    var q = findCommon(tree, 'severity');
    var guide = (q && q.scale_guide) || [];
    for (var i = 0; i < guide.length; i++) {
      if (value >= guide[i].min && value <= guide[i].max) return guide[i];
    }
    return null;
  }

  /* 場面・深掘りの回答で既に分かっている痛みの性質（v0.8）。
   * 選択肢の pain_quality_ids に明記されたものだけを使い、症状から推測はしない。
   * 共通質問では同じ性質を選び直させず、「他にもあるか」だけを確認する。 */
  function answeredPainQualityIds(tree, part, answers) {
    var pq = findCommon(tree, 'pain_quality');
    var valid = {};
    ((pq && pq.options) || []).forEach(function (o) { if (o.id !== 'other') valid[o.id] = true; });
    var found = {};
    var scene = findScene(part, answers && answers.scene);
    if (scene) scene.followups.forEach(function (f) {
      if (!whenSatisfied(f, answers)) return;
      var o = optionOf(f, answers[f.id]);
      ((o && o.pain_quality_ids) || []).forEach(function (id) { if (valid[id]) found[id] = true; });
    });
    return ((pq && pq.options) || []).map(function (o) { return o.id; })
      .filter(function (id) { return found[id]; });
  }
  /* 記録に残す痛みの性質。場面側で答えた分と、共通質問で追加した分を合わせる。
   * 「他にはない」は追加なしの意思表示なので記録には入れず、
   * 既に分かっている性質がある場合は「その他・わからない」も入れない。 */
  function recordedPainQualityIds(tree, part, answers) {
    var pq = findCommon(tree, 'pain_quality');
    var order = ((pq && pq.options) || []).map(function (o) { return o.id; });
    var selected = answerIds(answers && answers.pain_quality);
    var found = {};
    answeredPainQualityIds(tree, part, answers).forEach(function (id) { found[id] = true; });
    selected.forEach(function (id) {
      if (id !== 'other' && id !== 'no_additional' && order.indexOf(id) >= 0) found[id] = true;
    });
    var ids = order.filter(function (id) { return id !== 'other' && found[id]; });
    if (!ids.length && selected.indexOf('other') >= 0) ids = ['other'];
    return ids;
  }
  /* 戻って場面・深掘りの回答を変えたときに、共通質問の古い選択を整える。
   * 既に答えた性質・場面に合わない排他選択肢・実性質と同時の排他選択肢を外す。 */
  function sanitizePainQualityAnswer(tree, part, answers) {
    var derived = answeredPainQualityIds(tree, part, answers);
    var ids = answerIds(answers && answers.pain_quality).filter(function (id) {
      if (derived.indexOf(id) >= 0) return false;
      if (derived.length && id === 'other') return false;
      if (!derived.length && id === 'no_additional') return false;
      return true;
    });
    var hasReal = ids.some(function (id) { return id !== 'other' && id !== 'no_additional'; });
    if (hasReal) ids = ids.filter(function (id) { return id !== 'other' && id !== 'no_additional'; });
    return ids.filter(function (id, i) { return ids.indexOf(id) === i; });
  }

  /* 問診ステップ列。answers.scene が決まると、その場面の深掘りが続く。 */
  function stepsFor(tree, part, answers) {
    var steps = [{ kind: 'scene', id: 'scene', question: 'どんな時に痛み・つらさがありますか？',
      options: part.scenes.map(function (s) { return { id: s.id, label: s.label }; }) }];
    var scene = findScene(part, answers && answers.scene);
    if (scene) {
      scene.followups.forEach(function (f) {
        if (!whenSatisfied(f, answers)) return;
        steps.push({ kind: 'followup', id: f.id, question: f.question, options: f.options });
      });
      tree.common_questions.forEach(function (q) {
        var step = { kind: 'common', id: q.id, question: q.question, options: optionsForPart(q, part),
          type: q.type || 'choice', deepening: !!q.deepening,
          scale_guide: q.scale_guide || null, scale_note: q.scale_note || null };
        if (q.id === 'pain_quality') {
          var derived = answeredPainQualityIds(tree, part, answers);
          if (derived.length) {
            var labels = derived.map(function (id) { return optionOf(q, id).label; });
            step.question = '痛みの感じ方として、他にも当てはまるものはありますか？（複数選べます）';
            step.options = step.options.filter(function (o) {
              return derived.indexOf(o.id) < 0 && o.id !== 'other';
            }).concat([{ id: 'no_additional', label: '他にはない（さっきの回答のとおり）', candidate_ids: [] }]);
            step.already_answered_ids = derived;
            step.already_answered_labels = labels;
            step.note = '「' + labels.join('」「') + '」はさっきの回答で記録済みなので、' +
              'ここでは選び直さなくて大丈夫です。他にもあれば選んで、なければ「他にはない」を選んでください。';
          }
        }
        steps.push(step);
      });
    }
    return steps;
  }

  /* スコアリング（SPEC §4）。確率は作らない。点数は並び順にのみ使う。 */
  function score(tree, part, answers) {
    var point = (tree.scoring && tree.scoring.match_point) || 1;
    var order = {}, byId = {};
    tree.candidates.forEach(function (c, i) { order[c.id] = i; byId[c.id] = c; });
    var hits = {};
    function add(ids, evidence, restrictToPart) {
      (ids || []).forEach(function (id) {
        var c = byId[id];
        if (!c) return;
        if (restrictToPart && c.body_part !== part.id) return; // 部位をまたいだ加点はしない
        var h = hits[id] || (hits[id] = { candidate: c, score: 0, evidence: [] });
        h.score += point;
        if (h.evidence.indexOf(evidence) < 0) h.evidence.push(evidence);
      });
    }
    var scene = findScene(part, answers.scene);
    if (scene) {
      scene.followups.forEach(function (f) {
        if (!whenSatisfied(f, answers)) return; // 条件を満たさない深掘りの古い回答は加点しない
        var o = optionOf(f, answers[f.id]);
        if (o) add(o.candidate_ids, '「' + o.label + '」という回答から（場面：' + scene.label + '）', false);
      });
    }
    ['pain_quality', 'time_of_day'].forEach(function (qid) {
      var q = findCommon(tree, qid);
      var title = qid === 'pain_quality' ? '痛み・つらさの性質' : '痛む時間帯';
      // pain_quality は複数選択（配列）。旧形式の単一選択（文字列）も同じ扱いにする。
      // 場面・深掘りで既に答えた性質は、共通質問側では二重に加点しない（v0.8）。
      var ids = answerIds(answers[qid]);
      if (qid === 'pain_quality') {
        var derived = answeredPainQualityIds(tree, part, answers);
        ids = ids.filter(function (id) { return derived.indexOf(id) < 0; });
      }
      ids.forEach(function (oid) {
        var o = optionOf(q, oid);
        if (o && o.candidate_ids && o.candidate_ids.length) {
          add(o.candidate_ids, '「' + o.label + '」という回答から（' + title + '）', true);
        }
      });
    });
    var list = Object.keys(hits).map(function (id) { return hits[id]; });
    list.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var ea = isEmergencyId(a.candidate.id) ? 0 : 1, eb = isEmergencyId(b.candidate.id) ? 0 : 1;
      if (ea !== eb) return ea - eb;
      return order[a.candidate.id] - order[b.candidate.id];
    });
    var top = list.slice(0, MAX_SHOWN);
    // 安全側の設計: 緊急系の候補に1点でも入っていれば、上位3件から漏らさない
    list.forEach(function (h) {
      if (isEmergencyId(h.candidate.id) && top.indexOf(h) < 0) {
        for (var i = top.length - 1; i >= 0; i--) {
          if (!isEmergencyId(top[i].candidate.id)) { top[i] = h; break; }
        }
      }
    });
    top.sort(function (a, b) { return list.indexOf(a) - list.indexOf(b); });
    return { all: list, top: top };
  }

  /* 共通質問による表示強調（スコアには使わない） */
  function emphasis(answers) {
    var sev = typeof answers.severity === 'number' ? answers.severity : null;
    return {
      month: answers.duration === 'month',
      severe: sev !== null && sev >= 8,
      fever: answers.fever === 'yes'
    };
  }

  /* 危険サイン判定（SPEC §3.4） */
  function redFlagInfo(top, answers) {
    var em = emphasis(answers);
    var reasons = [], flags = [];
    var hasEmergency = top.some(function (h) { return isEmergencyId(h.candidate.id); });
    var withFlags = top.filter(function (h) { return h.candidate.red_flags && h.candidate.red_flags.length; });
    var triggered = em.month || em.severe || em.fever;
    if (hasEmergency) reasons.push('緊急性の高い内容に当てはまる回答があります');
    if (withFlags.length && triggered) {
      if (em.severe) reasons.push('痛み・つらさの強さが8以上');
      if (em.fever) reasons.push('発熱がある');
      if (em.month) reasons.push('1か月以上続く・繰り返している');
    }
    var show = reasons.length > 0;
    if (show) {
      top.forEach(function (h) {
        (h.candidate.red_flags || []).forEach(function (f) { if (flags.indexOf(f) < 0) flags.push(f); });
      });
    }
    return { show: show, reasons: reasons, flags: flags, emphasis: em };
  }

  /* BMI（数値と一般的な区分のみ） */
  function bmi(heightCm, weightKg) {
    var h = parseFloat(heightCm), w = parseFloat(weightKg);
    if (!(h >= 50 && h <= 250 && w >= 10 && w <= 400)) return null;
    var v = w / Math.pow(h / 100, 2);
    var label = v < 18.5 ? 'やせの区分' : v < 25 ? '標準の区分' : '肥満の区分';
    return { value: Math.round(v * 10) / 10, label: label };
  }

  /* ---------- 記録（履歴）の集計。診断ではなく、記録の傾向を見るためのもの ---------- */
  // ローカル日付キー 'YYYY-MM-DD'（カレンダー表示用）
  function dayKey(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  // 期間内の記録だけに絞る。days が null なら全期間。nowMs はテスト用に差し替え可能。
  function recordsInPeriod(records, days, nowMs) {
    var list = (records || []).slice();
    if (!days) return list;
    var since = (typeof nowMs === 'number' ? nowMs : Date.now()) - days * 24 * 60 * 60 * 1000;
    return list.filter(function (r) {
      var t = new Date(r.created_at).getTime();
      return !isNaN(t) && t >= since;
    });
  }
  function countBy(list, pick) {
    var counts = {}, order = [];
    list.forEach(function (r) {
      // pick が配列を返したら複数選択として、それぞれ1件ずつ数える
      var labels = pick(r);
      if (!Array.isArray(labels)) labels = [labels];
      if (!labels.length) labels = ['未記録'];
      labels.forEach(function (label) {
        label = label || '未記録';
        if (!(label in counts)) { counts[label] = 0; order.push(label); }
        counts[label]++;
      });
    });
    return order.map(function (label) {
      return { label: label, count: counts[label],
        share: list.length ? Math.round((counts[label] / list.length) * 100) : 0 };
    }).sort(function (a, b) { return b.count - a.count || order.indexOf(a.label) - order.indexOf(b.label); });
  }
  function commonAnswer(r, qid) {
    var c = r.common_answers && r.common_answers[qid];
    return c && c.answer ? c.answer : '';
  }
  // 痛みの性質のラベル一覧。複数選択は answer_ids、旧記録は answer（単一）から読む
  function painQualityLabels(r) {
    var c = r.common_answers && r.common_answers.pain_quality;
    if (!c) return [];
    if (Array.isArray(c.answers) && c.answers.length) return c.answers;
    if (c.answer) return String(c.answer).split('、').filter(Boolean);
    return [];
  }
  // 部位別・時間帯別・きっかけ別の集計（件数と、記録全体に占める割合）
  function patternStats(records, days, nowMs) {
    var list = recordsInPeriod(records, days, nowMs);
    return {
      total: list.length,
      byPart: countBy(list, function (r) { return r.body_part && r.body_part.label; }),
      byTimeOfDay: countBy(list, function (r) { return commonAnswer(r, 'time_of_day'); }),
      byTrigger: countBy(list, function (r) { return commonAnswer(r, 'trigger'); }),
      byPainQuality: countBy(list, painQualityLabels),
      byMedication: countBy(list, function (r) {
        var m = medicationOf(r);
        if (m.taken) return m.name ? '💊 ' + m.name : '💊 薬を飲んだ（名前未記録）';
        return m.recorded ? '薬は飲んでいない' : '薬は未記録';
      }),
      // 薬を飲んだ記録だけを母数に、朝・昼・晩を複数選択としてそれぞれ数える
      byMedicationTime: countBy(list.filter(hasMedication), function (r) {
        var labels = medicationTimeLabels(r);
        return labels.length ? labels : ['時間帯未記録'];
      })
    };
  }
  // 日付キー -> その日の記録（新しい順のまま）
  function recordsByDay(records) {
    var map = {};
    (records || []).forEach(function (r) {
      var k = dayKey(r.created_at);
      if (!k) return;
      (map[k] = map[k] || []).push(r);
    });
    return map;
  }

  /* ---------- 部位フィルタと薬の記録（v0.7、時間帯・回数はv0.10） ----------
   * 薬は各痛み記録にひも付けて記録する（どの痛みに対して使ったかが分かる形）。
   * 旧記録には medication が無い、または times / count が無いので、
   * 無い場合は「未記録」として扱い壊さない。 */
  var MEDICATION_TIMES = [
    { id: 'morning', label: '朝' },
    { id: 'noon', label: '昼' },
    { id: 'evening', label: '晩' }
  ];
  // 朝・昼・晩の複数選択を、既知のIDだけ・朝昼晩の順・重複なしにそろえる
  function normalizeMedicationTimes(times) {
    var picked = {};
    (Array.isArray(times) ? times : []).forEach(function (id) { picked[id] = true; });
    return MEDICATION_TIMES.filter(function (t) { return picked[t.id]; })
      .map(function (t) { return t.id; });
  }
  // 回数は任意。1〜99の整数だけを有効とし、それ以外（未入力・不正値）は null（未記録）
  function normalizeMedicationCount(count) {
    if (count === null || count === undefined || count === '') return null;
    var n = typeof count === 'number' ? count : Number(String(count).trim());
    if (!isFinite(n) || Math.floor(n) !== n || n < 1 || n > 99) return null;
    return n;
  }
  function medicationTimeLabels(r) {
    var picked = {};
    medicationOf(r).times.forEach(function (id) { picked[id] = true; });
    return MEDICATION_TIMES.filter(function (t) { return picked[t.id]; })
      .map(function (t) { return t.label; });
  }
  function partKey(r) {
    if (!r || !r.body_part) return '';
    return r.body_part.id || r.body_part.label || '';
  }
  // 記録のある部位の一覧（件数付き）。フィルタの選択肢に使う。
  function partFilterOptions(records) {
    var counts = {}, labels = {}, order = [];
    (records || []).forEach(function (r) {
      var k = partKey(r);
      if (!k) return;
      if (!(k in counts)) { counts[k] = 0; labels[k] = r.body_part.label || k; order.push(k); }
      counts[k]++;
    });
    return order.map(function (k) { return { id: k, label: labels[k], count: counts[k] }; });
  }
  // partId が null / '' / 'all' なら全部位。それ以外はその部位の記録だけ。
  function filterRecordsByPart(records, partId) {
    var list = (records || []).slice();
    if (!partId || partId === 'all') return list;
    return list.filter(function (r) { return partKey(r) === partId; });
  }
  // 薬の記録を {taken, name, times, count, recorded} にそろえる。
  // recorded=false は旧記録など薬情報そのものが無い場合（未記録）。
  // times / count が無い旧形式は、時間帯・回数未記録として読む。
  function medicationOf(r) {
    var m = r && r.medication;
    if (!m || typeof m !== 'object') {
      return { taken: false, name: '', times: [], count: null, recorded: false };
    }
    var taken = m.taken === true;
    return {
      taken: taken,
      name: taken && typeof m.name === 'string' ? m.name : '',
      times: taken ? normalizeMedicationTimes(m.times) : [],
      count: taken ? normalizeMedicationCount(m.count) : null,
      recorded: true
    };
  }
  function hasMedication(r) { return medicationOf(r).taken; }
  // 薬の付け外し。元の記録は壊さず、新しいオブジェクトを返す。
  // 外す（taken=false）ときは薬名・時間帯・回数も消す。
  function setMedication(record, taken, name, times, count) {
    var next = {};
    Object.keys(record || {}).forEach(function (k) { next[k] = record[k]; });
    next.medication = taken
      ? { taken: true, name: typeof name === 'string' ? name.trim() : '',
          times: normalizeMedicationTimes(times), count: normalizeMedicationCount(count) }
      : { taken: false, name: '', times: [], count: null };
    return next;
  }
  function medicationLabel(r) {
    var m = medicationOf(r);
    if (!m.taken) return m.recorded ? '薬は飲んでいない' : '薬は未記録';
    var detail = [];
    var labels = medicationTimeLabels(r);
    if (labels.length) detail.push(labels.join('・'));
    if (m.count !== null) detail.push(m.count + '回');
    return (m.name ? '💊 ' + m.name : '💊 薬を飲んだ') +
      (detail.length ? '（' + detail.join('、') + '）' : '');
  }
  // 薬を飲んだ記録のある日付キー一覧（カレンダーの薬アイコン用）。
  // 部位フィルタ後の記録を渡せば、アイコンもフィルタに追随する。
  function medicationDays(records) {
    var days = {};
    (records || []).forEach(function (r) {
      if (!hasMedication(r)) return;
      var k = dayKey(r.created_at);
      if (k) days[k] = (days[k] || 0) + 1;
    });
    return days;
  }

  /* ---------- バックアップ（記録の書き出し・読み込み） ----------
   * 記録は端末内だけにあるため、機種変更やブラウザの自動削除で消え得る。
   * 本人がファイルとして書き出し、別の端末で読み込める形にする。外部送信はしない。 */
  var BACKUP_FORMAT = 'karada-memo-backup';
  function makeBackup(profile, history, nowIso) {
    return {
      format: BACKUP_FORMAT,
      version: 1,
      exported_at: nowIso || new Date().toISOString(),
      profile: profile || { sex: '', height: '', weight: '' },
      history: Array.isArray(history) ? history : []
    };
  }
  function isRecord(r) {
    return !!r && typeof r === 'object' && typeof r.id === 'string' && r.id !== '' &&
      typeof r.created_at === 'string' && !isNaN(new Date(r.created_at)) &&
      !!r.body_part && typeof r.body_part.label === 'string';
  }
  // 薬情報が壊れている記録は、記録自体は残して薬情報だけ落とす（旧記録互換）。
  function normalizeRecord(r) {
    if (!r.medication || typeof r.medication !== 'object' || typeof r.medication.taken !== 'boolean') {
      if (!('medication' in r)) return r;
      var copy = {};
      Object.keys(r).forEach(function (k) { if (k !== 'medication') copy[k] = r[k]; });
      return copy;
    }
    return setMedication(r, r.medication.taken, r.medication.name,
      r.medication.times, r.medication.count);
  }
  // テキストを検証して {profile, history, skipped} を返す。形式が違えば null。
  function parseBackup(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { return null; }
    if (!data || data.format !== BACKUP_FORMAT || !Array.isArray(data.history)) return null;
    var history = [], skipped = 0;
    data.history.forEach(function (r) {
      if (isRecord(r)) history.push(normalizeRecord(r)); else skipped++;
    });
    var p = data.profile || {};
    return {
      profile: { sex: p.sex || '', height: p.height || '', weight: p.weight || '' },
      history: history,
      skipped: skipped
    };
  }
  // 既存の記録を消さず、id が重なるものは飛ばして取り込む。新しい順に並べ直す。
  function mergeHistory(current, incoming) {
    var seen = {}, added = 0, duplicates = 0;
    var list = (current || []).slice();
    list.forEach(function (r) { if (r && r.id) seen[r.id] = true; });
    (incoming || []).forEach(function (r) {
      if (!isRecord(r)) return;
      if (seen[r.id]) { duplicates++; return; }
      seen[r.id] = true;
      list.push(normalizeRecord(r));
      added++;
    });
    list.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
    return { list: list, added: added, duplicates: duplicates };
  }

  return { MAX_SHOWN: MAX_SHOWN, isEmergencyId: isEmergencyId, findPart: findPart, findScene: findScene,
    makeBackup: makeBackup, parseBackup: parseBackup, mergeHistory: mergeHistory,
    findCommon: findCommon, optionOf: optionOf, stepsFor: stepsFor, score: score, emphasis: emphasis,
    redFlagInfo: redFlagInfo, bmi: bmi, whenSatisfied: whenSatisfied, optionsForPart: optionsForPart,
    severityGuide: severityGuide, answeredPainQualityIds: answeredPainQualityIds,
    recordedPainQualityIds: recordedPainQualityIds, sanitizePainQualityAnswer: sanitizePainQualityAnswer,
    dayKey: dayKey, recordsInPeriod: recordsInPeriod,
    patternStats: patternStats, recordsByDay: recordsByDay, answerIds: answerIds, isAnswered: isAnswered,
    partKey: partKey, partFilterOptions: partFilterOptions, filterRecordsByPart: filterRecordsByPart,
    medicationOf: medicationOf, hasMedication: hasMedication, setMedication: setMedication,
    medicationLabel: medicationLabel, medicationDays: medicationDays,
    MEDICATION_TIMES: MEDICATION_TIMES, medicationTimeLabels: medicationTimeLabels,
    normalizeMedicationTimes: normalizeMedicationTimes,
    normalizeMedicationCount: normalizeMedicationCount };
});
