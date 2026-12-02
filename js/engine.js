/* Логика тестирования (без DOM): тест, оценка, работа над ошибками.
   Состояние сессии — обычный JSON-объект, его можно сохранять в LocalStorage. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var LETTERS = ["А", "Б", "В", "Г", "Д"];
  var SIZES = [30, 50, 100];

  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* Оценка: доля верных ответов с первого раза, 0–100, один знак после запятой. */
  function scoreOf(correct, total) {
    if (!total) return 0;
    return Math.round((correct * 1000) / total) / 10;
  }

  function gradeFor(score) {
    if (score >= 90) return "Отлично";
    if (score >= 80) return "Хорошо";
    if (score >= 70) return "Удовлетворительно";
    return "Неудовлетворительно";
  }

  function modeLabel(mode, sections) {
    if (mode === "full") return "Полный тест";
    var m = /^q(\d+)$/.exec(mode);
    if (m) return m[1] + " вопросов";
    m = /^sec(\d+)$/.exec(mode);
    if (m && sections && sections[+m[1]]) return "Тема: " + sections[+m[1]];
    return mode;
  }

  /* Порядок вариантов: перемешиваем только там, где варианты не ссылаются друг на друга. */
  function makePerm(q, rng, doShuffle) {
    var idx = q.o.map(function (_, i) { return i; });
    return q.sh && doShuffle ? shuffle(idx, rng) : idx;
  }

  function pickIds(bank, mode, rng) {
    var ids = bank.map(function (q) { return q.id; });
    var m;
    if (mode === "full") return shuffle(ids, rng);
    if ((m = /^q(\d+)$/.exec(mode))) {
      var n = +m[1];
      if (SIZES.indexOf(n) < 0) throw new Error("Неизвестный режим: " + mode);
      return shuffle(ids, rng).slice(0, Math.min(n, ids.length));
    }
    if ((m = /^sec(\d+)$/.exec(mode))) {
      var s = +m[1];
      var sec = bank.filter(function (q) { return q.s === s; }).map(function (q) { return q.id; });
      if (!sec.length) throw new Error("Неизвестная тема: " + mode);
      return shuffle(sec, rng);
    }
    throw new Error("Неизвестный режим: " + mode);
  }

  /* Новая сессия. phase: question | result | cycle | done */
  function newSession(bank, mode, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var doShuffle = opts.shuffleOptions !== false;
    var byId = {};
    bank.forEach(function (q) { byId[q.id] = q; });
    var ids = pickIds(bank, mode, rng);
    var perms = {};
    ids.forEach(function (id) { perms[id] = makePerm(byId[id], rng, doShuffle); });
    return {
      v: 1,
      mode: mode,
      startedAt: opts.now || Date.now(),
      stage: "main",          // main | review
      phase: "question",
      queue: ids,             // вопросы текущего раунда
      pos: 0,
      round: 0,               // 0 — основной тест, 1.. — циклы работы над ошибками
      perms: perms,           // id -> порядок исходных индексов вариантов
      picked: null,           // выбранная позиция (в показанном порядке) на текущем вопросе
      roundWrong: [],         // неверные ответы в текущем раунде
      total: ids.length,
      results: {},            // основной тест: id -> true/false (первый ответ)
      correct: null,
      score: null,
      cycles: 0,
      finishedAt: null
    };
  }

  function current(s, byId) {
    if (s.phase !== "question") return null;
    var id = s.queue[s.pos];
    var q = byId[id];
    var perm = s.perms[id];
    return {
      q: q,
      perm: perm,
      options: perm.map(function (i) { return q.o[i]; }),
      correctPos: perm.indexOf(q.c),
      index: s.pos + 1,
      size: s.queue.length,
      picked: s.picked
    };
  }

  /* Ответ на текущий вопрос. Повторный ответ игнорируется (защита от двойного нажатия). */
  function answer(s, byId, displayPos) {
    if (s.phase !== "question" || s.picked !== null) return { status: "ignored" };
    var id = s.queue[s.pos];
    var perm = s.perms[id];
    if (!(displayPos >= 0 && displayPos < perm.length) || displayPos % 1 !== 0) return { status: "invalid" };
    var ok = perm[displayPos] === byId[id].c;
    s.picked = displayPos;
    if (s.stage === "main") s.results[id] = ok;   // первый ответ фиксируется навсегда
    if (!ok) s.roundWrong.push(id);
    return { status: "ok", ok: ok, correctPos: perm.indexOf(byId[id].c) };
  }

  /* Переход после ответа. Возвращает новую фазу. */
  function next(s, rng) {
    rng = rng || Math.random;
    if (s.phase !== "question" || s.picked === null) return s.phase;
    s.picked = null;
    s.pos++;
    if (s.pos < s.queue.length) return s.phase;
    // конец раунда
    if (s.stage === "main") {
      var correct = 0;
      s.queue.forEach(function (id) { if (s.results[id]) correct++; });
      s.correct = correct;
      s.score = scoreOf(correct, s.total);
      s.finishedAt = Date.now();
      s.phase = "result";
    } else {
      s.cycles = s.round;
      s.phase = s.roundWrong.length ? "cycle" : "done";
    }
    return s.phase;
  }

  /* Вопросы основного теста, на которые дан неверный первый ответ. */
  function mainWrong(s) {
    return s.queue && s.stage === "main" && s.phase === "result"
      ? s.queue.filter(function (id) { return !s.results[id]; })
      : (s.mainWrong || []);
  }

  /* Запуск работы над ошибками (из результата основного теста). */
  function startReview(s, rng, opts) {
    rng = rng || Math.random;
    if (s.phase !== "result") return false;
    var wrong = s.queue.filter(function (id) { return !s.results[id]; });
    if (!wrong.length) return false;
    s.mainWrong = wrong;
    s.mainQueue = s.queue;
    return beginRound(s, wrong, rng, 1, opts);
  }

  function beginRound(s, ids, rng, round, opts) {
    s.stage = "review";
    s.round = round;
    s.queue = shuffle(ids, rng);
    s.pos = 0;
    s.picked = null;
    s.roundWrong = [];
    s.phase = "question";
    return true;
  }

  /* Следующий цикл: остаются только те, на кого ответили неверно в предыдущем цикле. */
  function nextCycle(s, rng, byId) {
    rng = rng || Math.random;
    if (s.phase !== "cycle") return false;
    var ids = s.roundWrong.slice();
    ids.forEach(function (id) {
      if (byId) {
        // новый порядок вариантов в каждом цикле (если безопасно)
        s.perms[id] = makePerm(byId[id], rng, true);
      }
    });
    return beginRound(s, ids, rng, s.round + 1);
  }

  /* Статистика основного теста по темам. */
  function statsBySection(s, byId, sections) {
    var map = {};
    var ids = s.mainQueue || s.queue;
    ids.forEach(function (id) {
      var q = byId[id];
      var e = map[q.s] || (map[q.s] = { section: sections[q.s], total: 0, correct: 0 });
      e.total++;
      if (s.results[id]) e.correct++;
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function progress(s) {
    return { done: s.pos + (s.picked !== null ? 1 : 0), size: s.queue.length };
  }

  /* Проверка структуры сохранённой сессии (защита от повреждённого LocalStorage). */
  function validSession(s, byId) {
    try {
      if (!s || s.v !== 1 || !Array.isArray(s.queue) || !s.perms || typeof s.pos !== "number") return false;
      if (["question", "result", "cycle", "done"].indexOf(s.phase) < 0) return false;
      if (s.pos < 0 || s.pos > s.queue.length) return false;
      for (var i = 0; i < s.queue.length; i++) {
        var q = byId[s.queue[i]];
        var p = s.perms[s.queue[i]];
        if (!q || !Array.isArray(p) || p.length !== q.o.length) return false;
        var sorted = p.slice().sort();
        for (var k = 0; k < sorted.length; k++) if (sorted[k] !== k) return false;
      }
      if (s.phase === "question" && (s.pos >= s.queue.length)) return false;
      if (s.picked !== null && !(s.picked >= 0 && s.picked < 5)) return false;
      return true;
    } catch (e) { return false; }
  }

  return {
    LETTERS: LETTERS, SIZES: SIZES, shuffle: shuffle, scoreOf: scoreOf, gradeFor: gradeFor,
    modeLabel: modeLabel, newSession: newSession, current: current, answer: answer, next: next,
    startReview: startReview, nextCycle: nextCycle, statsBySection: statsBySection,
    progress: progress, validSession: validSession, mainWrong: mainWrong
  };
});
