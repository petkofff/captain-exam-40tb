/* Exam simulator – Водач на кораб до 40 БТ.
 * Plain JavaScript, no dependencies. Data comes from data/questions.js (window.QUESTIONS).
 * Everything the user does is kept in localStorage, so a refresh never loses an exam. */
(() => {
  "use strict";

  const EXAM_SIZE = 60;
  const EXAM_MINUTES = 60;
  const MAX_MISTAKES = 9;
  const LETTERS = ["А", "Б", "В", "Г"];
  const KEY_TO_INDEX = { "1": 0, "2": 1, "3": 2, "4": 3, "а": 0, "б": 1, "в": 2, "г": 3, "a": 0, "b": 1, "v": 2, "g": 3 };

  const QUESTIONS = window.QUESTIONS || [];
  const BY_NUM = new Map(QUESTIONS.map((q) => [q.n, q]));

  /* ---------- storage ---------- */
  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem("ce." + key);
        return v === null ? fallback : JSON.parse(v);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem("ce." + key, JSON.stringify(value));
      } catch { /* storage full or disabled – the app still works for this session */ }
    },
    del(key) {
      try { localStorage.removeItem("ce." + key); } catch { /* ignore */ }
    },
  };

  const settings = Object.assign({ shuffle: true }, store.get("settings", {}));
  // stats[n] = [timesRight, timesWrong, lastWasRight(1|0)]
  const stats = store.get("stats", {});

  function record(n, right) {
    const s = stats[n] || [0, 0, 0];
    s[right ? 0 : 1]++;
    s[2] = right ? 1 : 0;
    stats[n] = s;
    store.set("stats", stats);
  }
  const mistakeNums = () => QUESTIONS.filter((q) => stats[q.n] && stats[q.n][2] === 0).map((q) => q.n);
  const seenCount = () => QUESTIONS.filter((q) => stats[q.n]).length;

  /* ---------- helpers ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  let app = $("#app");
  const slot = $("#topbar-slot");

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const answerOrder = () => (settings.shuffle ? shuffled([0, 1, 2, 3]) : [0, 1, 2, 3]);

  function fmtTime(ms) {
    const t = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(t / 60), s = t % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  function fmtDate(ts) {
    const d = new Date(ts);
    return d.toLocaleDateString("bg-BG", { day: "numeric", month: "short", year: "numeric" }) +
      " " + d.toLocaleTimeString("bg-BG", { hour: "2-digit", minute: "2-digit" });
  }

  function confirmDialog(title, text, okLabel = "Да") {
    return new Promise((resolve) => {
      const m = $("#modal");
      $("#modal-title").textContent = title;
      $("#modal-text").textContent = text;
      $("#modal-ok").textContent = okLabel;
      m.hidden = false;
      $("#modal-ok").focus();
      const done = (v) => {
        m.hidden = true;
        $("#modal-ok").onclick = $("#modal-cancel").onclick = m.onclick = null;
        document.removeEventListener("keydown", onKey, true);
        resolve(v);
      };
      const onKey = (e) => {
        if (e.key === "Escape") { e.stopPropagation(); done(false); }
      };
      document.addEventListener("keydown", onKey, true);
      $("#modal-ok").onclick = () => done(true);
      $("#modal-cancel").onclick = () => done(false);
      m.onclick = (e) => { if (e.target === m) done(false); };
    });
  }
  const modalOpen = () => !$("#modal").hidden;

  /* lightbox: click any question picture to enlarge it */
  const lightbox = $("#lightbox");
  document.addEventListener("click", (e) => {
    const img = e.target.closest("img.zoomable");
    if (img && !img.closest("button[data-answer]")) {
      e.preventDefault();
      e.stopPropagation();
      $("img", lightbox).src = img.src;
      lightbox.hidden = false;
    }
  }, true);
  lightbox.addEventListener("click", () => { lightbox.hidden = true; });

  /* ---------- question rendering ---------- */
  function pictureHTML(name, cls = "q-img", lazy = false) {
    return name ? `<img class="${cls} zoomable" src="img/${esc(name)}" alt="Картинка към въпроса"${lazy ? ' loading="lazy"' : ""} title="Натиснете за увеличение">` : "";
  }

  /**
   * @param q       question
   * @param order   display order: order[displayPos] = original answer index
   * @param chosen  original index chosen by the user, or null
   * @param reveal  show correct / wrong colouring
   */
  function answersHTML(q, order, chosen, reveal, interactive, lazy) {
    return order.map((orig, pos) => {
      const cls = ["answer"];
      if (chosen === orig) cls.push("chosen");
      if (reveal) {
        if (orig === q.c) cls.push("correct");
        else if (chosen === orig) cls.push("wrong");
      }
      const img = q.aimg && q.aimg[orig] ? pictureHTML(q.aimg[orig], "a-img", lazy) : "";
      const tag = interactive ? "button" : "div";
      const attrs = interactive ? `type="button" data-answer="${orig}"` : "";
      const mark = reveal && orig === q.c ? `<span class="answer-mark" aria-label="верен отговор">✓</span>`
        : reveal && chosen === orig ? `<span class="answer-mark" aria-label="грешен отговор">✗</span>` : "";
      return `<${tag} class="${cls.join(" ")}" ${attrs}>
          <span class="answer-letter">${LETTERS[pos]}</span>
          <span class="answer-body">${q.a[orig] ? `<span>${esc(q.a[orig])}</span>` : ""}${img}</span>
          ${mark}
        </${tag}>`;
    }).join("");
  }

  function questionCardHTML(q, { order, chosen = null, reveal = false, interactive = true, label = "", lazy = false }) {
    return `<article class="q-card">
        <div class="q-meta">${label}<span class="q-num">№ ${q.n}</span></div>
        <h2 class="q-text">${esc(q.q)}</h2>
        ${q.img ? `<div class="q-figure">${pictureHTML(q.img, "q-img", lazy)}</div>` : ""}
        <div class="answers">${answersHTML(q, order, chosen, reveal, interactive, lazy)}</div>
      </article>`;
  }

  /* ---------- exam state ---------- */
  function newExam() {
    const picked = shuffled(QUESTIONS).slice(0, EXAM_SIZE);
    const now = Date.now();
    return {
      qs: picked.map((q) => ({ n: q.n, o: answerOrder() })),
      ans: Array(picked.length).fill(null),
      flag: Array(picked.length).fill(false),
      cur: 0,
      start: now,
      end: now + EXAM_MINUTES * 60 * 1000,
      done: false,
    };
  }
  let exam = store.get("exam", null);
  if (exam && !exam.qs?.every((x) => BY_NUM.has(x.n))) exam = null; // question data changed

  const saveExam = () => store.set("exam", exam);
  const examActive = () => exam && !exam.done;

  function scoreOf(e) {
    let correct = 0, unanswered = 0;
    e.qs.forEach((x, i) => {
      if (e.ans[i] === null) unanswered++;
      else if (e.ans[i] === BY_NUM.get(x.n).c) correct++;
    });
    const mistakes = e.qs.length - correct;
    return { correct, unanswered, mistakes, wrong: mistakes - unanswered, passed: mistakes <= MAX_MISTAKES };
  }

  function finishExam(timedOut) {
    if (!examActive()) return;
    exam.done = true;
    exam.finished = Math.min(Date.now(), exam.end);
    exam.timedOut = !!timedOut;
    exam.qs.forEach((x, i) => {
      if (exam.ans[i] !== null) record(x.n, exam.ans[i] === BY_NUM.get(x.n).c);
    });
    const s = scoreOf(exam);
    const history = store.get("history", []);
    history.unshift({ date: exam.finished, correct: s.correct, total: exam.qs.length, mistakes: s.mistakes, passed: s.passed, ms: exam.finished - exam.start });
    store.set("history", history.slice(0, 50));
    saveExam();
  }

  // An exam whose time ran out while the page was closed is submitted on load.
  if (examActive() && Date.now() >= exam.end) finishExam(true);

  /* ---------- views ---------- */
  let timer = null;
  let keyHandler = null;
  function resetView() {
    clearInterval(timer);
    timer = null;
    keyHandler = null;
    slot.innerHTML = "";
    document.body.className = "";
    window.scrollTo(0, 0);
  }

  document.addEventListener("keydown", (e) => {
    if (!keyHandler || modalOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!lightbox.hidden) { if (e.key === "Escape") lightbox.hidden = true; return; }
    if (e.target.matches("input, textarea")) return;
    keyHandler(e);
  });

  /* Decorative depth contours and soundings for the home "chart" header. */
  function chartArtSVG() {
    const soundings = [[612, 46, "7"], [700, 118, "12"], [540, 150, "5₄"], [820, 60, "18"], [905, 160, "23"], [760, 200, "15"]];
    return `<svg class="chart-art" viewBox="0 0 1000 260" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
      <path d="M470 260 C520 190 560 150 640 140 S780 90 1000 70" />
      <path d="M560 260 C610 210 660 190 730 180 S860 140 1000 130" />
      <path d="M660 260 C700 235 760 225 830 220 S930 200 1000 195" />
      <path class="deep" d="M380 0 C430 40 520 60 600 30 S760 -10 820 0" />
      ${soundings.map(([x, y, t]) => `<text x="${x}" y="${y}">${t}</text>`).join("")}
    </svg>`;
  }

  /* ----- home ----- */
  function viewHome() {
    const history = store.get("history", []);
    const passedCount = history.filter((h) => h.passed).length;
    const mistakes = mistakeNums().length;
    const seen = seenCount();
    const pct = Math.round((seen / QUESTIONS.length) * 100);
    const remaining = examActive() ? fmtTime(exam.end - Date.now()) : "";

    const answeredNow = examActive() ? exam.ans.filter((a) => a !== null).length : 0;
    const quarter = Math.round(QUESTIONS.length / 4);
    app.innerHTML = `
      <section class="chart">
        ${chartArtSVG()}
        <div class="chart-body">
          <h1>Изпит за водач на кораб до&nbsp;40&nbsp;БТ</h1>
          <p class="chart-rules">${EXAM_SIZE} случайни въпроса от ${QUESTIONS.length}, ${EXAM_MINUTES} минути, до ${MAX_MISTAKES} грешки за успех.</p>
          ${examActive()
            ? `<p class="chart-status">Имате започнат изпит: отговорени ${answeredNow} от ${exam.qs.length}, остават <b>${remaining}</b>.</p>`
            : ""}
          <div class="chart-actions">
            ${examActive()
              ? `<a class="btn btn-primary" href="#exam">Продължи изпита</a>
                 <button class="btn btn-ghost" id="restart-exam">Започни нов</button>`
              : `<button class="btn btn-primary" id="start-exam">Започни изпит</button>
                 ${exam && exam.done ? `<a class="btn btn-ghost" href="#results">Последен резултат</a>` : ""}`}
          </div>
        </div>
        <div class="course" role="progressbar" aria-valuenow="${seen}" aria-valuemin="0" aria-valuemax="${QUESTIONS.length}"
             aria-label="Видени въпроси: ${seen} от ${QUESTIONS.length}">
          <div class="course-track">
            <span class="course-made" style="width:${pct}%"></span>
            ${[1, 2, 3, 4].map((k) => `<i class="wp ${seen >= quarter * k ? "wp-done" : ""}" style="left:${k * 25}%"></i>`).join("")}
            <span class="vessel" style="left:${pct}%" aria-hidden="true"></span>
          </div>
          <p class="course-label">Видени ${seen} от ${QUESTIONS.length} въпроса</p>
        </div>
      </section>

      <nav class="routes" aria-label="Режими">
        <a class="route" href="#practice">
          <h2>Упражнение</h2>
          <p>Без таймер. Веднага виждате дали отговорът е верен. Първо идват въпросите, които още не сте виждали.</p>
          <span class="route-meta">${seen} от ${QUESTIONS.length} видени</span>
        </a>
        <a class="route ${mistakes ? "" : "route-quiet"}" href="#mistakes">
          <h2>Моите грешки</h2>
          <p>Въпросите, на които последният ви отговор е грешен. Верен отговор ги маха от списъка.</p>
          <span class="route-meta">${mistakes ? `<b class="badge badge-red">${mistakes}</b> за преговор` : "Няма грешки"}</span>
        </a>
        <a class="route" href="#browse">
          <h2>Всички въпроси</h2>
          <p>Разгледайте и търсете във всички ${QUESTIONS.length} въпроса с верните отговори.</p>
          <span class="route-meta">${QUESTIONS.filter((q) => q.img).length} с картинка</span>
        </a>
      </nav>

      <section class="panel">
        <h2>Изпити</h2>
        ${history.length ? `
          <p class="panel-sub">${history.length} ${history.length === 1 ? "изпит" : "изпита"}, ${passedCount} ${passedCount === 1 ? "успешен" : "успешни"}.</p>
          <table class="history">
            <thead><tr><th>Дата</th><th>Верни</th><th>Грешки</th><th>Време</th><th></th></tr></thead>
            <tbody>${history.slice(0, 10).map((h) => `
              <tr>
                <td>${fmtDate(h.date)}</td>
                <td>${h.correct}/${h.total}</td>
                <td>${h.mistakes}</td>
                <td>${fmtTime(h.ms)}</td>
                <td><span class="badge ${h.passed ? "badge-green" : "badge-red"}">${h.passed ? "Издържан" : "Неиздържан"}</span></td>
              </tr>`).join("")}
            </tbody>
          </table>` : `<p class="panel-sub">Още нямате направени изпити. Резултатите ще се записват тук.</p>`}
      </section>

      <section class="panel settings">
        <h2>Настройки</h2>
        <label class="switch">
          <input type="checkbox" id="opt-shuffle" ${settings.shuffle ? "checked" : ""}>
          <span>Разбъркване на отговорите <small>В оригинала верният отговор е най-често „А“.</small></span>
        </label>
        <button class="btn btn-ghost btn-small" id="reset-progress">Изчисти напредъка</button>
      </section>`;

    $("#start-exam")?.addEventListener("click", startExam);
    $("#restart-exam")?.addEventListener("click", async () => {
      if (await confirmDialog("Нов изпит?", "Текущият изпит ще бъде прекратен без резултат.", "Започни нов")) startExam();
    });
    $("#opt-shuffle").addEventListener("change", (e) => {
      settings.shuffle = e.target.checked;
      store.set("settings", settings);
    });
    $("#reset-progress").addEventListener("click", async () => {
      if (!(await confirmDialog("Изчисти напредъка?", "Ще бъдат изтрити статистиката, грешките и историята на изпитите.", "Изчисти"))) return;
      Object.keys(stats).forEach((k) => delete stats[k]);
      ["stats", "history", "exam"].forEach(store.del);
      exam = null;
      viewHome();
    });
  }

  function startExam() {
    exam = newExam();
    saveExam();
    if (location.hash === "#exam") route(); else location.hash = "#exam";
  }

  /* ----- exam ----- */
  function viewExam() {
    if (!examActive()) { location.replace(exam?.done ? "#results" : "#home"); return; }
    document.body.className = "in-exam";

    slot.innerHTML = `
      <div class="exam-status">
        <span class="timer" id="timer" title="Оставащо време">${fmtTime(exam.end - Date.now())}</span>
        <button class="btn btn-ghost btn-small grid-toggle" id="grid-toggle" aria-expanded="false">
          <span id="answered-count"></span>
        </button>
        <button class="btn btn-primary btn-small" id="submit">Предай</button>
      </div>`;

    app.innerHTML = `
      <div class="exam-layout">
        <div class="exam-main">
          <div id="exam-question"></div>
          <nav class="exam-nav">
            <button class="btn btn-ghost" id="prev">‹ Назад</button>
            <button class="btn btn-ghost flag-btn" id="flag" title="Маркирай за преглед (F)">⚑ <span>Маркирай</span></button>
            <button class="btn btn-primary" id="next">Напред ›</button>
          </nav>
          <p class="hint">Клавиши: 1–4 или А–Г за отговор, ← → за навигация, F за маркиране.</p>
        </div>
        <aside class="exam-grid" id="exam-grid">
          <div class="grid-head">
            <h3>Въпроси</h3>
            <div class="legend">
              <span><i class="lg lg-answered"></i>отговорен</span>
              <span><i class="lg lg-flag"></i>маркиран</span>
              <span><i class="lg"></i>без отговор</span>
            </div>
          </div>
          <div class="grid" id="grid"></div>
        </aside>
      </div>`;

    const gridEl = $("#exam-grid");
    const setGrid = (open) => {
      gridEl.classList.toggle("open", open);
      $("#grid-toggle").setAttribute("aria-expanded", String(open));
    };

    function go(i) {
      exam.cur = Math.max(0, Math.min(exam.qs.length - 1, i));
      saveExam();
      draw();
      setGrid(false);
      window.scrollTo({ top: 0 });
    }

    function choose(orig) {
      exam.ans[exam.cur] = orig;
      saveExam();
      draw();
    }

    function draw() {
      const i = exam.cur, x = exam.qs[i], q = BY_NUM.get(x.n);
      $("#exam-question").innerHTML = questionCardHTML(q, {
        order: x.o, chosen: exam.ans[i],
        label: `<span class="q-pos">Въпрос ${i + 1} <small>от ${exam.qs.length}</small></span>`,
      });
      $("#prev").disabled = i === 0;
      const last = i === exam.qs.length - 1;
      $("#next").textContent = last ? "Към първия неотговорен" : "Напред ›";
      $("#next").disabled = last && exam.ans.every((a) => a !== null);
      $("#flag").classList.toggle("active", exam.flag[i]);
      $("#flag span").textContent = exam.flag[i] ? "Маркиран" : "Маркирай";

      const answered = exam.ans.filter((a) => a !== null).length;
      $("#answered-count").innerHTML = `<b>${answered}</b>/${exam.qs.length}<span class="hide-sm"> отговорени</span>`;
      $("#grid").innerHTML = exam.qs.map((_, k) => {
        const cls = ["cell"];
        if (exam.ans[k] !== null) cls.push("answered");
        if (exam.flag[k]) cls.push("flagged");
        if (k === i) cls.push("current");
        return `<button class="${cls.join(" ")}" data-go="${k}" aria-label="Въпрос ${k + 1}">${k + 1}</button>`;
      }).join("");
    }

    function nextUnanswered() {
      const n = exam.qs.length;
      for (let s = 1; s <= n; s++) {
        const k = (exam.cur + s) % n;
        if (exam.ans[k] === null) return k;
      }
      return -1;
    }

    app.addEventListener("click", (e) => {
      const a = e.target.closest("[data-answer]");
      if (a) return choose(Number(a.dataset.answer));
      const g = e.target.closest("[data-go]");
      if (g) return go(Number(g.dataset.go));
    });
    $("#prev").onclick = () => go(exam.cur - 1);
    $("#next").onclick = () => {
      if (exam.cur < exam.qs.length - 1) go(exam.cur + 1);
      else { const k = nextUnanswered(); if (k >= 0) go(k); }
    };
    $("#flag").onclick = () => { exam.flag[exam.cur] = !exam.flag[exam.cur]; saveExam(); draw(); };
    $("#grid-toggle").onclick = () => setGrid(!gridEl.classList.contains("open"));
    $("#submit").onclick = async () => {
      const left = exam.ans.filter((a) => a === null).length;
      const flagged = exam.flag.filter(Boolean).length;
      let text = "След предаване отговорите не могат да се променят.";
      if (left) text = `Имате ${left} ${left === 1 ? "въпрос" : "въпроса"} без отговор – те се броят за грешки. ` + text;
      if (flagged) text += ` Маркирани за преглед: ${flagged}.`;
      if (await confirmDialog("Предаване на изпита", text, "Предай")) {
        finishExam(false);
        location.hash = "#results";
      }
    };

    keyHandler = (e) => {
      const k = e.key.toLowerCase();
      if (k in KEY_TO_INDEX) { e.preventDefault(); choose(exam.qs[exam.cur].o[KEY_TO_INDEX[k]]); }
      else if (e.key === "ArrowRight") { e.preventDefault(); $("#next").click(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(exam.cur - 1); }
      else if (k === "f" || k === "ф") { e.preventDefault(); $("#flag").click(); }
    };

    const tick = () => {
      const left = exam.end - Date.now();
      const t = $("#timer");
      if (!t) return;
      t.textContent = fmtTime(left);
      t.classList.toggle("warn", left <= 5 * 60 * 1000);
      t.classList.toggle("danger", left <= 60 * 1000);
      if (left <= 0) {
        finishExam(true);
        location.hash = "#results";
      }
    };
    timer = setInterval(tick, 250);
    tick();
    draw();
  }

  /* ----- results ----- */
  function viewResults() {
    if (!exam || !exam.done) { location.replace(examActive() ? "#exam" : "#home"); return; }
    const s = scoreOf(exam);
    let filter = s.mistakes ? "wrong" : "all";

    app.innerHTML = `
      <section class="result-banner ${s.passed ? "pass" : "fail"}">
        <div class="result-verdict">
          <span class="result-icon" aria-hidden="true">${s.passed ? "✓" : "✗"}</span>
          <div>
            <h1>${s.passed ? "Изпитът е издържан" : "Изпитът не е издържан"}</h1>
            <p>${exam.timedOut ? "Времето изтече – изпитът беше предаден автоматично. " : ""}${fmtDate(exam.finished)}</p>
          </div>
        </div>
        <div class="stat-row">
          <div class="stat"><b>${s.correct}<small>/${exam.qs.length}</small></b><span>верни</span></div>
          <div class="stat"><b>${s.mistakes}</b><span>грешки (допустими ${MAX_MISTAKES})</span></div>
          <div class="stat"><b>${s.unanswered}</b><span>без отговор</span></div>
          <div class="stat"><b>${fmtTime(exam.finished - exam.start)}</b><span>време</span></div>
        </div>
        <div class="result-actions">
          <button class="btn btn-primary" id="again">Нов изпит</button>
          <a class="btn btn-ghost" href="#home">Начало</a>
        </div>
      </section>

      <section class="review">
        <div class="review-head">
          <h2>Преглед на отговорите</h2>
          <div class="segmented" role="tablist">
            <button data-filter="wrong" role="tab">Само грешки (${s.mistakes})</button>
            <button data-filter="all" role="tab">Всички (${exam.qs.length})</button>
          </div>
        </div>
        <div id="review-list"></div>
      </section>`;

    function drawList() {
      app.querySelectorAll("[data-filter]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.filter === filter)));
      const items = exam.qs.map((x, i) => ({ x, i, q: BY_NUM.get(x.n) }))
        .filter(({ x, i, q }) => filter === "all" || exam.ans[i] !== q.c);
      $("#review-list").innerHTML = items.length ? items.map(({ x, i, q }) => {
        const ok = exam.ans[i] === q.c;
        const status = exam.ans[i] === null ? `<span class="badge badge-amber">Без отговор</span>`
          : ok ? `<span class="badge badge-green">Верен</span>` : `<span class="badge badge-red">Грешен</span>`;
        return questionCardHTML(q, {
          order: x.o, chosen: exam.ans[i], reveal: true, interactive: false, lazy: true,
          label: `<span class="q-pos">Въпрос ${i + 1}</span>${status}`,
        });
      }).join("") : `<p class="empty">Нямате грешки. Браво!</p>`;
    }
    app.querySelectorAll("[data-filter]").forEach((b) => b.addEventListener("click", () => { filter = b.dataset.filter; drawList(); }));
    $("#again").onclick = startExam;
    drawList();
  }

  /* ----- practice & mistakes ----- */
  function viewPractice(mode) {
    const isMistakes = mode === "mistakes";
    let queue = isMistakes ? shuffled(mistakeNums()) : [];
    const recent = [];
    let current = null, order = null, chosen = null;
    let sessionRight = 0, sessionTotal = 0;

    function pickPractice() {
      const unseen = QUESTIONS.filter((q) => !stats[q.n]);
      const pool = unseen.length ? unseen : QUESTIONS.filter((q) => !recent.includes(q.n));
      // once everything has been seen, questions answered wrong last time come up twice as often
      const weighted = unseen.length ? pool : pool.flatMap((q) => (stats[q.n][2] === 0 ? [q, q] : [q]));
      return weighted[Math.floor(Math.random() * weighted.length)];
    }

    function next() {
      if (isMistakes) {
        queue = queue.filter((n) => stats[n] && stats[n][2] === 0);
        if (current) {
          // a question answered wrong again goes to the back of the queue
          queue = queue.filter((n) => n !== current.n);
          if (stats[current.n][2] === 0) queue.push(current.n);
        }
        current = queue.length ? BY_NUM.get(queue[0]) : null;
        if (current && queue.length > 1 && recent[recent.length - 1] === current.n) current = BY_NUM.get(queue[1]);
      } else {
        current = pickPractice();
      }
      if (current) {
        recent.push(current.n);
        if (recent.length > 30) recent.shift();
      }
      order = answerOrder();
      chosen = null;
      draw();
      window.scrollTo({ top: 0 });
    }

    function choose(orig) {
      if (chosen !== null || !current) return;
      chosen = orig;
      const right = orig === current.c;
      record(current.n, right);
      sessionTotal++;
      if (right) sessionRight++;
      draw();
      $("#practice-next")?.focus({ preventScroll: true });
    }

    function draw() {
      const info = isMistakes
        ? `Остават: <b>${mistakeNums().length}</b>`
        : `Видени: <b>${seenCount()}</b>/${QUESTIONS.length}`;
      slot.innerHTML = `<div class="exam-status"><span class="session-score">${sessionTotal ? `Верни: <b>${sessionRight}</b>/${sessionTotal}` : ""}</span><span class="session-info">${info}</span></div>`;

      if (!current) {
        app.innerHTML = `<section class="panel empty-state">
            <h2>${isMistakes ? "Няма грешки за преговор" : "Няма въпроси"}</h2>
            <p>${isMistakes ? (sessionTotal ? "Поправихте всички грешки. Чудесно!" : "Когато сгрешите въпрос на изпит или в упражнение, той ще се появи тук.") : ""}</p>
            <a class="btn btn-primary" href="#home">Към началото</a>
          </section>`;
        return;
      }
      const answered = chosen !== null;
      const right = answered && chosen === current.c;
      app.innerHTML = `
        <div class="practice">
          <h1 class="mode-title">${isMistakes ? "Моите грешки" : "Упражнение"}</h1>
          ${questionCardHTML(current, { order, chosen, reveal: answered, interactive: !answered })}
          <div class="practice-foot">
            ${answered
              ? `<div class="feedback ${right ? "ok" : "bad"}">${right ? "Вярно!" : `Грешно. Верният отговор е <b>${LETTERS[order.indexOf(current.c)]}</b>.`}</div>
                 <button class="btn btn-primary" id="practice-next">Следващ ›</button>`
              : `<button class="btn btn-ghost" id="practice-skip">Пропусни</button>`}
          </div>
          <p class="hint">Клавиши: 1–4 или А–Г за отговор, Enter или → за следващ.</p>
        </div>`;
      $("#practice-next")?.addEventListener("click", next);
      $("#practice-skip")?.addEventListener("click", next);
    }

    app.addEventListener("click", (e) => {
      const a = e.target.closest("[data-answer]");
      if (a) choose(Number(a.dataset.answer));
    });
    keyHandler = (e) => {
      const k = e.key.toLowerCase();
      if (k in KEY_TO_INDEX && chosen === null && current) { e.preventDefault(); choose(order[KEY_TO_INDEX[k]]); }
      else if ((e.key === "Enter" || e.key === "ArrowRight") && (chosen !== null || e.key === "ArrowRight")) {
        e.preventDefault();
        next();
      }
    };
    next();
  }

  /* ----- browse ----- */
  function viewBrowse() {
    const PAGE = 40;
    let shown = PAGE;
    let filter = "all";
    let term = "";

    app.innerHTML = `
      <section class="browse-head">
        <h1>Всички въпроси</h1>
        <div class="browse-tools">
          <input type="search" id="search" placeholder="Търсене по текст или №…" autocomplete="off">
          <div class="segmented">
            <button data-filter="all">Всички</button>
            <button data-filter="img">С картинка</button>
            <button data-filter="mistakes">Моите грешки</button>
          </div>
        </div>
        <p class="browse-count" id="browse-count"></p>
      </section>
      <div id="browse-list"></div>
      <div class="browse-more"><button class="btn btn-ghost" id="more">Покажи още</button></div>`;

    const norm = (s) => s.toLowerCase().replace(/ё/g, "е");
    function matches() {
      const t = norm(term.trim());
      const mist = new Set(mistakeNums());
      return QUESTIONS.filter((q) => {
        if (filter === "img" && !(q.img || q.aimg)) return false;
        if (filter === "mistakes" && !mist.has(q.n)) return false;
        if (!t) return true;
        if (/^\d+$/.test(t)) return String(q.n) === t;
        return norm(q.q).includes(t) || q.a.some((a) => norm(a).includes(t));
      });
    }

    function draw() {
      app.querySelectorAll("[data-filter]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.filter === filter)));
      const list = matches();
      $("#browse-count").textContent = `${list.length} ${list.length === 1 ? "въпрос" : "въпроса"}`;
      $("#browse-list").innerHTML = list.slice(0, shown).map((q) =>
        questionCardHTML(q, { order: [0, 1, 2, 3], chosen: null, reveal: true, interactive: false, lazy: true })).join("") ||
        `<p class="empty">Няма намерени въпроси.</p>`;
      $("#more").parentElement.hidden = list.length <= shown;
    }

    let debounce;
    $("#search").addEventListener("input", (e) => {
      clearTimeout(debounce);
      debounce = setTimeout(() => { term = e.target.value; shown = PAGE; draw(); }, 150);
    });
    app.querySelectorAll("[data-filter]").forEach((b) => b.addEventListener("click", () => { filter = b.dataset.filter; shown = PAGE; draw(); }));
    $("#more").addEventListener("click", () => { shown += PAGE; draw(); });
    draw();
  }

  /* ---------- router ---------- */
  function route() {
    resetView();
    // a fresh <main> drops the event listeners of the previous view
    const fresh = app.cloneNode(false);
    app.replaceWith(fresh);
    app = fresh;
    const h = location.hash.replace("#", "") || "home";
    ({ exam: viewExam, results: viewResults, practice: () => viewPractice("practice"),
       mistakes: () => viewPractice("mistakes"), browse: viewBrowse }[h] || viewHome)();
  }

  if (!QUESTIONS.length) {
    app.innerHTML = `<p class="empty">Липсват данните с въпросите (data/questions.js).</p>`;
    return;
  }
  window.addEventListener("hashchange", route);
  route();
})();
