// Запуск: node tests/e2e.js   (нужен playwright с Chromium; открывает сайт по file://)
const { chromium, devices } = require("playwright");
const path = require("path");
const assert = require("assert");
const URL = "file://" + path.resolve(__dirname, "../index.html");
const SHOTS = process.env.SHOTS || "";
let n = 0;
const ok = (m) => { n++; console.log("ok -", m); };

async function newPage(browser, opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  page.on("requestfailed", (r) => errors.push("requestfailed: " + r.url()));
  page.on("dialog", (d) => d.accept());
  await page.goto(URL);
  return { ctx, page, errors };
}
const sess = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__app.session)));
async function shot(page, name) { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: false }); }

async function checkQuestionView(page, mobile) {
  // формулы без ошибок, рисунки загружены, нет горизонтальной прокрутки страницы
  await page.waitForFunction(() => [...document.querySelectorAll(".figure img")].every(i => i.complete), null, { timeout: 5000 }).catch(() => {});
  const r = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll(".figure img")].map(i => ({ ok: i.complete && i.naturalWidth > 0, src: i.getAttribute("src") }));
    return {
      katexErr: document.querySelectorAll(".katex-error").length,
      imgs,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      rawDollar: /\$/.test(document.getElementById("qcard").innerText)
    };
  });
  assert.strictEqual(r.katexErr, 0, "katex error");
  r.imgs.forEach(i => assert(i.ok, "image not loaded " + i.src));
  assert(!r.rawDollar, "необработанный $ в тексте");
  if (mobile) assert(r.overflow <= 1, "горизонтальная прокрутка на мобильном: " + r.overflow);
  return r;
}

async function answerCurrent(page, wrong, mobile) {
  const info = await page.evaluate(() => {
    const s = window.__app.session, id = s.queue[s.pos], q = window.__app.bank.find(x => x.id === id);
    return { id, correctPos: s.perms[id].indexOf(q.c), n: q.o.length, theory: q.t, hasFig: q.f.length };
  });
  const v = await checkQuestionView(page, mobile);
  const k = wrong ? (info.correctPos + 1) % info.n : info.correctPos;
  await page.click(`.opt[data-i="${k}"]`);
  await page.waitForSelector("#feedback");
  const fb = await page.evaluate(() => ({
    verdict: document.querySelector(".verdict").innerText,
    correct: [...document.querySelectorAll(".opt.correct")].length,
    wrong: [...document.querySelectorAll(".opt.wrong")].length,
    disabled: [...document.querySelectorAll(".opt")].every(b => b.disabled),
    theoryText: document.querySelector(".theory").innerText,
    katexErr: document.querySelectorAll(".katex-error").length
  }));
  if (mobile) {
    const ov2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(ov2 <= 1, "горизонтальная прокрутка после ответа, вопрос " + info.id + ": " + ov2);
  }
  assert.strictEqual(fb.correct, 1); assert.strictEqual(fb.wrong, wrong ? 1 : 0); assert(fb.disabled);
  assert.strictEqual(fb.katexErr, 0);
  assert(wrong ? fb.verdict.startsWith("Неверно. Правильный ответ: ") : fb.verdict === "Верно!");
  assert(fb.theoryText.includes("Краткая теория"));
  // пояснение в окне содержит начало теории без формул
  const plain = info.theory.split("$")[0].trim().slice(0, 25);
  assert(fb.theoryText.replace(/\s+/g, " ").includes(plain.replace(/\s+/g, " ")), "пояснение не показано для " + info.id);
  return info;
}

