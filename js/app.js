// Sinapse v1.0 — Lógica principal (Orçamento Semanal Elástico + Caderno S Pen + Revisões Espaçadas)

(function () {
  const COURSE = window.SINAPSE_COURSE;
  const Storage = window.SinapseStorage;

  const DEFAULT_STATE = {
    energyMode: "normal", // flying | normal | minimal
    activeModuleId: "m02",
    activeLessonId: "a1",
    activeStage: "durante", // antes | durante | depois
    activePageIndex: 0,
    weeklyTarget: COURSE.weeklyTargetBlocks || 6,
    bufferBlocks: 0,
    lastWeekKey: null,
    weeklyLogs: {}, // { "2026-W51": [ { date, blocks, mode, note } ] }
    completedParts: {}, // { "m02:a1:p1": true }
    completedLessons: {}, // { "m02:a1": "2026-12-17" }
    examGrades: {}, // { "m02": 9.0 }
    reviews: [], // [ { id, moduleId, lessonId, label, dueDate, stage: "D+3"|"D+14"|"D+30", done: false } ]
    pretestingNotes: {}, // { "m02:a1": "perguntas..." }
    pageCounts: {} // { "m02:a1:durante": 1 }
  };

  let state = JSON.parse(JSON.stringify(DEFAULT_STATE));
  let mainInk = null;
  let reviewInk = null;
  let activeReviewId = null;
  let saveTimer = null;

  // ---------- Helpers de Data ----------
  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function addDaysISO(iso, days) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + days);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }

  function diffDays(fromISO, toISO) {
    if (!fromISO || !toISO) return null;
    const [y1, m1, d1] = fromISO.split("-").map(Number);
    const [y2, m2, d2] = toISO.split("-").map(Number);
    const t1 = new Date(y1, m1 - 1, d1).getTime();
    const t2 = new Date(y2, m2 - 1, d2).getTime();
    return Math.round((t2 - t1) / 86400000);
  }

  function formatBR(iso) {
    if (!iso) return "—";
    const [y, m, d] = iso.split("-");
    return `${d}/${m}/${y}`;
  }

  function getISOWeekKey(date = new Date()) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // ---------- Estado e Orçamento Semanal ----------
  async function loadState() {
    const saved = await Storage.getMeta("app_state", null);
    if (saved) {
      state = { ...DEFAULT_STATE, ...saved };
    }
    const wk = getISOWeekKey();
    if (state.lastWeekKey && state.lastWeekKey !== wk) {
      // Virada de semana: calcula saldo excedente/deficitário no banco de folga (limitado para não punir)
      const prevLogs = state.weeklyLogs[state.lastWeekKey] || [];
      const prevTotal = prevLogs.reduce((acc, x) => acc + (x.blocks || 0), 0);
      const delta = prevTotal - (state.weeklyTarget || 6);
      state.bufferBlocks = Math.max(-4, Math.min(12, (state.bufferBlocks || 0) + delta));
      state.lastWeekKey = wk;
      await persistState();
    } else if (!state.lastWeekKey) {
      state.lastWeekKey = wk;
      await persistState();
    }
  }

  async function persistState() {
    await Storage.setMeta("app_state", state);
  }

  function getWeekBlocks() {
    const wk = getISOWeekKey();
    const logs = state.weeklyLogs[wk] || [];
    return logs.reduce((acc, item) => acc + (item.blocks || 0), 0);
  }

  async function addStudyBlock(blocks, note) {
    const wk = getISOWeekKey();
    if (!state.weeklyLogs[wk]) state.weeklyLogs[wk] = [];
    state.weeklyLogs[wk].push({
      date: todayISO(),
      blocks,
      mode: state.energyMode,
      note: note || "Sessão de estudo"
    });
    await persistState();
    renderToday();
    showToast(`+${blocks} bloco registrado na semana!`);
  }

  // ---------- Helpers do Curso ----------
  function getModule(id) {
    return COURSE.modules.find((m) => m.id === id) || COURSE.modules[0];
  }

  function getLesson(mod, lessonId) {
    return mod.lessons.find((l) => l.id === lessonId) || mod.lessons[0];
  }

  function getModuleProgress(mod) {
    const total = mod.lessons.length;
    const done = mod.lessons.filter((l) => !!state.completedLessons[`${mod.id}:${l.id}`]).length;
    return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  function getDueReviews() {
    const today = todayISO();
    return state.reviews
      .filter((r) => !r.done && r.dueDate <= today)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  function getUpcomingReviews() {
    const today = todayISO();
    return state.reviews
      .filter((r) => !r.done && r.dueDate > today)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  function getNextLessonRecommendation() {
    const today = todayISO();
    for (const mod of COURSE.modules) {
      const released = !mod.releaseDate || mod.releaseDate <= today;
      if (!released) continue;
      for (const lesson of mod.lessons) {
        if (!state.completedLessons[`${mod.id}:${lesson.id}`]) {
          return { mod, lesson };
        }
      }
    }
    return { mod: COURSE.modules[0], lesson: COURSE.modules[0].lessons[0] };
  }

  // ---------- Navegação ----------
  function switchTab(tabName) {
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    const targetView = document.getElementById(`view-${tabName}`);
    const targetBtn = document.querySelector(`.nav-btn[data-tab="${tabName}"]`);
    if (targetView) targetView.classList.add("active");
    if (targetBtn) targetBtn.classList.add("active");

    if (tabName === "today") renderToday();
    if (tabName === "notebook") renderNotebook();
    if (tabName === "reviews") renderReviews();
    if (tabName === "curriculum") renderCurriculum();
  }

  // ---------- View 1: HOJE (Orçamento Elástico + 3 Modos) ----------
  function renderToday() {
    // Botões de energia
    document.querySelectorAll(".energy-card").forEach((el) => {
      el.classList.toggle("selected", el.dataset.mode === state.energyMode);
    });

    const weekBlocks = getWeekBlocks();
    const target = state.weeklyTarget || 6;
    const pct = Math.min(100, Math.round((weekBlocks / target) * 100));
    document.getElementById("week-blocks-label").textContent = `${weekBlocks} / ${target} blocos (~${(weekBlocks * 0.75).toFixed(1)}h)`;
    document.getElementById("week-progress-bar").style.width = `${pct}%`;

    const buf = state.bufferBlocks || 0;
    const bufEl = document.getElementById("buffer-badge");
    if (buf > 0) {
      bufEl.textContent = `Banco de folga: +${buf} bloco(s) de crédito`;
      bufEl.className = "pill pill-ok";
    } else if (buf === 0) {
      bufEl.textContent = "Banco de folga: equilibrado (0)";
      bufEl.className = "pill pill-neutral";
    } else {
      bufEl.textContent = `Banco de folga: ${buf} bloco(s) — sem pânico, 2 meses de janela`;
      bufEl.className = "pill pill-warn";
    }

    // Próxima ação adaptada ao modo de energia
    const due = getDueReviews();
    const next = getNextLessonRecommendation();
    const actionTitle = document.getElementById("recommended-title");
    const actionDesc = document.getElementById("recommended-desc");
    const actionBtn = document.getElementById("recommended-cta");

    if (state.energyMode === "minimal") {
      if (due.length > 0) {
        actionTitle.textContent = `Modo Piso Mínimo: 1 revisão rápida (${due[0].stage})`;
        actionDesc.textContent = `Sem aula pesada hoje. Faça só 5–10 min de recuperação à mão de "${due[0].label}" para manter a corrente viva.`;
        actionBtn.textContent = "Abrir revisão de 5 min";
        actionBtn.onclick = () => switchTab("reviews");
      } else {
        actionTitle.textContent = `Modo Piso Mínimo: 3 linhas de cabeça`;
        actionDesc.textContent = `Zero culpa. Abra o caderno de "${next.mod.title}" e escreva 3 perguntas ou 3 linhas do que lembra na S Pen (5 min).`;
        actionBtn.textContent = "Abrir caderno (5 min)";
        actionBtn.onclick = () => openNotebookAt(next.mod.id, next.lesson.id, "antes");
      }
    } else if (state.energyMode === "flying") {
      actionTitle.textContent = `Modo Voando: ${String(next.mod.number).padStart(2, "0")}. ${next.mod.title}`;
      actionDesc.textContent = `${next.lesson.title} — Assista 1 a 2 partes, faça o esquema na S Pen e feche o vídeo para a folha de Recuperação à mão.`;
      actionBtn.textContent = "Ir direto para o Caderno S Pen";
      actionBtn.onclick = () => openNotebookAt(next.mod.id, next.lesson.id, "durante");
    } else {
      actionTitle.textContent = `Modo Normal: ${String(next.mod.number).padStart(2, "0")}. ${next.mod.title}`;
      actionDesc.textContent = `${next.lesson.title} — 1 bloco focado (~35–45 min): assista 1 parte + anote só conceitos-chave e ganchos com o CRCO.`;
      actionBtn.textContent = "Abrir Caderno desta aula";
      actionBtn.onclick = () => openNotebookAt(next.mod.id, next.lesson.id, "durante");
    }

    // Card de Revisões Pendentes
    const dueBadge = document.getElementById("today-due-count");
    dueBadge.textContent = due.length > 0 ? `${due.length} revisão(ões) para hoje` : "Nenhuma revisão pendente hoje";
    dueBadge.className = due.length > 0 ? "pill pill-warn" : "pill pill-ok";

    // Próximos prazos de Teste Online (folga real em dias)
    const today = todayISO();
    const upcomingExams = COURSE.modules
      .filter((m) => m.examDeadline && state.examGrades[m.id] == null)
      .slice(0, 3);
    const examsContainer = document.getElementById("today-exams-list");
    examsContainer.innerHTML = upcomingExams
      .map((m) => {
        const days = diffDays(today, m.examDeadline);
        const cls = days <= 10 ? "pill-danger" : days <= 25 ? "pill-warn" : "pill-ok";
        return `
          <div class="exam-row">
            <div>
              <strong>${String(m.number).padStart(2, "0")}. ${m.title}</strong>
              <div class="muted">Prazo Teste Online: ${formatBR(m.examDeadline)} · Sinapse: ${m.synapse}</div>
            </div>
            <span class="pill ${cls}">${days >= 0 ? `${days}d de folga` : `Venceu há ${Math.abs(days)}d`}</span>
          </div>
        `;
      })
      .join("");
  }

  // ---------- View 2: CADERNO S PEN ----------
  function openNotebookAt(moduleId, lessonId, stage = "durante") {
    state.activeModuleId = moduleId;
    state.activeLessonId = lessonId;
    state.activeStage = stage;
    state.activePageIndex = 0;
    persistState();
    switchTab("notebook");
  }

  function currentPageKey() {
    return `${state.activeModuleId}:${state.activeLessonId}:${state.activeStage}:p${state.activePageIndex}`;
  }

  function currentStageKey() {
    return `${state.activeModuleId}:${state.activeLessonId}:${state.activeStage}`;
  }

  async function loadCurrentInkPage() {
    const key = currentPageKey();
    const page = await Storage.getPage(key);
    mainInk.loadData(page ? page.strokes : []);
    const totalPages = state.pageCounts[currentStageKey()] || 1;
    document.getElementById("page-indicator").textContent = `Pág. ${state.activePageIndex + 1} / ${totalPages}`;
    document.getElementById("btn-prev-page").disabled = state.activePageIndex <= 0;
  }

  function scheduleInkSave(strokes) {
    clearTimeout(saveTimer);
    document.getElementById("save-status").textContent = "Salvando...";
    saveTimer = setTimeout(async () => {
      await Storage.savePage({
        id: currentPageKey(),
        moduleId: state.activeModuleId,
        lessonId: state.activeLessonId,
        stage: state.activeStage,
        pageIndex: state.activePageIndex,
        strokes
      });
      document.getElementById("save-status").textContent = "Salvo offline ✓";
    }, 350);
  }

  async function renderNotebook() {
    const modSelect = document.getElementById("nb-module-select");
    const lesSelect = document.getElementById("nb-lesson-select");

    if (modSelect.options.length === 0) {
      modSelect.innerHTML = COURSE.modules.map(
        (m) => `<option value="${m.id}">${String(m.number).padStart(2, "0")}. ${m.title}</option>`
      ).join("");
    }
    modSelect.value = state.activeModuleId;

    const mod = getModule(state.activeModuleId);
    lesSelect.innerHTML = mod.lessons.map((l) => {
      const done = state.completedLessons[`${mod.id}:${l.id}`] ? " ✓" : "";
      return `<option value="${l.id}">${l.title}${done}</option>`;
    }).join("");
    const lesson = getLesson(mod, state.activeLessonId);
    state.activeLessonId = lesson.id;
    lesSelect.value = lesson.id;

    // Sinapse e checklist de partes do vídeo
    document.getElementById("nb-synapse-hint").textContent = `Sinapse CRCO: ${mod.synapse}`;
    const partsEl = document.getElementById("nb-parts-list");
    let partsHtml = "";
    for (let i = 1; i <= lesson.parts; i++) {
      const pKey = `${mod.id}:${lesson.id}:p${i}`;
      const checked = !!state.completedParts[pKey];
      partsHtml += `
        <label class="part-chip ${checked ? "done" : ""}">
          <input type="checkbox" data-part="${pKey}" ${checked ? "checked" : ""}>
          Parte ${i}
        </label>
      `;
    }
    partsEl.innerHTML = partsHtml;
    partsEl.querySelectorAll("input[type=checkbox]").forEach((cb) => {
      cb.onchange = async () => {
        state.completedParts[cb.dataset.part] = cb.checked;
        await persistState();
        renderNotebook();
      };
    });

    // Botão concluir aula
    const lessonKey = `${mod.id}:${lesson.id}`;
    const isDone = !!state.completedLessons[lessonKey];
    const doneBtn = document.getElementById("btn-complete-lesson");
    doneBtn.textContent = isDone ? "Aula concluída ✓ (Revisões agendadas)" : "Concluir aula → Agendar D+3 / D+14 / D+30";
    doneBtn.className = isDone ? "btn btn-ok" : "btn btn-primary";

    // Abas científicas (Antes / Durante / Depois)
    document.querySelectorAll(".stage-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.stage === state.activeStage);
    });

    const stageHints = {
      antes: "ANTES (Pretesting · 2–5 min): Escreva 2–3 perguntas ou 1 problema real do CRCO antes de dar play.",
      durante: "DURANTE (Esquema ativo): Zero transcrição de slide. Anote só conceitos novos, dúvidas e ganchos práticos.",
      depois: "DEPOIS (Recuperação + Efeito Protégé · 10 min): Feche o vídeo e escreva de cabeça como se fosse ensinar alguém."
    };
    document.getElementById("stage-guide").textContent = stageHints[state.activeStage];

    await loadCurrentInkPage();
  }

  async function completeCurrentLesson() {
    const mod = getModule(state.activeModuleId);
    const lesson = getLesson(mod, state.activeLessonId);
    const key = `${mod.id}:${lesson.id}`;
    const today = todayISO();

    if (state.completedLessons[key]) {
      showToast("Esta aula já está concluída e na fila de revisões.");
      return;
    }

    state.completedLessons[key] = today;
    // Agenda revisões espaçadas científicas (Cepeda et al.: D+3, D+14, D+30)
    const intervals = [
      { stage: "D+3", days: 3 },
      { stage: "D+14", days: 14 },
      { stage: "D+30", days: 30 }
    ];
    intervals.forEach((iv) => {
      state.reviews.push({
        id: `${key}:${iv.stage}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
        moduleId: mod.id,
        lessonId: lesson.id,
        label: `${String(mod.number).padStart(2, "0")}. ${mod.title} — ${lesson.title}`,
        dueDate: addDaysISO(today, iv.days),
        stage: iv.stage,
        done: false
      });
    });

    await addStudyBlock(1, `Concluiu ${mod.title} (${lesson.title})`);
    await persistState();
    renderNotebook();
    showToast("Aula concluída! Revisões D+3, D+14 e D+30 agendadas.");
  }

  async function exportCurrentPageForAI() {
    const mod = getModule(state.activeModuleId);
    const lesson = getLesson(mod, state.activeLessonId);
    const stageMap = { antes: "Antes (Pretesting)", durante: "Durante (Esquema)", depois: "Depois (Recuperação à mão)" };
    const title = `${String(mod.number).padStart(2, "0")}. ${mod.title}`;
    const sub = `${lesson.title} · ${stageMap[state.activeStage]} · Pág. ${state.activePageIndex + 1} · ${formatBR(todayISO())}`;

    const dataUrl = mainInk.exportPNG(title, sub);
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `sinapse_${mod.id}_${lesson.id}_${state.activeStage}_p${state.activePageIndex + 1}.png`;
    a.click();

    const promptText = `Analise minha folha manuscrita do Sinapse (${title} — ${lesson.title}, etapa: ${stageMap[state.activeStage]}). Corrija só lacunas conceituais, me faça 2 perguntas críticas (Efeito Protégé), faça as sinapses com o CRCO/cofre e salve a nota limpa em 03_Estudos_e_Direito/mba_pucrs/.`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(promptText);
        showToast("PNG baixado + prompt copiado! Cole no chat com a imagem.");
        return;
      } catch (_) {}
    }
    showToast("PNG da folha baixado! Envie no chat para gerar as sinapses.");
  }

  // ---------- View 3: REVISÕES ESPAÇADAS & INTERCALADAS ----------
  function renderReviews() {
    const due = getDueReviews();
    const upcoming = getUpcomingReviews().slice(0, 8);

    const dueList = document.getElementById("reviews-due-list");
    if (due.length === 0) {
      dueList.innerHTML = `<div class="empty-box">Nenhuma revisão vencendo hoje. Conclua uma aula no Caderno para alimentar automaticamente a fila D+3 / D+14 / D+30.</div>`;
    } else {
      dueList.innerHTML = due
        .map(
          (r) => `
        <div class="review-card ${activeReviewId === r.id ? "selected" : ""}">
          <div>
            <span class="pill pill-warn">${r.stage}</span>
            <strong>${r.label}</strong>
            <div class="muted">Agendada para ${formatBR(r.dueDate)}</div>
          </div>
          <button class="btn btn-primary btn-sm" data-open-review="${r.id}">Praticar na S Pen</button>
        </div>
      `
        )
        .join("");

      dueList.querySelectorAll("[data-open-review]").forEach((btn) => {
        btn.onclick = () => startReviewPractice(btn.dataset.openReview);
      });
    }

    const upList = document.getElementById("reviews-upcoming-list");
    if (upcoming.length === 0) {
      upList.innerHTML = `<div class="muted">Sem revisões futuras agendadas ainda.</div>`;
    } else {
      upList.innerHTML = upcoming
        .map(
          (r) => `
        <div class="exam-row">
          <div><strong>${r.label}</strong> <span class="pill pill-neutral">${r.stage}</span></div>
          <span class="muted">${formatBR(r.dueDate)}</span>
        </div>
      `
        )
        .join("");
    }
  }

  function startReviewPractice(reviewId) {
    const rev = state.reviews.find((r) => r.id === reviewId);
    if (!rev) return;
    activeReviewId = rev.id;
    document.getElementById("review-practice-box").classList.remove("hidden");
    document.getElementById("review-practice-title").textContent = `${rev.stage} · ${rev.label}`;
    const mod = getModule(rev.moduleId);
    document.getElementById("review-practice-hint").textContent = `Sem consultar o caderno: escreva à mão os 3 conceitos centrais + como isso se liga a "${mod.synapse}".`;
    reviewInk.clear();
    renderReviews();
  }

  async function finishReviewPractice(quality) {
    const rev = state.reviews.find((r) => r.id === activeReviewId);
    if (!rev) return;
    rev.done = true;
    rev.completedAt = todayISO();
    rev.quality = quality;

    if (quality === "forgot") {
      // Reagenda reforço em 2 dias (Retrieval Practice adaptativo)
      state.reviews.push({
        id: `${rev.moduleId}:${rev.lessonId}:reforco:${Date.now()}`,
        moduleId: rev.moduleId,
        lessonId: rev.lessonId,
        label: rev.label,
        dueDate: addDaysISO(todayISO(), 2),
        stage: "Reforço +2d",
        done: false
      });
    }

    activeReviewId = null;
    document.getElementById("review-practice-box").classList.add("hidden");
    await addStudyBlock(0.5, `Revisão ${rev.stage}: ${rev.label}`);
    await persistState();
    renderReviews();
    showToast(quality === "forgot" ? "Reforço reagendado para daqui 2 dias!" : "Revisão concluída! +0.5 bloco.");
  }

  // ---------- View 4: GRADE & PRAZOS (25 MÓDULOS) ----------
  function renderCurriculum() {
    const today = todayISO();
    const container = document.getElementById("curriculum-list");
    container.innerHTML = COURSE.modules
      .map((m) => {
        const prog = getModuleProgress(m);
        const released = !m.releaseDate || m.releaseDate <= today;
        const grade = state.examGrades[m.id];
        const daysLeft = m.examDeadline ? diffDays(today, m.examDeadline) : null;
        let deadlineBadge = "";
        if (grade != null) {
          deadlineBadge = `<span class="pill ${grade >= 6 ? "pill-ok" : "pill-danger"}">Nota: ${grade.toFixed(1)}</span>`;
        } else if (m.examDeadline) {
          const cls = daysLeft <= 10 ? "pill-danger" : daysLeft <= 25 ? "pill-warn" : "pill-neutral";
          deadlineBadge = `<span class="pill ${cls}">Prova até ${formatBR(m.examDeadline)} (${daysLeft}d)</span>`;
        } else if (m.type === "transversal") {
          deadlineBadge = `<span class="pill pill-neutral">Sem prova (>=75% vídeo)</span>`;
        }

        return `
        <div class="module-card ${released ? "" : "future"}">
          <div class="module-head">
            <div>
              <span class="mod-num">${String(m.number).padStart(2, "0")}</span>
              <strong>${m.title}</strong>
              <div class="muted">${m.professors} · Liberação: ${formatBR(m.releaseDate)}</div>
            </div>
            <div class="module-badges">
              ${deadlineBadge}
              <span class="pill pill-neutral">${prog.done}/${prog.total} aulas</span>
            </div>
          </div>
          <div class="module-synapse">Sinapse CRCO: ${m.synapse}</div>
          <div class="module-actions">
            <button class="btn btn-primary btn-sm" data-open-mod="${m.id}">Abrir Caderno</button>
            ${
              m.type === "regular"
                ? `<button class="btn btn-ghost btn-sm" data-grade-mod="${m.id}">${grade != null ? "Alterar nota" : "Registrar nota"}</button>`
                : ""
            }
          </div>
        </div>
      `;
      })
      .join("");

    container.querySelectorAll("[data-open-mod]").forEach((btn) => {
      btn.onclick = () => {
        const m = getModule(btn.dataset.openMod);
        openNotebookAt(m.id, m.lessons[0].id, "durante");
      };
    });

    container.querySelectorAll("[data-grade-mod]").forEach((btn) => {
      btn.onclick = async () => {
        const m = getModule(btn.dataset.gradeMod);
        const raw = prompt(`Nota do Teste Online de "${m.title}" (0 a 10, mínimo 6,0):`, state.examGrades[m.id] ?? "");
        if (raw === null) return;
        const val = parseFloat(raw.replace(",", "."));
        if (isNaN(val) || val < 0 || val > 10) {
          showToast("Digite uma nota válida entre 0 e 10.");
          return;
        }
        state.examGrades[m.id] = val;
        await persistState();
        renderCurriculum();
        showToast(`Nota ${val.toFixed(1)} salva!`);
      };
    });
  }

  // ---------- Inicialização ----------
  async function init() {
    await loadState();

    // Instancia Canvas principal (S Pen)
    const mainCanvasEl = document.getElementById("ink-canvas");
    mainInk = new window.InkCanvas(mainCanvasEl, {
      width: 1200,
      height: 1550,
      onChange: scheduleInkSave
    });
    mainInk.setPenOnly(true);

    // Instancia Canvas de revisão
    const revCanvasEl = document.getElementById("review-ink-canvas");
    reviewInk = new window.InkCanvas(revCanvasEl, {
      width: 1100,
      height: 620
    });
    reviewInk.setPenOnly(true);

    // Navegação inferior/topo
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.onclick = () => switchTab(btn.dataset.tab);
    });

    // Seletor de modo de energia
    document.querySelectorAll(".energy-card").forEach((card) => {
      card.onclick = async () => {
        state.energyMode = card.dataset.mode;
        await persistState();
        renderToday();
      };
    });

    // Botão rápido +1 bloco
    document.getElementById("btn-add-block").onclick = () => addStudyBlock(1, "Bloco manual (+45 min)");

    // Controles de seleção do Caderno
    document.getElementById("nb-module-select").onchange = async (e) => {
      const m = getModule(e.target.value);
      state.activeModuleId = m.id;
      state.activeLessonId = m.lessons[0].id;
      state.activePageIndex = 0;
      await persistState();
      renderNotebook();
    };
    document.getElementById("nb-lesson-select").onchange = async (e) => {
      state.activeLessonId = e.target.value;
      state.activePageIndex = 0;
      await persistState();
      renderNotebook();
    };
    document.querySelectorAll(".stage-tab").forEach((btn) => {
      btn.onclick = async () => {
        state.activeStage = btn.dataset.stage;
        state.activePageIndex = 0;
        await persistState();
        renderNotebook();
      };
    });

    // Paginação do caderno
    document.getElementById("btn-prev-page").onclick = async () => {
      if (state.activePageIndex > 0) {
        state.activePageIndex--;
        await loadCurrentInkPage();
      }
    };
    document.getElementById("btn-next-page").onclick = async () => {
      const sKey = currentStageKey();
      const total = state.pageCounts[sKey] || 1;
      state.activePageIndex++;
      if (state.activePageIndex + 1 > total) {
        state.pageCounts[sKey] = state.activePageIndex + 1;
        await persistState();
      }
      await loadCurrentInkPage();
    };

    // Toolbar S Pen
    document.querySelectorAll("[data-tool]").forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll("[data-tool]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        mainInk.setTool(btn.dataset.tool);
      };
    });
    document.querySelectorAll("[data-color]").forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll("[data-color]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        mainInk.setColor(btn.dataset.color);
        if (mainInk.tool === "eraser") {
          mainInk.setTool("pen");
          document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === "pen"));
        }
      };
    });
    document.getElementById("pen-size").oninput = (e) => mainInk.setSize(e.target.value);
    document.getElementById("paper-style").onchange = (e) => mainInk.setPaperStyle(e.target.value);
    document.getElementById("paper-theme").onchange = (e) => {
      mainInk.setPaperTheme(e.target.value);
      if (e.target.value === "dark" && mainInk.color === "#1e293b") {
        mainInk.setColor("#f8fafc");
      } else if (e.target.value === "paper" && mainInk.color === "#f8fafc") {
        mainInk.setColor("#1e293b");
      }
    };
    document.getElementById("toggle-pen-only").onchange = (e) => {
      mainInk.setPenOnly(e.target.checked);
      reviewInk.setPenOnly(e.target.checked);
      showToast(e.target.checked ? "Só S Pen ativado (dedo rola a tela)" : "Caneta + Dedo ativados");
    };
    document.getElementById("btn-undo").onclick = () => mainInk.undo();
    document.getElementById("btn-redo").onclick = () => mainInk.redo();
    document.getElementById("btn-clear-page").onclick = () => {
      if (confirm("Limpar toda esta folha manuscrita?")) mainInk.clear();
    };
    document.getElementById("btn-complete-lesson").onclick = completeCurrentLesson;
    document.getElementById("btn-export-ai").onclick = exportCurrentPageForAI;

    // Botões de feedback da revisão
    document.getElementById("btn-rev-good").onclick = () => finishReviewPractice("good");
    document.getElementById("btn-rev-partial").onclick = () => finishReviewPractice("partial");
    document.getElementById("btn-rev-forgot").onclick = () => finishReviewPractice("forgot");
    document.getElementById("btn-rev-clear").onclick = () => reviewInk.clear();

    // Backup / Restore JSON
    document.getElementById("btn-backup-json").onclick = async () => {
      const dump = await Storage.exportAll();
      const blob = new Blob([JSON.stringify(dump)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sinapse_backup_${todayISO()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Backup JSON completo baixado!");
    };
    document.getElementById("input-restore-json").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        await Storage.importAll(JSON.parse(text));
        await loadState();
        renderToday();
        showToast("Backup restaurado com sucesso!");
      } catch (err) {
        showToast("Erro ao restaurar backup: " + err.message);
      }
    };

    // Registra Service Worker (PWA offline)
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    renderToday();
  }

  window.addEventListener("DOMContentLoaded", init);
})();
