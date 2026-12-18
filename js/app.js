// Sinapse v4.0 — Studio de Estudos MBA PUCRS
// Cockpit 1 decisão + Estúdio S Pen Wide + Timer sonoro Web Audio (Date.now) + Grade agrupada + Insights com Desfazer

(function () {
  const COURSE = window.SINAPSE_COURSE;
  const Storage = window.SinapseStorage;
  const ICONS = window.SINAPSE_ICONS || {};

  const DEFAULT_STATE = {
    energyMode: "normal",
    activeModuleId: "m02",
    activeLessonId: "a1",
    activeStage: "durante",
    activePageIndex: 0,
    paperTheme: "dark",
    weeklyTarget: COURSE.weeklyTargetBlocks || 6,
    bufferBlocks: 0,
    lastWeekKey: null,
    weeklyLogs: {},
    completedParts: {},
    completedLessons: {},
    examGrades: {},
    reviews: [],
    voiceNotes: {},
    insights: [],
    pageCounts: {}
  };

  let state = JSON.parse(JSON.stringify(DEFAULT_STATE));
  let mainInk = null;
  let reviewInk = null;
  let activeReviewId = null;
  let saveTimer = null;

  // UI efêmera
  let zenMode = false;
  let zoomLevel = 1;
  let activeInsightFilter = "ALL";
  let lastDeletedInsight = null;

  // Timer preciso via Date.now() + Sino suave Web Audio (sem vibração — Tab S9 FE não vibra)
  const timerPresets = [35, 60, 10];
  let timerPresetIdx = 0;
  let timerRemaining = 35 * 60;
  let timerEndAt = null;
  let timerInterval = null;
  let speechRec = null;
  let isRecordingVoice = false;

  // ---------- Ícones SVG ----------
  function hydrateIcons(root = document) {
    root.querySelectorAll("[data-icon]").forEach((el) => {
      const key = el.dataset.icon;
      if (ICONS[key]) el.innerHTML = ICONS[key];
    });
  }

  // ---------- Som suave de sino (Web Audio API, 100% offline) ----------
  function playGentleChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99]; // Dó5, Mi5, Sol5 (acorde suave)
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.14 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 1.1);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 1.15);
      });
    } catch (_) {}
  }

  function requestNotificationPermission() {
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
  }

  function sendSystemNotification(title, body) {
    if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(title, { body, icon: "./icon.svg" });
      } catch (_) {}
    }
  }

  function triggerCelebration(title, sub) {
    const ov = document.getElementById("celebration-overlay");
    if (!ov) return;
    document.getElementById("celebration-title").textContent = title || "Concluído";
    document.getElementById("celebration-sub").textContent = sub || "";
    ov.classList.remove("hidden", "show");
    void ov.offsetWidth;
    ov.classList.add("show");
    playGentleChime();
    clearTimeout(ov._t);
    ov._t = setTimeout(() => {
      ov.classList.remove("show");
      setTimeout(() => ov.classList.add("hidden"), 260);
    }, 1750);
  }

  // ---------- Helpers de Data ----------
  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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
    return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000);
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

  function showToast(msg, onUndo = null) {
    const el = document.getElementById("toast");
    const msgEl = document.getElementById("toast-msg");
    const undoBtn = document.getElementById("toast-undo");
    if (!el || !msgEl) return;

    msgEl.textContent = msg;
    if (onUndo) {
      undoBtn.classList.remove("hidden");
      undoBtn.onclick = () => {
        el.classList.remove("show");
        onUndo();
      };
    } else {
      undoBtn.classList.add("hidden");
      undoBtn.onclick = null;
    }

    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), onUndo ? 4500 : 2800);
  }

  // ---------- Estado ----------
  async function loadState() {
    const saved = await Storage.getMeta("app_state", null);
    if (saved) state = { ...DEFAULT_STATE, ...saved };
    const wk = getISOWeekKey();
    if (state.lastWeekKey && state.lastWeekKey !== wk) {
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

  async function persistState() { await Storage.setMeta("app_state", state); }

  function getWeekBlocks() {
    const logs = state.weeklyLogs[getISOWeekKey()] || [];
    return logs.reduce((acc, item) => acc + (item.blocks || 0), 0);
  }

  async function addStudyBlock(blocks, note) {
    const wk = getISOWeekKey();
    if (!state.weeklyLogs[wk]) state.weeklyLogs[wk] = [];
    state.weeklyLogs[wk].push({ date: todayISO(), blocks, mode: state.energyMode, note: note || "Sessão" });
    await persistState();
    renderToday();
    showToast(`+${blocks} bloco registrado na semana.`);
  }

  function getModule(id) { return COURSE.modules.find((m) => m.id === id) || COURSE.modules[0]; }
  function getLesson(mod, lessonId) { return mod.lessons.find((l) => l.id === lessonId) || mod.lessons[0]; }

  function getModuleProgress(mod) {
    const total = mod.lessons.length;
    const done = mod.lessons.filter((l) => !!state.completedLessons[`${mod.id}:${l.id}`]).length;
    return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  function getNextPendingPart(mod, lesson) {
    for (let i = 1; i <= lesson.parts; i++) {
      if (!state.completedParts[`${mod.id}:${lesson.id}:p${i}`]) return i;
    }
    return 1;
  }

  function getDueReviews() {
    const today = todayISO();
    return state.reviews.filter((r) => !r.done && r.dueDate <= today).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  function getUpcomingReviews() {
    const today = todayISO();
    return state.reviews.filter((r) => !r.done && r.dueDate > today).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  function getNextLessonRecommendation() {
    const today = todayISO();
    for (const mod of COURSE.modules) {
      if (mod.releaseDate && mod.releaseDate > today) continue;
      for (const lesson of mod.lessons) {
        if (!state.completedLessons[`${mod.id}:${lesson.id}`]) return { mod, lesson };
      }
    }
    return { mod: COURSE.modules[0], lesson: COURSE.modules[0].lessons[0] };
  }

  // ---------- Pílula deslizante física (Navbar, Energia, Etapas) ----------
  function ensureSlidingPill(container) {
    if (!container) return null;
    let pill = container.querySelector(":scope > .sliding-pill");
    if (!pill) {
      pill = document.createElement("div");
      pill.className = "sliding-pill";
      container.prepend(pill);
    }
    return pill;
  }

  function moveSlidingPill(containerSelector, activeSelector) {
    const container = document.querySelector(containerSelector);
    if (!container) return;
    const active = container.querySelector(activeSelector);
    const pill = ensureSlidingPill(container);
    if (!active || !pill) return;
    const cRect = container.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    if (aRect.width === 0) return;
    pill.style.width = `${aRect.width}px`;
    pill.style.height = `${aRect.height}px`;
    pill.style.top = `${aRect.top - cRect.top}px`;
    pill.style.transform = `translateX(${aRect.left - cRect.left}px)`;
  }

  // ---------- Navegação com Transição Simultânea Direcional (Sai + Entra) ----------
  const TAB_ORDER = ["today", "notebook", "reviews", "insights", "curriculum"];
  let activeTabName = "today";

  function closeAllPopovers() {
    document.querySelectorAll(".dock-popover").forEach((p) => p.classList.add("hidden"));
  }

  function switchTab(tabName) {
    closeAllPopovers();
    if (zenMode && tabName !== "notebook") setZenMode(false);
    if (tabName === activeTabName && document.getElementById(`view-${tabName}`)?.classList.contains("active")) {
      return;
    }

    const oldIdx = TAB_ORDER.indexOf(activeTabName);
    const newIdx = TAB_ORDER.indexOf(tabName);
    const goingRight = newIdx >= oldIdx;

    const oldView = document.getElementById(`view-${activeTabName}`);
    const newView = document.getElementById(`view-${tabName}`);
    activeTabName = tabName;

    // Atualiza navbar e desliza a pílula
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    moveSlidingPill(".topnav", ".nav-btn.active");

    // Limpa classes antigas em outras views
    document.querySelectorAll(".view").forEach((v) => {
      if (v !== oldView && v !== newView) {
        v.classList.remove("active", "leaving", "leaving-left", "leaving-right", "entering-left", "entering-right");
      }
    });

    // Renderiza conteúdo da nova view antes de animar entrada
    if (tabName === "today") renderToday();
    if (tabName === "notebook") renderNotebook();
    if (tabName === "reviews") renderReviews();
    if (tabName === "insights") renderInsights();
    if (tabName === "curriculum") renderCurriculum();

    if (oldView && oldView !== newView) {
      oldView.classList.remove("active");
      oldView.classList.add("leaving", goingRight ? "leaving-left" : "leaving-right");
      clearTimeout(oldView._leaveTimer);
      oldView._leaveTimer = setTimeout(() => {
        oldView.classList.remove("leaving", "leaving-left", "leaving-right");
      }, 290);
    }

    if (newView) {
      newView.classList.remove("leaving", "leaving-left", "leaving-right", "active");
      newView.classList.add(goingRight ? "entering-right" : "entering-left");
      void newView.offsetWidth;
      requestAnimationFrame(() => {
        newView.classList.remove("entering-right", "entering-left");
        newView.classList.add("active");
        if (tabName === "today") moveSlidingPill(".energy-segmented", ".seg-btn.selected");
        if (tabName === "notebook") moveSlidingPill(".stage-pills", ".stage-tab.active");
      });
    }
  }

  // ---------- Tela Cheia Zen ----------
  function setZenMode(enabled) {
    closeAllPopovers();
    zenMode = !!enabled;
    document.body.classList.toggle("zen-mode", zenMode);
    document.querySelectorAll(".zen-only").forEach((el) => el.classList.toggle("hidden", !zenMode));
    document.getElementById("ink-dock").classList.remove("dock-hidden");

    const fsIcon = document.querySelector("#btn-fullscreen .ico");
    if (fsIcon) fsIcon.innerHTML = zenMode ? ICONS.minimize : ICONS.maximize;

    if (zenMode) {
      if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } else if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  // ---------- Timer Preciso (Date.now + Sino Web Audio + Notificação) ----------
  function setTimerMinutes(mins, autoStart = false) {
    clearInterval(timerInterval);
    timerInterval = null;
    timerEndAt = null;
    timerRemaining = mins * 60;
    updateTimerUI();
    if (autoStart) toggleTimer();
  }

  function updateTimerUI() {
    const safeSec = Math.max(0, timerRemaining);
    const m = String(Math.floor(safeSec / 60)).padStart(2, "0");
    const s = String(safeSec % 60).padStart(2, "0");
    document.getElementById("timer-text").textContent = `${m}:${s}`;
    document.getElementById("btn-timer").classList.toggle("active", !!timerInterval);
  }

  function toggleTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
      timerEndAt = null;
      updateTimerUI();
      showToast("Timer pausado.");
      return;
    }
    requestNotificationPermission();
    timerEndAt = Date.now() + timerRemaining * 1000;
    timerInterval = setInterval(() => {
      timerRemaining = Math.ceil((timerEndAt - Date.now()) / 1000);
      if (timerRemaining <= 0) {
        clearInterval(timerInterval);
        timerInterval = null;
        timerEndAt = null;
        timerRemaining = timerPresets[timerPresetIdx] * 60;
        updateTimerUI();
        playGentleChime();
        sendSystemNotification("Sinapse — Tempo fechado", "Pause o vídeo e vá para a aba 3 (Depois) fazer a recuperação à mão.");
        showToast("Tempo fechado! Pause o vídeo e vá para a aba 3 (Depois).");
      } else {
        updateTimerUI();
      }
    }, 500);
    updateTimerUI();
  }

  function cycleTimerPreset() {
    clearInterval(timerInterval);
    timerInterval = null;
    timerEndAt = null;
    timerPresetIdx = (timerPresetIdx + 1) % timerPresets.length;
    timerRemaining = timerPresets[timerPresetIdx] * 60;
    updateTimerUI();
    showToast(`Timer definido para ${timerPresets[timerPresetIdx]} min.`);
  }

  // ---------- Modo Professor (Voz) ----------
  function toggleVoiceRecording() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      showToast("Navegador sem suporte a voz — digite sua explicação no campo.");
      return;
    }
    const btn = document.getElementById("btn-voice-toggle");
    if (isRecordingVoice && speechRec) { speechRec.stop(); return; }

    speechRec = new SpeechRecognition();
    speechRec.lang = "pt-BR";
    speechRec.continuous = true;
    speechRec.interimResults = false;

    speechRec.onstart = () => {
      isRecordingVoice = true;
      btn.textContent = "Parar";
      btn.className = "btn btn-danger btn-xs";
      document.getElementById("btn-pop-voice").classList.add("active");
      showToast("Gravando explicação em voz alta...");
    };
    speechRec.onresult = async (ev) => {
      const box = document.getElementById("voice-transcript");
      let added = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) added += ev.results[i][0].transcript + " ";
      }
      box.value = (box.value ? box.value.trim() + " " : "") + added.trim();
      state.voiceNotes[`${state.activeModuleId}:${state.activeLessonId}`] = box.value;
      await persistState();
    };
    speechRec.onend = () => {
      isRecordingVoice = false;
      btn.textContent = "Gravar";
      btn.className = "btn btn-primary btn-xs";
      document.getElementById("btn-pop-voice").classList.remove("active");
    };
    speechRec.onerror = () => {
      isRecordingVoice = false;
      btn.textContent = "Gravar";
      btn.className = "btn btn-primary btn-xs";
      document.getElementById("btn-pop-voice").classList.remove("active");
      showToast("Permita o microfone ou digite no campo.");
    };
    speechRec.start();
  }

  // ---------- View 1: COCKPIT HOJE ----------
  function renderToday() {
    document.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("selected", b.dataset.mode === state.energyMode);
    });
    requestAnimationFrame(() => moveSlidingPill(".energy-segmented", ".seg-btn.selected"));

    const due = getDueReviews();
    const navBadge = document.getElementById("nav-due-dot");
    navBadge.textContent = String(due.length);
    navBadge.classList.toggle("hidden", due.length === 0);

    const next = getNextLessonRecommendation();
    const partNum = getNextPendingPart(next.mod, next.lesson);
    const kicker = document.getElementById("plan-kicker");
    const title = document.getElementById("plan-title");
    const subtitle = document.getElementById("plan-subtitle");
    const stepsEl = document.getElementById("plan-steps");
    const startBtn = document.getElementById("btn-start-session");
    const startLabel = document.getElementById("btn-start-label");

    if (state.energyMode === "minimal") {
      kicker.textContent = "SEU PLANO DE AGORA · 10 MIN (PISO MÍNIMO)";
      if (due.length > 0) {
        title.textContent = `Revisão rápida (${due[0].stage}): ${due[0].label}`;
        subtitle.textContent = "Sem aula pesada hoje. Apenas puxar da memória para manter o hábito vivo.";
        stepsEl.innerHTML = `
          <li class="step-item stagger-item" style="--i:0"><span class="step-orb">1</span><span class="step-time">0–7 min</span><span>Escreva na S Pen os <strong>3 conceitos centrais</strong> sem consultar o caderno.</span></li>
          <li class="step-item stagger-item" style="--i:1"><span class="step-orb">2</span><span class="step-time">7–10 min</span><span>Avalie sua lembrança e encerre o dia sem culpa.</span></li>
        `;
        startLabel.textContent = "Iniciar Revisão de 10 min";
        startBtn.onclick = () => switchTab("reviews");
      } else {
        title.textContent = `${String(next.mod.number).padStart(2, "0")}. ${next.mod.title}`;
        subtitle.textContent = `${next.lesson.title} · Só aquecimento (Pretesting), sem vídeo pesado hoje.`;
        stepsEl.innerHTML = `
          <li class="step-item stagger-item" style="--i:0"><span class="step-orb">1</span><span class="step-time">0–5 min</span><span>Na aba <strong>1. Antes</strong>, escreva à mão 3 perguntas ou 1 gargalo real do CRCO.</span></li>
          <li class="step-item stagger-item" style="--i:1"><span class="step-orb">2</span><span class="step-time">5–10 min</span><span>Opcional: assista apenas ao Trailer/Introdução na PUCRS e encerre.</span></li>
        `;
        startLabel.textContent = "Iniciar Piso Mínimo (10 min)";
        startBtn.onclick = () => {
          setTimerMinutes(10, true);
          openNotebookAt(next.mod.id, next.lesson.id, "antes");
        };
      }
    } else if (state.energyMode === "flying") {
      kicker.textContent = "SEU PLANO DE AGORA · 60 MIN (MODO VOANDO)";
      title.textContent = `${String(next.mod.number).padStart(2, "0")}. ${next.mod.title}`;
      subtitle.textContent = `${next.lesson.title} · Parte ${partNum} de ${next.lesson.parts} · Sinapse: ${next.mod.synapse}`;
      stepsEl.innerHTML = `
        <li class="step-item stagger-item" style="--i:0"><span class="step-orb">1</span><span class="step-time">3 min</span><span>Aba <strong>1. Antes</strong>: anote 2 perguntas na S Pen antes de apertar play.</span></li>
        <li class="step-item stagger-item" style="--i:1"><span class="step-orb">2</span><span class="step-time">45 min</span><span>Assista às Partes ${partNum} e ${Math.min(next.lesson.parts, partNum + 1)} na PUCRS fazendo esquema na aba <strong>2. Durante</strong>.</span></li>
        <li class="step-item stagger-item" style="--i:2"><span class="step-orb">3</span><span class="step-time">12 min</span><span>Feche o vídeo, escreva de cabeça na aba <strong>3. Depois</strong> e exporte para a IA.</span></li>
      `;
      startLabel.textContent = "Iniciar Sessão Voando (60 min)";
      startBtn.onclick = () => {
        setTimerMinutes(60, true);
        openNotebookAt(next.mod.id, next.lesson.id, "antes");
      };
    } else {
      kicker.textContent = "SEU PLANO DE AGORA · 35 MIN (MODO NORMAL)";
      title.textContent = `${String(next.mod.number).padStart(2, "0")}. ${next.mod.title}`;
      subtitle.textContent = `${next.lesson.title} · Parte ${partNum} de ${next.lesson.parts} · Sinapse: ${next.mod.synapse}`;
      stepsEl.innerHTML = `
        <li class="step-item stagger-item" style="--i:0"><span class="step-orb">1</span><span class="step-time">2 min</span><span>Aba <strong>1. Antes</strong>: escreva 2 perguntas ou 1 caso do CRCO antes de dar play.</span></li>
        <li class="step-item stagger-item" style="--i:1"><span class="step-orb">2</span><span class="step-time">25 min</span><span>Assista à <strong>Parte ${partNum}</strong> na PUCRS fazendo esquema livre na S Pen (aba <strong>2. Durante</strong>).</span></li>
        <li class="step-item stagger-item" style="--i:2"><span class="step-orb">3</span><span class="step-time">8 min</span><span>Feche o vídeo e escreva de cabeça o que aprendeu na aba <strong>3. Depois</strong>.</span></li>
      `;
      startLabel.textContent = "Iniciar Sessão Agora (35 min)";
      startBtn.onclick = () => {
        setTimerMinutes(35, true);
        openNotebookAt(next.mod.id, next.lesson.id, "antes");
      };
    }

    const weekBlocks = getWeekBlocks();
    const target = state.weeklyTarget || 6;
    const pct = Math.min(100, Math.round((weekBlocks / target) * 100));
    document.getElementById("week-blocks-label").textContent = `${weekBlocks} / ${target} blocos`;
    document.getElementById("week-hours-label").textContent = `${(weekBlocks * 0.75).toFixed(1)}h`;
    document.getElementById("week-progress-bar").style.width = `${pct}%`;

    const buf = state.bufferBlocks || 0;
    document.getElementById("buffer-label").textContent = buf > 0 ? `+${buf} bloco(s) de crédito` : buf === 0 ? "Equilibrado (0)" : `${buf} bloco(s)`;
    document.getElementById("today-due-label").textContent = due.length > 0 ? `${due.length} revisão(ões) hoje` : "0 revisões hoje";

    const today = todayISO();
    const nextExam = COURSE.modules.find((m) => m.examDeadline && state.examGrades[m.id] == null);
    if (nextExam) {
      const days = diffDays(today, nextExam.examDeadline);
      document.getElementById("next-exam-name").textContent = `${String(nextExam.number).padStart(2, "0")}. ${nextExam.title}`;
      document.getElementById("next-exam-days").textContent = `${formatBR(nextExam.examDeadline)} · ${days >= 0 ? `${days}d de folga` : `venceu há ${Math.abs(days)}d`}`;
    } else {
      document.getElementById("next-exam-name").textContent = "Todas concluídas";
      document.getElementById("next-exam-days").textContent = "—";
    }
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

  function currentPageKey() { return `${state.activeModuleId}:${state.activeLessonId}:${state.activeStage}:p${state.activePageIndex}`; }
  function currentStageKey() { return `${state.activeModuleId}:${state.activeLessonId}:${state.activeStage}`; }

  async function loadCurrentInkPage() {
    const page = await Storage.getPage(currentPageKey());
    mainInk.loadData(page ? page.strokes : []);
    const totalPages = state.pageCounts[currentStageKey()] || 1;
    document.getElementById("page-indicator").textContent = `${state.activePageIndex + 1}/${totalPages}`;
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
      document.getElementById("save-status").textContent = "Salvo offline";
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
      const done = state.completedLessons[`${mod.id}:${l.id}`] ? " (concluída)" : "";
      return `<option value="${l.id}">${l.title}${done}</option>`;
    }).join("");
    const lesson = getLesson(mod, state.activeLessonId);
    state.activeLessonId = lesson.id;
    lesSelect.value = lesson.id;

    document.getElementById("nb-synapse-hint").textContent = `Sinapse CRCO: ${mod.synapse}`;

    // Pílulas táteis P1/P2/P3/P4 (sem checkbox nativo feio)
    const partsEl = document.getElementById("nb-parts-list");
    let partsHtml = "";
    for (let i = 1; i <= lesson.parts; i++) {
      const pKey = `${mod.id}:${lesson.id}:p${i}`;
      const checked = !!state.completedParts[pKey];
      partsHtml += `<button type="button" class="part-pill ${checked ? "done" : ""}" data-part="${pKey}">${checked ? `<span class="ico sm" data-icon="check"></span>` : ""}P${i}</button>`;
    }
    partsEl.innerHTML = partsHtml;
    hydrateIcons(partsEl);
    partsEl.querySelectorAll(".part-pill").forEach((btn) => {
      btn.onclick = async () => {
        const k = btn.dataset.part;
        state.completedParts[k] = !state.completedParts[k];
        await persistState();
        renderNotebook();
      };
    });

    const lessonKey = `${mod.id}:${lesson.id}`;
    const isDone = !!state.completedLessons[lessonKey];
    const doneBtn = document.getElementById("btn-complete-lesson");
    document.getElementById("btn-complete-label").textContent = isDone ? "Concluída" : "Concluir aula";
    doneBtn.className = isDone ? "btn btn-ok btn-sm" : "btn btn-subtle btn-sm";

    document.querySelectorAll(".stage-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.stage === state.activeStage);
    });
    requestAnimationFrame(() => moveSlidingPill(".stage-pills", ".stage-tab.active"));

    const stageHints = {
      antes: "Pretesting (2 min): 2 perguntas ou 1 problema real antes do play.",
      durante: "Esquema ativo: zero transcrição. Botão lateral da S Pen apaga.",
      depois: "Recuperação + Efeito Protégé: escreva de cabeça e use o microfone no dock."
    };
    document.getElementById("stage-guide").textContent = stageHints[state.activeStage];
    document.getElementById("voice-transcript").value = state.voiceNotes[lessonKey] || "";

    await loadCurrentInkPage();
  }

  async function completeCurrentLesson() {
    const mod = getModule(state.activeModuleId);
    const lesson = getLesson(mod, state.activeLessonId);
    const key = `${mod.id}:${lesson.id}`;
    const today = todayISO();
    if (state.completedLessons[key]) { showToast("Aula já concluída."); return; }

    // Verifica se há partes pendentes antes de concluir
    const pendingParts = [];
    for (let i = 1; i <= lesson.parts; i++) {
      if (!state.completedParts[`${mod.id}:${lesson.id}:p${i}`]) pendingParts.push(`P${i}`);
    }
    if (pendingParts.length > 0) {
      const ok = confirm(`Ainda há partes não marcadas (${pendingParts.join(", ")}). Marcar todas e concluir esta aula agora?`);
      if (!ok) return;
      for (let i = 1; i <= lesson.parts; i++) {
        state.completedParts[`${mod.id}:${lesson.id}:p${i}`] = true;
      }
    }

    state.completedLessons[key] = today;
    [{ stage: "D+3", days: 3 }, { stage: "D+14", days: 14 }, { stage: "D+30", days: 30 }].forEach((iv) => {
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

    await addStudyBlock(1, `Concluiu ${mod.title}`);
    await persistState();
    renderNotebook();
    triggerCelebration("Aula concluída", "Revisões D+3 · D+14 · D+30 agendadas");
  }

  function buildExportData() {
    const mod = getModule(state.activeModuleId);
    const lesson = getLesson(mod, state.activeLessonId);
    const stageMap = { antes: "Antes (Pretesting)", durante: "Durante (Esquema)", depois: "Depois (Recuperação à mão)" };
    const title = `${String(mod.number).padStart(2, "0")}. ${mod.title}`;
    const sub = `${lesson.title} · ${stageMap[state.activeStage]} · Pág. ${state.activePageIndex + 1} · ${formatBR(todayISO())}`;
    const filename = `sinapse_${mod.id}_${lesson.id}_${state.activeStage}_p${state.activePageIndex + 1}.png`;
    const voice = (state.voiceNotes[`${mod.id}:${lesson.id}`] || "").trim();
    let promptText = `Analise minha folha manuscrita do Sinapse (${title} — ${lesson.title}, etapa: ${stageMap[state.activeStage]}). Corrija só lacunas conceituais, me faça 2 perguntas críticas (Efeito Protégé), faça as sinapses com o CRCO/cofre e salve a nota limpa em 03_Estudos_e_Direito/mba_pucrs/.`;
    if (voice) promptText += `\n\nMinha explicação falada (Modo Professor):\n"${voice}"`;
    return { title, sub, filename, promptText, hasVoice: !!voice };
  }

  function downloadCurrentPNG(info) {
    const dataUrl = mainInk.exportPNG(info.title, info.sub);
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = info.filename;
    a.click();
  }

  async function copyCurrentPrompt(info) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(info.promptText);
    }
  }

  // ---------- View 3: REVISÕES ----------
  function renderReviews() {
    const due = getDueReviews();
    const upcoming = getUpcomingReviews().slice(0, 10);
    const dueList = document.getElementById("reviews-due-list");

    if (due.length === 0) {
      dueList.innerHTML = upcoming.length > 0
        ? `<div class="empty-box">Tudo em dia hoje. Você tem ${upcoming.length} revisão(ões) espaçada(s) agendada(s) abaixo.</div>`
        : `<div class="empty-box">Nenhuma revisão agendada ainda. Conclua uma aula no Caderno para alimentar a fila D+3 / D+14 / D+30.</div>`;
    } else {
      dueList.innerHTML = due.map((r) => `
        <div class="review-card ${activeReviewId === r.id ? "selected" : ""}">
          <div>
            <span class="pill pill-warn">${r.stage}</span>
            <strong style="margin-left:6px">${r.label}</strong>
            <div class="muted small mt-8">Agendada para ${formatBR(r.dueDate)}</div>
          </div>
          <button class="btn btn-primary btn-sm" data-open-review="${r.id}">Praticar na S Pen</button>
        </div>
      `).join("");
      dueList.querySelectorAll("[data-open-review]").forEach((btn) => {
        btn.onclick = () => startReviewPractice(btn.dataset.openReview);
      });
    }

    const upList = document.getElementById("reviews-upcoming-list");
    upList.innerHTML = upcoming.length === 0
      ? `<div class="muted small">Sem revisões futuras agendadas.</div>`
      : upcoming.map((r) => `
          <div class="exam-row clickable" data-jump-mod="${r.moduleId}" data-jump-les="${r.lessonId}">
            <div><strong>${r.label}</strong> <span class="pill pill-neutral">${r.stage}</span></div>
            <span class="muted mono small">${formatBR(r.dueDate)}</span>
          </div>
        `).join("");

    upList.querySelectorAll(".exam-row.clickable").forEach((row) => {
      row.onclick = () => openNotebookAt(row.dataset.jumpMod, row.dataset.jumpLes, "depois");
    });
  }

  function startReviewPractice(reviewId) {
    const rev = state.reviews.find((r) => r.id === reviewId);
    if (!rev) return;
    activeReviewId = rev.id;
    document.getElementById("review-practice-box").classList.remove("hidden");
    document.getElementById("review-practice-title").textContent = `${rev.stage} · ${rev.label}`;
    const mod = getModule(rev.moduleId);
    document.getElementById("review-practice-hint").textContent = `Sem consultar: escreva à mão os 3 conceitos centrais e a ligação com "${mod.synapse}".`;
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
    await addStudyBlock(0.5, `Revisão ${rev.stage}`);
    await persistState();
    renderReviews();
    if (quality !== "forgot") triggerCelebration("Revisão concluída", "Memória de longo prazo reforçada");
  }

  // ---------- View 4: INSIGHTS ----------
  function openInsightModal() {
    closeAllPopovers();
    const sel = document.getElementById("insight-module-select");
    if (sel.options.length === 0) {
      sel.innerHTML = COURSE.modules.map(
        (m) => `<option value="${m.id}">${String(m.number).padStart(2, "0")}. ${m.title}</option>`
      ).join("");
    }
    sel.value = state.activeModuleId;
    document.getElementById("insight-text").value = "";
    document.getElementById("insight-modal").classList.remove("hidden");
    document.getElementById("insight-text").focus();
  }

  async function saveInsight() {
    const text = document.getElementById("insight-text").value.trim();
    if (!text) return;
    const tag = document.getElementById("insight-tag").value;
    const mod = getModule(document.getElementById("insight-module-select").value);
    state.insights.unshift({
      id: "ins_" + Date.now(),
      date: todayISO(),
      moduleId: mod.id,
      moduleTitle: `${String(mod.number).padStart(2, "0")}. ${mod.title}`,
      tag,
      text
    });
    await persistState();
    document.getElementById("insight-modal").classList.add("hidden");
    renderInsights();
    showToast("Insight salvo.");
  }

  function renderInsights() {
    document.querySelectorAll("#insight-filters .filter-pill").forEach((p) => {
      p.classList.toggle("active", p.dataset.filter === activeInsightFilter);
    });

    const list = document.getElementById("insights-list");
    const items = (state.insights || []).filter((i) => activeInsightFilter === "ALL" || i.tag === activeInsightFilter);
    if (items.length === 0) {
      list.innerHTML = `<div class="empty-box">Nenhum insight nesta categoria. Use o botão "+ Insight" no topo para capturar ideias durante as aulas.</div>`;
      return;
    }
    list.innerHTML = items.map((ins) => `
      <div class="insight-card">
        <div>
          <span class="pill ${ins.tag === "TCC" ? "pill-ok" : ins.tag === "CRCO" ? "pill-warn" : "pill-neutral"}">${ins.tag}</span>
          <span class="muted small" style="margin-left:6px">${ins.moduleTitle} · ${formatBR(ins.date)}</span>
          <div class="mt-8">${ins.text.replace(/</g, "&lt;")}</div>
        </div>
        <button class="ico-btn sm danger" data-del-insight="${ins.id}" title="Remover"><span class="ico sm" data-icon="x"></span></button>
      </div>
    `).join("");
    hydrateIcons(list);

    list.querySelectorAll("[data-del-insight]").forEach((btn) => {
      btn.onclick = async () => {
        const idx = state.insights.findIndex((i) => i.id === btn.dataset.delInsight);
        if (idx === -1) return;
        lastDeletedInsight = { item: state.insights[idx], idx };
        state.insights.splice(idx, 1);
        await persistState();
        renderInsights();
        showToast("Insight removido.", async () => {
          if (!lastDeletedInsight) return;
          state.insights.splice(lastDeletedInsight.idx, 0, lastDeletedInsight.item);
          lastDeletedInsight = null;
          await persistState();
          renderInsights();
        });
      };
    });
  }

  async function copyInsightsMarkdown() {
    if (!state.insights.length) { showToast("Nenhum insight para copiar."); return; }
    const md = state.insights.map((i) => `- **[${i.tag}]** (${formatBR(i.date)} · ${i.moduleTitle}): ${i.text}`).join("\n");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(md);
      showToast("Insights copiados em Markdown.");
    }
  }

  // ---------- View 5: GRADE AGRUPADA ----------
  function renderModuleCard(m, today, isHighlighted) {
    const prog = getModuleProgress(m);
    const released = !m.releaseDate || m.releaseDate <= today;
    const grade = state.examGrades[m.id];
    const daysLeft = m.examDeadline ? diffDays(today, m.examDeadline) : null;
    let deadlineBadge = "";
    if (grade != null) deadlineBadge = `<span class="pill ${grade >= 6 ? "pill-ok" : "pill-danger"}">Nota ${grade.toFixed(1)}</span>`;
    else if (m.examDeadline) {
      const cls = daysLeft <= 10 ? "pill-danger" : daysLeft <= 25 ? "pill-warn" : "pill-neutral";
      deadlineBadge = `<span class="pill ${cls}">Prova ${formatBR(m.examDeadline)} (${daysLeft}d)</span>`;
    } else if (m.type === "transversal") deadlineBadge = `<span class="pill pill-neutral">Sem prova (>=75% vídeo)</span>`;

    return `
      <div class="module-card ${isHighlighted ? "active-mod" : ""} ${released ? "" : "future"}">
        <div class="module-head">
          <div>
            <span class="mod-num">${String(m.number).padStart(2, "0")}</span>
            <strong>${m.title}</strong>
            <div class="muted small mt-8">${m.professors} · Liberação: ${formatBR(m.releaseDate)}</div>
          </div>
          <div class="module-badges">${deadlineBadge}<span class="pill pill-neutral">${prog.done}/${prog.total}</span></div>
        </div>
        <div class="module-synapse">Sinapse CRCO: ${m.synapse}</div>
        <div class="module-actions">
          <button class="btn ${isHighlighted ? "btn-primary" : "btn-subtle"} btn-sm" data-open-mod="${m.id}">Abrir Caderno</button>
          ${m.type === "regular" ? `<button class="btn btn-ghost btn-sm" data-grade-mod="${m.id}">${grade != null ? "Alterar nota" : "Registrar nota"}</button>` : ""}
        </div>
      </div>
    `;
  }

  function renderCurriculum() {
    const today = todayISO();
    const activeMods = [];
    const doneMods = [];
    const futureMods = [];

    COURSE.modules.forEach((m) => {
      const prog = getModuleProgress(m);
      const released = !m.releaseDate || m.releaseDate <= today;
      if (prog.done === prog.total && prog.total > 0) doneMods.push(m);
      else if (released) activeMods.push(m);
      else futureMods.push(m);
    });

    const overallPct = Math.round((doneMods.length / COURSE.modules.length) * 100);
    document.getElementById("mba-overall-label").textContent = `${doneMods.length} / ${COURSE.modules.length} módulos concluídos (${overallPct}%)`;
    document.getElementById("mba-overall-bar").style.width = `${overallPct}%`;

    const container = document.getElementById("curriculum-list");
    let html = "";

    if (activeMods.length > 0) {
      html += `<div class="grade-group-title">Liberadas agora (${activeMods.length})</div>`;
      html += activeMods.map((m, idx) => renderModuleCard(m, today, idx === 0)).join("");
    }

    if (doneMods.length > 0) {
      html += `
        <details class="grade-collapse mt-8">
          <summary><span>Concluídas (${doneMods.length})</span><span class="pill pill-ok">OK</span></summary>
          <div class="stack mt-12">${doneMods.map((m) => renderModuleCard(m, today, false)).join("")}</div>
        </details>
      `;
    }

    if (futureMods.length > 0) {
      html += `
        <details class="grade-collapse mt-8">
          <summary><span>Próximas disciplinas — 2027 (${futureMods.length})</span><span class="muted small">Expandir</span></summary>
          <div class="stack mt-12">${futureMods.map((m) => renderModuleCard(m, today, false)).join("")}</div>
        </details>
      `;
    }

    container.innerHTML = html;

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
        if (isNaN(val) || val < 0 || val > 10) { showToast("Nota inválida."); return; }
        state.examGrades[m.id] = val;
        await persistState();
        renderCurriculum();
        showToast(`Nota ${val.toFixed(1)} salva.`);
      };
    });
  }

  // ---------- Sincronização de Cores (Dock rápido + Popover) ----------
  function selectColor(color) {
    mainInk.setColor(color);
    document.querySelectorAll("[data-color]").forEach((b) => {
      b.classList.toggle("active", b.dataset.color.toLowerCase() === color.toLowerCase());
    });
    if (mainInk.tool === "eraser") {
      mainInk.setTool("fountain");
      document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === "fountain"));
    }
  }

  // ---------- Inicialização ----------
  async function init() {
    hydrateIcons(document);
    await loadState();

    mainInk = new window.InkCanvas(document.getElementById("ink-canvas"), {
      width: 1240,
      height: 1680,
      onChange: scheduleInkSave
    });
    mainInk.setPenOnly(true);
    mainInk.setPaperTheme(state.paperTheme || "dark");
    document.getElementById("btn-paper-theme").textContent = mainInk.paperTheme === "dark" ? "Escuro" : "Claro";

    reviewInk = new window.InkCanvas(document.getElementById("review-ink-canvas"), { width: 1100, height: 600 });
    reviewInk.setPenOnly(true);
    reviewInk.setPaperTheme(state.paperTheme || "dark");

    document.querySelectorAll(".nav-btn").forEach((btn) => (btn.onclick = () => switchTab(btn.dataset.tab)));
    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.onclick = async () => {
        if (state.energyMode === btn.dataset.mode) return;
        state.energyMode = btn.dataset.mode;
        const hero = document.querySelector(".hero-plan");
        if (hero) {
          hero.style.transition = "opacity 0.16s ease, transform 0.18s ease";
          hero.style.opacity = "0.35";
          hero.style.transform = "translateY(4px)";
        }
        await persistState();
        setTimeout(() => {
          renderToday();
          if (hero) {
            hero.style.opacity = "1";
            hero.style.transform = "translateY(0)";
          }
        }, 110);
      };
    });
    document.getElementById("btn-add-block").onclick = () => addStudyBlock(1, "Bloco manual");

    // Caderno seletores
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

    // Paginação
    document.getElementById("btn-prev-page").onclick = async () => {
      if (state.activePageIndex > 0) { state.activePageIndex--; await loadCurrentInkPage(); }
    };
    document.getElementById("btn-next-page").onclick = async () => {
      const sKey = currentStageKey();
      const total = state.pageCounts[sKey] || 1;
      state.activePageIndex++;
      if (state.activePageIndex + 1 > total) { state.pageCounts[sKey] = state.activePageIndex + 1; await persistState(); }
      await loadCurrentInkPage();
    };

    // Popovers do Dock (Estilo, Papel, Voz, Exportar IA)
    const popups = {
      "btn-pop-style": "pop-style",
      "btn-pop-paper": "pop-paper",
      "btn-pop-voice": "pop-voice",
      "btn-pop-export": "pop-export"
    };
    Object.entries(popups).forEach(([btnId, popId]) => {
      document.getElementById(btnId).onclick = (e) => {
        e.stopPropagation();
        const target = document.getElementById(popId);
        const wasHidden = target.classList.contains("hidden");
        closeAllPopovers();
        if (wasHidden) {
          if (popId === "pop-export") {
            const info = buildExportData();
            document.getElementById("export-preview-text").textContent = `${info.title} · ${info.hasVoice ? "Inclui sua explicação falada." : "Folha manuscrita em PNG nítido (tinta invertida para leitura da IA)."}`;
          }
          target.classList.remove("hidden");
        }
      };
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".pop-anchor")) closeAllPopovers();
    });

    // Exportar IA (ações explícitas)
    document.getElementById("btn-export-both").onclick = async () => {
      const info = buildExportData();
      downloadCurrentPNG(info);
      await copyCurrentPrompt(info);
      closeAllPopovers();
      showToast("PNG baixado + prompt copiado.");
    };
    document.getElementById("btn-export-png-only").onclick = () => {
      downloadCurrentPNG(buildExportData());
      closeAllPopovers();
      showToast("PNG da folha baixado.");
    };
    document.getElementById("btn-export-prompt-only").onclick = async () => {
      await copyCurrentPrompt(buildExportData());
      closeAllPopovers();
      showToast("Prompt copiado.");
    };

    // Ferramentas S Pen
    document.querySelectorAll("[data-tool]").forEach((btn) => {
      btn.onclick = () => {
        closeAllPopovers();
        document.querySelectorAll("[data-tool]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        mainInk.setTool(btn.dataset.tool);
      };
    });
    document.querySelectorAll("[data-color]").forEach((btn) => {
      btn.onclick = () => selectColor(btn.dataset.color);
    });
    document.querySelectorAll("[data-size]").forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll("[data-size]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        mainInk.setSize(btn.dataset.size);
      };
    });

    document.getElementById("paper-style").onchange = (e) => mainInk.setPaperStyle(e.target.value);
    document.getElementById("btn-paper-theme").onclick = async (e) => {
      const nextTheme = mainInk.paperTheme === "dark" ? "paper" : "dark";
      state.paperTheme = nextTheme;
      mainInk.setPaperTheme(nextTheme);
      reviewInk.setPaperTheme(nextTheme);
      e.target.textContent = nextTheme === "dark" ? "Escuro" : "Claro";
      await persistState();
    };
    document.getElementById("toggle-pen-only").onchange = (e) => {
      mainInk.setPenOnly(e.target.checked);
      reviewInk.setPenOnly(e.target.checked);
      showToast(e.target.checked ? "Só S Pen ativado." : "Caneta e dedo ativados.");
    };
    document.getElementById("btn-zoom").onclick = (e) => {
      zoomLevel = zoomLevel === 1 ? 1.25 : zoomLevel === 1.25 ? 1.5 : 1;
      document.getElementById("ink-canvas").style.width = `${Math.round(zoomLevel * 100)}%`;
      e.target.textContent = `${Math.round(zoomLevel * 100)}%`;
    };

    // Tela Cheia Zen & Dock retrátil (funciona no modo normal e no Zen!)
    document.getElementById("btn-fullscreen").onclick = () => setZenMode(!zenMode);
    document.getElementById("btn-zen-exit").onclick = () => setZenMode(false);
    document.getElementById("btn-zen-toggle-dock").onclick = () => {
      closeAllPopovers();
      document.getElementById("ink-dock").classList.toggle("dock-hidden");
    };
    document.getElementById("btn-zen-insight").onclick = openInsightModal;

    // Timer
    const timerBtn = document.getElementById("btn-timer");
    timerBtn.onclick = toggleTimer;
    timerBtn.ondblclick = cycleTimerPreset;

    // Ações folha
    document.getElementById("btn-undo").onclick = () => mainInk.undo();
    document.getElementById("btn-redo").onclick = () => mainInk.redo();
    document.getElementById("btn-clear-page").onclick = () => { if (confirm("Limpar esta folha?")) mainInk.clear(); };
    document.getElementById("btn-complete-lesson").onclick = completeCurrentLesson;

    // Voz
    document.getElementById("btn-voice-toggle").onclick = toggleVoiceRecording;
    document.getElementById("btn-voice-clear").onclick = async () => {
      document.getElementById("voice-transcript").value = "";
      state.voiceNotes[`${state.activeModuleId}:${state.activeLessonId}`] = "";
      await persistState();
    };
    document.getElementById("voice-transcript").oninput = async (e) => {
      state.voiceNotes[`${state.activeModuleId}:${state.activeLessonId}`] = e.target.value;
      await persistState();
    };

    // Insights & Filtros
    document.getElementById("btn-quick-insight").onclick = openInsightModal;
    document.getElementById("btn-close-insight").onclick = () => document.getElementById("insight-modal").classList.add("hidden");
    document.getElementById("btn-save-insight").onclick = saveInsight;
    document.getElementById("btn-copy-insights-md").onclick = copyInsightsMarkdown;
    document.querySelectorAll("#insight-filters .filter-pill").forEach((pill) => {
      pill.onclick = () => {
        activeInsightFilter = pill.dataset.filter;
        renderInsights();
      };
    });

    // Revisões
    document.getElementById("btn-rev-good").onclick = () => finishReviewPractice("good");
    document.getElementById("btn-rev-partial").onclick = () => finishReviewPractice("partial");
    document.getElementById("btn-rev-forgot").onclick = () => finishReviewPractice("forgot");
    document.getElementById("btn-rev-clear").onclick = () => reviewInk.clear();

    // Backup JSON
    document.getElementById("btn-backup-json").onclick = async () => {
      const dump = await Storage.exportAll();
      const blob = new Blob([JSON.stringify(dump)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sinapse_backup_${todayISO()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Backup JSON baixado.");
    };
    document.getElementById("input-restore-json").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        await Storage.importAll(JSON.parse(await file.text()));
        await loadState();
        renderToday();
        showToast("Backup restaurado.");
      } catch (err) {
        showToast("Erro ao restaurar: " + err.message);
      }
    };

    // Atalhos teclado
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); mainInk.undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); mainInk.redo(); }
      if (e.key === "Escape") { closeAllPopovers(); if (zenMode) setZenMode(false); }
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    window.addEventListener("resize", () => {
      moveSlidingPill(".topnav", ".nav-btn.active");
      moveSlidingPill(".energy-segmented", ".seg-btn.selected");
      moveSlidingPill(".stage-pills", ".stage-tab.active");
    });

    renderToday();
    requestAnimationFrame(() => {
      moveSlidingPill(".topnav", ".nav-btn.active");
      moveSlidingPill(".energy-segmented", ".seg-btn.selected");
    });
  }

  window.addEventListener("DOMContentLoaded", init);
})();
