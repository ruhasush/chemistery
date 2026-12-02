/* Интерфейс тренажёра. Вся логика — в Engine (engine.js), хранение — LocalStorage. */
(function () {
  "use strict";

  var BANK = window.QUESTIONS || [];
  var SECTIONS = window.SECTIONS || [];
  var BY_ID = {};
  BANK.forEach(function (q) { BY_ID[q.id] = q; });
  var KEY_SESSION = "chemtest.v1.session";
  var KEY_HISTORY = "chemtest.v1.history";
  var app = document.getElementById("app");
  var session = null;
  var memStore = {}; // запасное хранилище, если LocalStorage недоступен

  /* ---------- хранилище ---------- */
  function lsGet(k) {
    try { var v = window.localStorage.getItem(k); return v === null ? (memStore[k] || null) : v; }
    catch (e) { return memStore[k] || null; }
  }
  function lsSet(k, v) {
    memStore[k] = v;
    try { window.localStorage.setItem(k, v); } catch (e) { /* недоступно — работаем в памяти */ }
  }
  function lsDel(k) {
    delete memStore[k];
    try { window.localStorage.removeItem(k); } catch (e) { /* ignore */ }
  }
  function loadSession() {
    var raw = lsGet(KEY_SESSION);
    if (!raw) return null;
    try {
      var s = JSON.parse(raw);
      return Engine.validSession(s, BY_ID) ? s : null;
    } catch (e) { return null; }
  }
  function saveSession() { if (session) lsSet(KEY_SESSION, JSON.stringify(session)); }
  function clearSession() { session = null; lsDel(KEY_SESSION); }
  function loadHistory() {
    try {
      var h = JSON.parse(lsGet(KEY_HISTORY) || "[]");
      return Array.isArray(h) ? h : [];
    } catch (e) { return []; }
  }
  function pushHistory(entry) {
    var h = loadHistory();
    h.unshift(entry);
    lsSet(KEY_HISTORY, JSON.stringify(h.slice(0, 30)));
  }

  /* ---------- вспомогательное ---------- */
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  /* Текст с формулами LaTeX ($...$ и $$...$$) -> DOM. Формулы рисует KaTeX. */
  var MATH_RE = /\$\$([\s\S]+?)\$\$|\$([\s\S]+?)\$/g;
  function rich(text, tag) {
    var box = el(tag || "span", { class: "rich" });
    var last = 0, m;
    MATH_RE.lastIndex = 0;
    while ((m = MATH_RE.exec(text))) {
      if (m.index > last) box.appendChild(document.createTextNode(text.slice(last, m.index)));
      var tex = (m[1] !== undefined ? m[1] : m[2]).trim();
      var holder = el("span", { class: "math" });
      try {
        if (!window.katex) throw new Error("katex missing");
        window.katex.render(tex, holder, { displayMode: m[1] !== undefined, throwOnError: false, strict: "ignore", output: "html" });
      } catch (e) {
        holder.textContent = tex;
      }
      box.appendChild(holder);
      last = m.index + m[0].length;
    }
    if (last < text.length) box.appendChild(document.createTextNode(text.slice(last)));
    return box;
  }

  function plural(n, one, few, many) {
    var a = n % 10, b = n % 100;
    if (a === 1 && b !== 11) return one;
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
    return many;
  }
  function fmtScore(x) {
    var s = (Math.round(x * 10) / 10).toFixed(1).replace(".", ",");
    return s.slice(-2) === ",0" ? s.slice(0, -2) : s;
  }
  function fmtDate(t) {
    try {
      return new Date(t).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }
  function gradeClass(score) { return score >= 90 ? "g5" : score >= 80 ? "g4" : score >= 70 ? "g3" : "g2"; }
  function render(nodes, keepScroll) {
    var y = window.pageYOffset;
    app.textContent = "";
    nodes.forEach(function (n) { if (n) app.appendChild(n); });
    fitMath();
    window.scrollTo(0, keepScroll ? y : 0);
  }

  /* Длинные формулы не переносятся: выносим их в отдельную строку с горизонтальной прокруткой. */
  function fitMath() {
    var holders = app.querySelectorAll(".math");
    for (var i = 0; i < holders.length; i++) {
      var h = holders[i];
      h.classList.remove("wide");
      var box = h.closest(".otext, .qtext, .theory") || app;
      if (h.getBoundingClientRect().width > box.clientWidth + 1 && !h.querySelector(".katex-display")) h.classList.add("wide");
    }
  }
  var resizeTimer = null;
  window.addEventListener("resize", function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(fitMath, 120); });
  function footer() { return el("footer", { text: "Данные теста хранятся только в вашем браузере." }); }

  /* ---------- главная ---------- */
  function viewHome() {
    var nodes = [];
    nodes.push(el("div", { class: "hero" }, [
      el("h1", { text: "Химия: подготовка к экзамену" }),
      el("p", { text: BANK.length + " вопросов с теоретическими пояснениями. Выберите режим и отвечайте кнопками." })
    ]));

    if (session) {
      var s = session;
      var info;
      if (s.phase === "question") {
        var p = Engine.progress(s);
        info = (s.stage === "main" ? "Основной тест" : "Работа над ошибками, цикл " + s.round) + ": отвечено " + p.done + " из " + p.size + ".";
      } else if (s.phase === "result") info = "Тест завершён, результат: " + fmtScore(s.score) + " / 100.";
      else if (s.phase === "cycle") info = "Работа над ошибками: цикл " + s.round + " завершён.";
      else info = "Работа над ошибками завершена.";
      nodes.push(el("div", { class: "card" }, [
        el("h2", { text: "Незавершённый тест" }),
        el("p", { class: "muted", text: Engine.modeLabel(s.mode, SECTIONS) + ". " + info }),
        el("div", { class: "row" }, [
          el("button", { class: "btn primary", id: "btn-continue", text: "Продолжить", onclick: function () { route(); } }),
          el("button", { class: "btn danger", id: "btn-drop", text: "Закрыть без продолжения", onclick: function () {
            if (window.confirm("Закрыть текущий тест? Прогресс будет потерян (результат завершённых тестов сохранится в истории).")) { clearSession(); viewHome(); }
          } })
        ])
      ]));
    }

    var full = el("button", { class: "btn primary mode-btn block", id: "mode-full", onclick: function () { start("full"); } }, [
      el("span", { text: "Полный тест" }), el("small", { text: BANK.length + " вопросов, случайный порядок" })
    ]);
    var shorts = el("div", { class: "grid3" }, Engine.SIZES.map(function (n) {
      return el("button", { class: "btn mode-btn", id: "mode-q" + n, onclick: function () { start("q" + n); } }, [
        el("span", { text: String(n) }), el("small", { text: "вопросов" })
      ]);
    }));
    var themes = el("div", { class: "themes" }, SECTIONS.map(function (name, i) {
      var cnt = BANK.filter(function (q) { return q.s === i; }).length;
      return el("button", { class: "btn mode-btn", id: "mode-sec" + i, onclick: function () { start("sec" + i); } }, [
        el("span", { text: name }), el("small", { text: cnt + " вопросов" })
      ]);
    }));
    nodes.push(el("div", { class: "card" }, [el("h2", { text: "Новый тест" }), full]));
    nodes.push(el("div", { class: "card" }, [el("h2", { text: "Короткие тесты" }), shorts]));
    nodes.push(el("div", { class: "card" }, [el("h2", { text: "По темам" }), themes]));

    var h = loadHistory();
    if (h.length) {
      nodes.push(el("div", { class: "card" }, [
        el("h2", { text: "История результатов" }),
        el("ul", { class: "hist", id: "history" }, h.slice(0, 10).map(function (e) {
          return el("li", null, [
            el("span", { text: fmtDate(e.t) + " · " + e.label }),
            el("span", { class: "sc", text: fmtScore(e.score) + " / 100 · " + e.grade })
          ]);
        })),
        el("button", { class: "btn small ghost", id: "btn-clear-history", text: "Очистить историю", onclick: function () {
          if (window.confirm("Удалить всю историю результатов?")) { lsDel(KEY_HISTORY); viewHome(); }
        } })
      ]));
    }
    nodes.push(el("div", { class: "card" }, [
      el("h2", { text: "Как это работает" }),
      el("p", { class: "note", text: "Каждый вопрос в основном тесте показывается один раз. Итог — оценка из 100 (доля верных ответов с первого раза): 90–100 отлично, 80–89 хорошо, 70–79 удовлетворительно, менее 70 неудовлетворительно. После теста можно пройти работу над ошибками: верно решённые вопросы выбывают, неверные повторяются циклами, пока все не будут решены. Первоначальный результат при этом не меняется." })
    ]));
    nodes.push(footer());
    render(nodes);
  }

  function start(mode) {
    if (session && session.phase !== "done" && !window.confirm("У вас есть незавершённый тест. Начать новый? Текущий прогресс будет потерян.")) return;
    session = Engine.newSession(BANK, mode);
    saveSession();
    route();
  }

  /* ---------- маршрутизация по фазе сессии ---------- */
  function route() {
    if (!session) return viewHome();
    if (session.phase === "question") return viewQuestion();
    if (session.phase === "result") return viewResult();
    if (session.phase === "cycle") return viewCycle();
    return viewDone();
  }

  /* ---------- вопрос ---------- */
  function viewQuestion() {
    var c = Engine.current(session, BY_ID);
    var q = c.q;
    var answered = session.picked !== null;
    var review = session.stage === "review";
    var done = c.index - 1 + (answered ? 1 : 0);

    var top = el("div", { class: "topbar" }, [
      el("div", { class: "topline" }, [
        el("button", { class: "btn small ghost", id: "btn-menu", text: "← Меню", onclick: function () { viewHome(); } }),
        el("span", { class: "counter", id: "counter", text: "Вопрос " + c.index + " из " + c.size }),
        el("span", { class: "badge" + (review ? " review" : ""), text: review ? "Работа над ошибками · цикл " + session.round : Engine.modeLabel(session.mode, SECTIONS) })
      ]),
      el("div", { class: "bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(c.size), "aria-valuenow": String(done) }, [
        el("i", { style: "width:" + Math.round((done * 100) / c.size) + "%" })
      ])
    ]);

    var card = el("div", { class: "card", id: "qcard" });
    card.appendChild(el("div", { class: "qnum", text: "Вопрос №" + q.id + " · " + SECTIONS[q.s] }));
    (q.f || []).forEach(function (f) {
      var img = el("img", { src: "images/" + f, alt: "Рисунок к вопросу " + q.id, loading: "eager", "data-q": String(q.id) });
      img.addEventListener("error", function () { img.replaceWith(el("p", { class: "note", text: "Не удалось загрузить рисунок «" + f + "»." })); });
      card.appendChild(el("figure", { class: "figure" }, [img, el("figcaption", { text: "Рисунок к вопросу " + q.id })]));
    });
    card.appendChild(el("div", { class: "qtext", id: "qtext" }, [rich(q.q)]));

    var opts = el("div", { class: "opts", role: "group", "aria-label": "Варианты ответа" });
    c.options.forEach(function (text, i) {
      var cls = "opt";
      var mark = "";
      if (answered) {
        if (i === c.correctPos) { cls += " correct"; mark = "✓"; }
        else if (i === session.picked) { cls += " wrong"; mark = "✗"; }
        else cls += " dim";
      }
      var b = el("button", { class: cls, type: "button", "data-i": String(i), "aria-label": "Вариант " + Engine.LETTERS[i] }, [
        el("span", { class: "letter", text: Engine.LETTERS[i] }),
        el("span", { class: "otext" }, [rich(text)]),
        mark ? el("span", { class: "mark", text: mark }) : null
      ]);
      if (answered) b.disabled = true;
      else b.addEventListener("click", function () { onAnswer(i); });
      opts.appendChild(b);
    });
    card.appendChild(opts);

    var nodes = [top, card];
    if (answered) {
      var ok = session.perms[q.id][session.picked] === q.c;
      var fb = el("div", { class: "feedback " + (ok ? "ok" : "bad"), id: "feedback" }, [
        el("div", { class: "verdict", text: ok ? "Верно!" : "Неверно. Правильный ответ: " + Engine.LETTERS[c.correctPos] }),
        el("div", { class: "theory" }, [el("b", { text: "Краткая теория" }), rich(q.t)])
      ]);
      card.appendChild(fb);
      var last = c.index === c.size;
      var label = last ? (review ? "К итогам цикла →" : "К результату →") : "Следующий вопрос →";
      nodes.push(el("div", { class: "nextwrap" }, [
        el("button", { class: "btn primary block", id: "btn-next", text: label, onclick: onNext })
      ]));
    }
    nodes.push(footer());
    render(nodes, answered);
    if (answered) {
      var f = document.getElementById("feedback");
      if (f && f.scrollIntoView) f.scrollIntoView({ block: "nearest", behavior: "smooth" });
      var nb = document.getElementById("btn-next");
      if (nb) nb.focus({ preventScroll: true });
    }
  }

  function onAnswer(i) {
    var r = Engine.answer(session, BY_ID, i);
    if (r.status !== "ok") return;
    saveSession();
    viewQuestion();
  }

  function onNext() {
    if (!session || session.phase !== "question" || session.picked === null) return;
    var prev = session.phase;
    Engine.next(session);
    if (prev === "question" && session.phase === "result" && !session.histSaved) {
      session.histSaved = true;
      pushHistory({
        t: Date.now(), label: Engine.modeLabel(session.mode, SECTIONS), mode: session.mode,
        score: session.score, correct: session.correct, total: session.total, grade: Engine.gradeFor(session.score)
      });
    }
    saveSession();
    route();
  }

  /* ---------- результат основного теста ---------- */
  function resultCard() {
    var s = session;
    var wrongCount = s.total - s.correct;
    var grade = Engine.gradeFor(s.score);
    var c = el("div", { class: "card score-card", id: "result" }, [
      el("div", { class: "muted", text: Engine.modeLabel(s.mode, SECTIONS) }),
      el("div", { class: "score", id: "score" }, [fmtScore(s.score), el("small", { text: " / 100" })]),
      el("div", { class: "grade " + gradeClass(s.score), id: "grade", text: grade }),
      el("div", { class: "stats" }, [
        el("div", { class: "stat" }, [el("b", { text: String(s.total) }), el("span", { text: "всего вопросов" })]),
        el("div", { class: "stat" }, [el("b", { text: String(s.correct) }), el("span", { text: "верно с первого раза" })]),
        el("div", { class: "stat" }, [el("b", { text: String(wrongCount) }), el("span", { text: "ошибок" })])
      ])
    ]);
    var stats = Engine.statsBySection(s, BY_ID, SECTIONS);
    if (stats.length) {
      var box = el("div", { style: "text-align:left" }, [el("h2", { text: "По темам" })]);
      stats.forEach(function (e) {
        var pct = e.total ? Math.round((e.correct * 100) / e.total) : 0;
        box.appendChild(el("div", { class: "secrow" }, [
          el("div", { class: "l" }, [el("span", { text: e.section }), el("span", { text: e.correct + " из " + e.total + " (" + pct + "%)" })]),
          el("div", { class: "bar" }, [el("i", { style: "width:" + pct + "%" })])
        ]));
      });
      c.appendChild(box);
    }
    return c;
  }

  function viewResult() {
    var s = session;
    var wrong = s.queue.filter(function (id) { return !s.results[id]; });
    var nodes = [el("div", { class: "hero" }, [el("h1", { text: "Тест завершён" })]), resultCard()];
    var actions = el("div", { class: "card" });
    if (wrong.length) {
      actions.appendChild(el("p", { text: "Можно пройти работу над ошибками: только вопросы, на которые вы ответили неверно (" + wrong.length + "). Верно решённые вопросы исключаются из повторения. Первоначальный результат не изменится." }));
      actions.appendChild(el("button", { class: "btn primary block", id: "btn-review", text: "Работа над ошибками (" + wrong.length + ")", onclick: function () {
        Engine.startReview(session); saveSession(); route();
      } }));
    } else {
      actions.appendChild(el("p", { text: "Ошибок нет — повторять нечего. Отличный результат!" }));
    }
    actions.appendChild(el("div", { class: "row", style: "margin-top:10px" }, [
      el("button", { class: "btn", id: "btn-again", text: "Пройти заново", onclick: function () { var m = session.mode; clearSession(); session = Engine.newSession(BANK, m); saveSession(); route(); } }),
      el("button", { class: "btn", id: "btn-home", text: "На главную", onclick: function () { clearSession(); viewHome(); } })
    ]));
    nodes.push(actions, footer());
    render(nodes);
  }

  /* ---------- итог цикла работы над ошибками ---------- */
  function viewCycle() {
    var s = session;
    var left = s.roundWrong.length;
    var fixed = s.queue.length - left;
    render([
      el("div", { class: "hero" }, [el("h1", { text: "Цикл " + s.round + " завершён" })]),
      el("div", { class: "card", id: "cycle" }, [
        el("div", { class: "stats" }, [
          el("div", { class: "stat" }, [el("b", { text: String(s.queue.length) }), el("span", { text: "вопросов в цикле" })]),
          el("div", { class: "stat" }, [el("b", { text: String(fixed) }), el("span", { text: "исправлено" })]),
          el("div", { class: "stat" }, [el("b", { text: String(left) }), el("span", { text: "осталось" })])
        ]),
        el("p", { text: "Неверно решённые вопросы перейдут в следующий цикл. Оценка основного теста (" + fmtScore(s.score) + " / 100) не меняется." }),
        el("button", { class: "btn primary block", id: "btn-cycle", text: "Цикл " + (s.round + 1) + ": " + left + " " + plural(left, "вопрос", "вопроса", "вопросов"), onclick: function () {
          Engine.nextCycle(session, Math.random, BY_ID); saveSession(); route();
        } }),
        el("button", { class: "btn block", style: "margin-top:10px", text: "← Меню (прогресс сохранён)", onclick: function () { viewHome(); } })
      ]),
      footer()
    ]);
  }

  function viewDone() {
    var s = session;
    render([
      el("div", { class: "hero" }, [el("h1", { text: "Все ошибки исправлены" })]),
      el("div", { class: "card", id: "done" }, [
        el("p", { text: "Работа над ошибками завершена за " + s.cycles + " " + plural(s.cycles, "цикл", "цикла", "циклов") + ". Первоначальный результат основного теста:" }),
        el("div", { style: "text-align:center" }, [
          el("div", { class: "score" }, [fmtScore(s.score), el("small", { text: " / 100" })]),
          el("div", { class: "grade " + gradeClass(s.score), text: Engine.gradeFor(s.score) })
        ]),
        el("p", { class: "note", text: "Верно с первого раза: " + s.correct + " из " + s.total + "." })
      ]),
      el("div", { class: "row" }, [
        el("button", { class: "btn primary", id: "btn-again2", text: "Пройти заново", onclick: function () { var m = s.mode; clearSession(); session = Engine.newSession(BANK, m); saveSession(); route(); } }),
        el("button", { class: "btn", id: "btn-home2", text: "На главную", onclick: function () { clearSession(); viewHome(); } })
      ]),
      footer()
    ]);
  }

  /* ---------- клавиатура: 1–5 / А–Д выбирают вариант, Enter — далее ---------- */
  document.addEventListener("keydown", function (e) {
    if (!session || session.phase !== "question" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (session.picked === null) {
      var n = parseInt(e.key, 10);
      if (n >= 1 && n <= 5) { var b = app.querySelector('.opt[data-i="' + (n - 1) + '"]'); if (b) { e.preventDefault(); onAnswer(n - 1); } }
    } else if (e.key === "Enter" && document.activeElement && document.activeElement.id !== "btn-next") {
      e.preventDefault(); onNext();
    }
  });

  /* ---------- запуск ---------- */
  if (!BANK.length) {
    app.textContent = "Не удалось загрузить базу вопросов (data/questions.js).";
    return;
  }
  session = loadSession();
  if (!session && lsGet(KEY_SESSION)) lsDel(KEY_SESSION); // повреждённые данные
  viewHome();
  window.__app = { get session() { return session; }, bank: BANK }; // для автотестов
})();