(async () => {
  const browser = await chromium.launch();

  /* 1. Главная, мобильный экран */
  {
    const { ctx, page, errors } = await newPage(browser, { ...devices["iPhone 12"] });
    await page.waitForSelector("#mode-full");
    assert((await page.innerText("h1")).includes("Химия"));
    for (const id of ["mode-full", "mode-q30", "mode-q50", "mode-q100", "mode-sec0", "mode-sec1", "mode-sec2"]) assert(await page.$("#" + id), id);
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(ov <= 1);
    await shot(page, "home_mobile");
    assert.deepStrictEqual(errors, []); ok("главная на мобильном: все режимы, без ошибок консоли"); await ctx.close();
  }

  /* 2. Полный тест из 409 вопросов на мобильном экране: каждый вопрос, формулы, рисунки */
  {
    const { ctx, page, errors } = await newPage(browser, { ...devices["iPhone 12"] });
    await page.click("#mode-full");
    const seen = new Set(), figs = {};
    for (let i = 0; i < 409; i++) {
      const info = await answerCurrent(page, false, true);
      assert(!seen.has(info.id), "повтор " + info.id); seen.add(info.id);
      if (info.hasFig) figs[info.id] = await page.$$eval(".figure img", im => im.map(x => x.getAttribute("src") + ":" + x.naturalWidth));
      if (SHOTS && [0, 1].includes(i)) await shot(page, "q_mobile_" + i);
      if (SHOTS && info.id === 255) await shot(page, "q255_mobile");
      await page.click("#btn-next");
    }
    assert.strictEqual(seen.size, 409);
    await page.waitForSelector("#result");
    assert.strictEqual((await page.innerText("#score")).replace(/\s/g, ""), "100/100");
    assert.strictEqual(await page.innerText("#grade"), "Отлично");
    assert.deepStrictEqual(Object.keys(figs).map(Number).sort((a, b) => a - b), [179, 255, 256, 257, 258]);
    const want = { 179: "images/image190.png", 255: "images/image214.png", 256: "images/image215.png", 257: "images/image216.png", 258: "images/image217.png" };
    for (const id in want) { assert.strictEqual(figs[id].length, 1); assert(figs[id][0].startsWith(want[id] + ":")); assert(+figs[id][0].split(":")[1] > 50); }
    assert.strictEqual(await page.$("#btn-review"), null);
    await shot(page, "result_100");
    assert.deepStrictEqual(errors, []);
    ok("полный тест: 409 вопросов, нет повторов, нет ошибок формул, рисунки 179/255–258 загружены, нет горизонтальной прокрутки, 100/Отлично");
    await ctx.close();
  }

  /* 3. Тест на 30 вопросов с ошибками, сохранение/продолжение, работа над ошибками, история */
  {
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: 1280, height: 800 } });
    await page.click("#mode-q30");
    // 9 неверных из 30 -> 21 верно = 70 -> удовлетворительно
    const wrongIds = new Set();
    for (let i = 0; i < 30; i++) {
      const wrong = i % 10 < 3;
      const info = await answerCurrent(page, wrong, false);
      if (wrong) wrongIds.add(info.id);
      if (i === 12) {
        // перезагрузка посреди теста: состояние восстанавливается
        const before = await sess(page);
        await page.reload(); await page.waitForSelector("#btn-continue");
        await page.click("#btn-continue");
        await page.waitForSelector("#feedback");   // ответ на текущий вопрос уже принят и виден
        const after = await sess(page);
        assert.deepStrictEqual(after.queue, before.queue); assert.strictEqual(after.pos, before.pos); assert.strictEqual(after.picked, before.picked);
        assert.strictEqual(await page.$$eval(".opt.correct", e => e.length), 1);
      }
      await page.click("#btn-next");
    }
    await page.waitForSelector("#result");
    assert.strictEqual(wrongIds.size, 9);
    assert.strictEqual((await page.innerText("#score")).replace(/\s/g, ""), "70/100");
    assert.strictEqual(await page.innerText("#grade"), "Удовлетворительно");
    await shot(page, "result_70_desktop");
    ok("30 вопросов: продолжение после перезагрузки, оценка 70 → удовлетворительно");

    // история сохранена после завершения
    const hist = await page.evaluate(() => JSON.parse(localStorage.getItem("chemtest.v1.history")));
    assert.strictEqual(hist.length, 1); assert.strictEqual(hist[0].score, 70); assert.strictEqual(hist[0].total, 30);

    // работа над ошибками: цикл 1 — 9 вопросов, ошибаемся в 4; цикл 2 — 4, ошибаемся в 1; цикл 3 — 1 верно
    await page.click("#btn-review");
    let q1 = await sess(page); assert.strictEqual(q1.queue.length, 9); assert.deepStrictEqual([...q1.queue].sort((a, b) => a - b), [...wrongIds].sort((a, b) => a - b));
    assert(/Работа над ошибками · цикл 1/.test(await page.innerText(".badge")));
    for (let i = 0; i < 9; i++) { await answerCurrent(page, i < 4, false); await page.click("#btn-next"); }
    await page.waitForSelector("#cycle");
    assert((await page.innerText("#cycle")).includes("исправлено"));
    await shot(page, "cycle");
    await page.click("#btn-cycle");
    let q2 = await sess(page); assert.strictEqual(q2.queue.length, 4); assert.strictEqual(q2.round, 2);
    for (let i = 0; i < 4; i++) { await answerCurrent(page, i < 1, false); await page.click("#btn-next"); }
    await page.waitForSelector("#cycle"); await page.click("#btn-cycle");
    let q3 = await sess(page); assert.strictEqual(q3.queue.length, 1);
    await answerCurrent(page, false, false); await page.click("#btn-next");
    await page.waitForSelector("#done");
    const done = await page.innerText("#done");
    assert(done.includes("3 цикла") && done.includes("70"), done);
    assert.strictEqual((await sess(page)).score, 70);
    assert.strictEqual((await page.evaluate(() => JSON.parse(localStorage.getItem("chemtest.v1.history")))).length, 1);
    await shot(page, "done");
    ok("работа над ошибками: циклы 9 → 4 → 1, результат 70 не меняется, история не дублируется");

    // главная: история + запуск нового теста стирает старое только после подтверждения
    await page.click("#btn-home2");
    await page.waitForSelector("#history");
    assert((await page.innerText("#history")).includes("70 / 100"));
    assert.deepStrictEqual(errors, []); ok("история на главной");
    await ctx.close();
  }

  /* 4. Темы, клавиатура, двойной клик, повреждённое хранилище */
  {
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: 1000, height: 800 } });
    await page.click("#mode-sec2");
    let s = await sess(page); assert.strictEqual(s.queue.length, 39);
    assert((await page.innerText(".badge")).includes("Повышение отдачи"));
    // двойной быстрый клик по варианту засчитывает только один ответ
    await page.dblclick('.opt[data-i="0"]');
    s = await sess(page); assert.strictEqual(Object.keys(s.results).length, 1);
    await page.click("#btn-next");
    // клавиши: 2 — выбор, Enter — далее
    await page.keyboard.press("2"); await page.waitForSelector("#feedback");
    s = await sess(page); assert.strictEqual(s.picked, 1);
    await page.keyboard.press("Enter"); await page.waitForFunction(() => window.__app.session.pos === 2);
    ok("темы (39 вопросов), двойной клик, клавиатура");
    // повреждённое хранилище не ломает сайт
    await page.evaluate(() => localStorage.setItem("chemtest.v1.session", "{не json"));
    await page.reload(); await page.waitForSelector("#mode-full");
    assert.strictEqual(await page.$("#btn-continue"), null);
    await page.evaluate(() => localStorage.setItem("chemtest.v1.session", JSON.stringify({ v: 1, phase: "question", queue: [99999], perms: {}, pos: 0, picked: null })));
    await page.reload(); await page.waitForSelector("#mode-full");
    assert.strictEqual(await page.$("#btn-continue"), null);
    assert.deepStrictEqual(errors, []); ok("повреждённые данные LocalStorage игнорируются"); await ctx.close();
  }

  /* 5. Тёмная тема и планшет */
  {
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: 820, height: 1180 }, colorScheme: "dark" });
    await page.click("#mode-sec0"); await shot(page, "tablet_dark");
    await answerCurrent(page, true, false); await shot(page, "tablet_dark_answered");
    assert.deepStrictEqual(errors, []); ok("планшет, тёмная тема"); await ctx.close();
  }
  await browser.close();
  console.log("\nПройдено e2e-проверок:", n);
})().catch((e) => { console.error("FAIL:", e); process.exit(1); });
