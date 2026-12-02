// Запуск: node tests/engine.test.js  (без зависимостей)
const assert = require("assert");
const path = require("path");
global.window = {};
require(path.join(__dirname, "../data/questions.js"));
const Engine = require("../js/engine.js");
const BANK = window.QUESTIONS, SECTIONS = window.SECTIONS;
const BY = {}; BANK.forEach(q => BY[q.id] = q);
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
function lcg(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function runMain(s, wrongSet, rng) {
  while (s.phase === "question") {
    const c = Engine.current(s, BY);
    const bad = wrongSet.has(c.q.id);
    const k = bad ? (c.correctPos + 1) % c.options.length : c.correctPos;
    assert.strictEqual(Engine.answer(s, BY, k).status, "ok");
    Engine.next(s, rng);
  }
}

t("база: 409 вопросов, id 1..409, 3 темы, корректные поля", () => {
  assert.strictEqual(BANK.length, 409);
  assert.deepStrictEqual(BANK.map(q => q.id), Array.from({ length: 409 }, (_, i) => i + 1));
  assert.strictEqual(SECTIONS.length, 3);
  BANK.forEach(q => {
    assert(q.o.length >= 3 && q.o.length <= 5, "options " + q.id);
    assert(q.c >= 0 && q.c < q.o.length && q.t.trim() && q.q.trim());
    assert.strictEqual(new Set(q.o).size, q.o.length, "dup options " + q.id);
  });
});
t("база полностью совпадает с questions_final.json", () => {
  const src = require("../tools/questions_final.json");
  assert.strictEqual(src.length, 409);
  src.forEach(r => {
    const q = BY[r.id];
    assert.strictEqual(q.q, r.question); assert.strictEqual(q.t, r.theory);
    assert.deepStrictEqual(q.o, r.options.map(o => o.text));
    assert.strictEqual(q.c, r.correct_index);
    assert.deepStrictEqual(q.f, r.figures || []);
  });
});
t("рисунки: 179 и 255–258 привязаны правильно, остальные без рисунков", () => {
  const fig = {}; BANK.forEach(q => { if (q.f.length) fig[q.id] = q.f; });
  assert.deepStrictEqual(fig, { 179: ["image190.png"], 255: ["image214.png"], 256: ["image215.png"], 257: ["image216.png"], 258: ["image217.png"] });
  assert.strictEqual(new Set([255, 256, 257, 258].map(i => BY[i].q)).size, 1);
});
t("оценка и шкала", () => {
  assert.strictEqual(Engine.scoreOf(409, 409), 100);
  assert.strictEqual(Engine.scoreOf(369, 409), 90.2);
  assert.strictEqual(Engine.scoreOf(0, 50), 0);
  const g = Engine.gradeFor;
  [[100, "Отлично"], [90, "Отлично"], [89.9, "Хорошо"], [80, "Хорошо"], [79.9, "Удовлетворительно"], [70, "Удовлетворительно"], [69.9, "Неудовлетворительно"], [0, "Неудовлетворительно"]]
    .forEach(([x, y]) => assert.strictEqual(g(x), y, String(x)));
});
t("полный тест: 409 вопросов, без повторов, случайный порядок", () => {
  const a = Engine.newSession(BANK, "full", { rng: lcg(1) }), b = Engine.newSession(BANK, "full", { rng: lcg(2) });
  assert.strictEqual(a.queue.length, 409); assert.strictEqual(new Set(a.queue).size, 409);
  assert.notDeepStrictEqual(a.queue, b.queue); assert.notDeepStrictEqual(a.queue, BANK.map(q => q.id));
  const seen = [];
  const s = a;
  while (s.phase === "question") { const c = Engine.current(s, BY); seen.push(c.q.id); Engine.answer(s, BY, c.correctPos); Engine.next(s); }
  assert.strictEqual(new Set(seen).size, 409); assert.strictEqual(s.phase, "result");
  assert.strictEqual(s.score, 100); assert.strictEqual(s.correct, 409);
});
t("режимы 30/50/100 и темы", () => {
  [30, 50, 100].forEach(n => { const s = Engine.newSession(BANK, "q" + n); assert.strictEqual(s.queue.length, n); assert.strictEqual(new Set(s.queue).size, n); });
  const cnt = [0, 0, 0]; BANK.forEach(q => cnt[q.s]++);
  assert.deepStrictEqual(cnt, [183, 187, 39]);
  SECTIONS.forEach((_, i) => { const s = Engine.newSession(BANK, "sec" + i); assert.strictEqual(s.queue.length, cnt[i]); s.queue.forEach(id => assert.strictEqual(BY[id].s, i)); });
  ["q77", "sec9", "x", ""].forEach(m => assert.throws(() => Engine.newSession(BANK, m)));
});
t("перемешивание вариантов: правильный ответ отслеживается, небезопасные не трогаем", () => {
  const s = Engine.newSession(BANK, "full", { rng: lcg(7) }); let moved = 0;
  s.queue.forEach(id => {
    const q = BY[id], p = s.perms[id];
    assert.deepStrictEqual(p.slice().sort(), q.o.map((_, i) => i));
    if (!q.sh) assert.deepStrictEqual(p, q.o.map((_, i) => i)); else if (p.some((v, i) => v !== i)) moved++;
  });
  assert(moved > 100);
  const c = Engine.current(s, BY); assert.strictEqual(c.options[c.correctPos], c.q.o[c.q.c]);
});
t("двойной ответ игнорируется, неверный индекс отклоняется, next без ответа не двигает", () => {
  const s = Engine.newSession(BANK, "q30", { rng: lcg(3) });
  assert.strictEqual(Engine.next(s), "question"); assert.strictEqual(s.pos, 0);
  assert.strictEqual(Engine.answer(s, BY, 99).status, "invalid"); assert.strictEqual(Engine.answer(s, BY, -1).status, "invalid"); assert.strictEqual(Engine.answer(s, BY, 0.5).status, "invalid");
  const c = Engine.current(s, BY);
  assert.strictEqual(Engine.answer(s, BY, c.correctPos).status, "ok");
  assert.strictEqual(Engine.answer(s, BY, (c.correctPos + 1) % c.options.length).status, "ignored");
  assert.strictEqual(s.results[c.q.id], true);
  Engine.next(s); assert.strictEqual(s.pos, 1);
});
t("работа над ошибками: циклы до исправления всех, результат не меняется", () => {
  const rng = lcg(11);
  const s = Engine.newSession(BANK, "q50", { rng });
  const wrong = new Set(s.queue.slice(0, 12));
  runMain(s, wrong, rng);
  assert.strictEqual(s.phase, "result"); assert.strictEqual(s.correct, 38); assert.strictEqual(s.score, 76);
  assert.strictEqual(Engine.gradeFor(s.score), "Удовлетворительно");
  const mainScore = s.score, mainResults = JSON.stringify(s.results);
  assert.strictEqual(Engine.startReview(s, rng), true);
  assert.strictEqual(s.queue.length, 12); assert.deepStrictEqual(s.queue.slice().sort((a, b) => a - b), [...wrong].sort((a, b) => a - b));
  const roundsSeen = [];
  let stillWrong = new Set(wrong), guard = 0;
  while (s.phase !== "done" && guard++ < 20) {
    assert.strictEqual(s.phase, "question"); roundsSeen.push(s.queue.length);
    // в цикле 1 ошибаемся на 5 вопросах, в цикле 2 — на 2, в цикле 3 — все верно
    const nBad = s.round === 1 ? 5 : s.round === 2 ? 2 : 0;
    const badIds = new Set(s.queue.slice(0, nBad));
    runMain.call(null, Object.assign(s, {}), badIds, rng);
    if (s.phase === "cycle") { assert.strictEqual(s.roundWrong.length, nBad); Engine.nextCycle(s, rng, BY); }
  }
  assert.deepStrictEqual(roundsSeen, [12, 5, 2]); assert.strictEqual(s.phase, "done"); assert.strictEqual(s.cycles, 3);
  assert.strictEqual(s.score, mainScore); assert.strictEqual(JSON.stringify(s.results), mainResults);
  assert.strictEqual(s.correct, 38);
});
t("без ошибок: работа над ошибками недоступна", () => {
  const s = Engine.newSession(BANK, "q30", { rng: lcg(5) }); runMain(s, new Set(), lcg(5));
  assert.strictEqual(s.phase, "result"); assert.strictEqual(s.score, 100); assert.strictEqual(Engine.startReview(s), false);
});
t("статистика по темам", () => {
  const s = Engine.newSession(BANK, "full", { rng: lcg(9) }); const wrong = new Set(BANK.filter(q => q.s === 2).map(q => q.id));
  runMain(s, wrong, lcg(9));
  const st = Engine.statsBySection(s, BY, SECTIONS);
  const m = {}; st.forEach(e => m[e.section] = e);
  assert.strictEqual(m[SECTIONS[2]].correct, 0); assert.strictEqual(m[SECTIONS[2]].total, 39);
  assert.strictEqual(m[SECTIONS[0]].correct, 183); assert.strictEqual(st.reduce((a, e) => a + e.total, 0), 409);
  assert.strictEqual(s.correct, 370);
});
t("сессия сериализуется в JSON и восстанавливается; повреждённая отклоняется", () => {
  const s = Engine.newSession(BANK, "q50", { rng: lcg(4) }); const c = Engine.current(s, BY); Engine.answer(s, BY, c.correctPos);
  const s2 = JSON.parse(JSON.stringify(s));
  assert(Engine.validSession(s2, BY)); assert.strictEqual(Engine.current(s2, BY).q.id, c.q.id); assert.strictEqual(s2.picked, s.picked);
  assert(!Engine.validSession(null, BY)); assert(!Engine.validSession({}, BY));
  const bad = JSON.parse(JSON.stringify(s)); bad.queue[0] = 99999; assert(!Engine.validSession(bad, BY));
  const bad2 = JSON.parse(JSON.stringify(s)); bad2.perms[bad2.queue[0]] = [0, 0, 1, 2]; assert(!Engine.validSession(bad2, BY));
});
console.log("\nПройдено тестов:", n);
