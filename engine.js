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
        steps.push({ kind: 'common', id: q.id, question: q.question, options: optionsForPart(q, part),
          type: q.type || 'choice', deepening: !!q.deepening,
          scale_guide: q.scale_guide || null, scale_note: q.scale_note || null });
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
      var o = optionOf(q, answers[qid]);
      if (o && o.candidate_ids && o.candidate_ids.length) {
        var title = qid === 'pain_quality' ? '痛み・つらさの性質' : '痛む時間帯';
        add(o.candidate_ids, '「' + o.label + '」という回答から（' + title + '）', true);
      }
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

  return { MAX_SHOWN: MAX_SHOWN, isEmergencyId: isEmergencyId, findPart: findPart, findScene: findScene,
    findCommon: findCommon, optionOf: optionOf, stepsFor: stepsFor, score: score, emphasis: emphasis,
    redFlagInfo: redFlagInfo, bmi: bmi, whenSatisfied: whenSatisfied, optionsForPart: optionsForPart,
    severityGuide: severityGuide };
});
