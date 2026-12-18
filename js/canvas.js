// Sinapse v2.0 — Motor de Escrita à Mão & Formas Premium para Galaxy Tab S9 FE (S Pen)
// Recursos: perfect-freehand (tinteiro/esferográfica/lápis), marca-texto por baixo da tinta,
// formas geométricas (linha/seta/retângulo/elipse), botão lateral S Pen = borracha instantânea,
// templates de Engenharia de Processos (Cornell, Ishikawa, PDCA/DMAIC, Matriz 2x2) e inversão inteligente de tinta.

(function () {
  const Freehand = window.SinapseFreehand;

  // Mapeamento inteligente de cores entre Modo Escuro <-> Papel Claro (estilo Saber Notes)
  const DARK_TO_LIGHT_MAP = {
    "#f8fafc": "#0f172a",
    "#e2e8f0": "#1e293b",
    "#60a5fa": "#1d4ed8",
    "#38bdf8": "#0369a1",
    "#34d399": "#047857",
    "#fbbf24": "#b45309",
    "#f87171": "#b91c1c",
    "#c084fc": "#7e22ce"
  };

  const LIGHT_TO_DARK_MAP = {
    "#0f172a": "#f8fafc",
    "#1e293b": "#f1f5f9",
    "#1d4ed8": "#60a5fa",
    "#0369a1": "#38bdf8",
    "#047857": "#34d399",
    "#b45309": "#fbbf24",
    "#b91c1c": "#f87171",
    "#7e22ce": "#c084fc"
  };

  function adaptColor(color, isDarkCanvas) {
    const c = (color || "#f8fafc").toLowerCase();
    if (isDarkCanvas) {
      return LIGHT_TO_DARK_MAP[c] || c;
    }
    return DARK_TO_LIGHT_MAP[c] || c;
  }

  class InkCanvas {
    constructor(canvasEl, options = {}) {
      this.canvas = canvasEl;
      this.ctx = canvasEl.getContext("2d");
      this.onChange = options.onChange || (() => {});

      this.logicalWidth = options.width || 1240;
      this.logicalHeight = options.height || 1680;

      this.strokes = [];
      this.redoStack = [];
      this.currentStroke = null;
      this.activePointerId = null;
      this.tempEraserActive = false;

      // Ferramentas: fountain | ballpoint | pencil | highlighter | line | arrow | rect | ellipse | eraser
      this.tool = "fountain";
      this.color = "#f8fafc";
      this.size = 3.2;
      this.penOnly = true;
      this.paperStyle = "dotted"; // dotted | lined | grid | blank | cornell | ishikawa | dmaic | matrix
      this.paperTheme = "dark"; // dark (padrão premium) | paper

      this._setupCanvas();
      this._bindEvents();
      this.render();
    }

    _setupCanvas() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.dpr = dpr;
      this.canvas.width = this.logicalWidth * dpr;
      this.canvas.height = this.logicalHeight * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    _getCoords(e) {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.logicalWidth / rect.width;
      const scaleY = this.logicalHeight / rect.height;
      const isPen = e.pointerType === "pen";
      return {
        x: Math.round((e.clientX - rect.left) * scaleX * 10) / 10,
        y: Math.round((e.clientY - rect.top) * scaleY * 10) / 10,
        p: isPen && e.pressure > 0 ? Math.round(e.pressure * 100) / 100 : 0.5,
        realP: isPen && e.pressure > 0
      };
    }

    _shouldAcceptPointer(e) {
      if (e.pointerType === "mouse" && e.button !== 0) return false;
      if (this.penOnly && e.pointerType === "touch") return false;
      return true;
    }

    _isSPenEraserButton(e) {
      // No Galaxy Tab S9 FE / Android Chrome, segurar o botão lateral da S Pen envia buttons=32 (eraser) ou button=5
      return e.pointerType === "pen" && (e.buttons === 32 || e.button === 5 || e.buttons === 2);
    }

    _isShapeTool(tool) {
      return tool === "line" || tool === "arrow" || tool === "rect" || tool === "ellipse";
    }

    _bindEvents() {
      // Impede menu de contexto ao segurar botão lateral da S Pen
      this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

      this.canvas.addEventListener("pointerdown", (e) => {
        if (!this._shouldAcceptPointer(e)) return;
        e.preventDefault();
        this.activePointerId = e.pointerId;
        this.canvas.setPointerCapture(e.pointerId);

        const pt = this._getCoords(e);
        this.tempEraserActive = this._isSPenEraserButton(e);

        if (this.tool === "eraser" || this.tempEraserActive) {
          this._eraseAt(pt.x, pt.y);
          return;
        }

        if (this._isShapeTool(this.tool)) {
          this.currentStroke = {
            kind: "shape",
            tool: this.tool,
            color: this.color,
            size: this.size,
            x1: pt.x,
            y1: pt.y,
            x2: pt.x,
            y2: pt.y
          };
        } else {
          this.currentStroke = {
            kind: "freehand",
            tool: this.tool,
            color: this.color,
            size: this.tool === "highlighter" ? Math.max(20, this.size * 6) : this.size,
            simulatePressure: !pt.realP,
            points: [{ x: pt.x, y: pt.y, p: pt.p }]
          };
        }
        this.redoStack = [];
        this.render();
      });

      this.canvas.addEventListener("pointermove", (e) => {
        if (this.activePointerId !== e.pointerId) return;
        e.preventDefault();

        const coalesced = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        for (const ev of coalesced) {
          const pt = this._getCoords(ev);
          if (this.tool === "eraser" || this.tempEraserActive || this._isSPenEraserButton(ev)) {
            this._eraseAt(pt.x, pt.y);
            continue;
          }
          if (!this.currentStroke) continue;

          if (this.currentStroke.kind === "shape") {
            this.currentStroke.x2 = pt.x;
            this.currentStroke.y2 = pt.y;
          } else {
            const prev = this.currentStroke.points[this.currentStroke.points.length - 1];
            const dx = pt.x - prev.x;
            const dy = pt.y - prev.y;
            if (dx * dx + dy * dy >= 1.5) {
              this.currentStroke.points.push({ x: pt.x, y: pt.y, p: pt.p });
            }
          }
        }
        this.render();
      });

      const finishStroke = (e) => {
        if (this.activePointerId !== e.pointerId) return;
        this.activePointerId = null;
        this.tempEraserActive = false;
        if (this.currentStroke) {
          const valid =
            this.currentStroke.kind === "shape"
              ? Math.hypot(this.currentStroke.x2 - this.currentStroke.x1, this.currentStroke.y2 - this.currentStroke.y1) > 4
              : this.currentStroke.points.length > 0;
          if (valid) {
            this.strokes.push(this.currentStroke);
            this.onChange(this.getData());
          }
          this.currentStroke = null;
          this.render();
        }
      };

      this.canvas.addEventListener("pointerup", finishStroke);
      this.canvas.addEventListener("pointercancel", finishStroke);
    }

    _distToSegment(px, py, x1, y1, x2, y2) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      if (lenSq === 0) return Math.hypot(px - x1, py - y1);
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }

    _eraseAt(x, y) {
      const radius = 24;
      const radiusSq = radius * radius;
      const before = this.strokes.length;
      this.strokes = this.strokes.filter((s) => {
        if (s.kind === "shape") {
          if (s.tool === "line" || s.tool === "arrow") {
            return this._distToSegment(x, y, s.x1, s.y1, s.x2, s.y2) > radius;
          }
          const minX = Math.min(s.x1, s.x2) - radius;
          const maxX = Math.max(s.x1, s.x2) + radius;
          const minY = Math.min(s.y1, s.y2) - radius;
          const maxY = Math.max(s.y1, s.y2) + radius;
          if (x < minX || x > maxX || y < minY || y > maxY) return true;
          // Perto das bordas da forma
          const nearLeft = Math.abs(x - Math.min(s.x1, s.x2)) < radius;
          const nearRight = Math.abs(x - Math.max(s.x1, s.x2)) < radius;
          const nearTop = Math.abs(y - Math.min(s.y1, s.y2)) < radius;
          const nearBot = Math.abs(y - Math.max(s.y1, s.y2)) < radius;
          return !(nearLeft || nearRight || nearTop || nearBot);
        }
        for (let i = 0; i < s.points.length; i++) {
          const dx = s.points[i].x - x;
          const dy = s.points[i].y - y;
          if (dx * dx + dy * dy <= radiusSq) return false;
        }
        return true;
      });
      if (this.strokes.length !== before) {
        this.render();
        this.onChange(this.getData());
      }
    }

    _drawBackground(ctx, isDark) {
      const W = this.logicalWidth;
      const H = this.logicalHeight;
      ctx.fillStyle = isDark ? "#0d1117" : "#fdfcf8";
      ctx.fillRect(0, 0, W, H);

      if (this.paperStyle === "blank") return;

      const lineColor = isDark ? "rgba(148, 163, 184, 0.13)" : "rgba(100, 116, 139, 0.18)";
      const strongLine = isDark ? "rgba(148, 163, 184, 0.30)" : "rgba(71, 85, 105, 0.35)";
      const labelColor = isDark ? "rgba(148, 163, 184, 0.45)" : "rgba(71, 85, 105, 0.55)";
      const dotColor = isDark ? "rgba(148, 163, 184, 0.24)" : "rgba(100, 116, 139, 0.30)";
      const step = 38;

      if (this.paperStyle === "dotted") {
        ctx.fillStyle = dotColor;
        for (let y = step; y < H; y += step) {
          for (let x = step; x < W; x += step) {
            ctx.fillRect(x - 1, y - 1, 2.2, 2.2);
          }
        }
      } else if (this.paperStyle === "lined") {
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let y = 76; y < H; y += step) {
          ctx.moveTo(40, y);
          ctx.lineTo(W - 40, y);
        }
        ctx.stroke();
        ctx.strokeStyle = isDark ? "rgba(248, 113, 113, 0.22)" : "rgba(239, 68, 68, 0.20)";
        ctx.beginPath();
        ctx.moveTo(96, 0);
        ctx.lineTo(96, H);
        ctx.stroke();
      } else if (this.paperStyle === "grid") {
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let y = step; y < H; y += step) {
          ctx.moveTo(0, y);
          ctx.lineTo(W, y);
        }
        for (let x = step; x < W; x += step) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, H);
        }
        ctx.stroke();
      } else if (this.paperStyle === "cornell") {
        // Template Método Cornell (Perguntas | Esquema | Síntese)
        ctx.fillStyle = dotColor;
        for (let y = step; y < H; y += step) {
          for (let x = step; x < W; x += step) {
            ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
          }
        }
        ctx.strokeStyle = strongLine;
        ctx.lineWidth = 2;
        ctx.beginPath();
        // Cabeçalho
        ctx.moveTo(32, 110);
        ctx.lineTo(W - 32, 110);
        // Coluna esquerda (Perguntas / Ganchos)
        ctx.moveTo(340, 110);
        ctx.lineTo(340, H - 280);
        // Rodapé Síntese
        ctx.moveTo(32, H - 280);
        ctx.lineTo(W - 32, H - 280);
        ctx.stroke();

        ctx.fillStyle = labelColor;
        ctx.font = "600 17px system-ui, sans-serif";
        ctx.fillText("TÓPICO / DATA / CONCEITO CENTRAL", 44, 62);
        ctx.fillText("PERGUNTAS & GANCHOS (REVISÃO)", 44, 142);
        ctx.fillText("ESQUEMA ATIVO & FLUXOS", 364, 142);
        ctx.fillText("SÍNTESE AUTORAL (EXPLIQUE EM 3 LINHAS COMO SE FOSSE ENSINAR)", 44, H - 248);
      } else if (this.paperStyle === "ishikawa") {
        // Template Espinha de Peixe (Ishikawa 6M) posicionado no topo útil da folha
        const midY = 390;
        ctx.strokeStyle = strongLine;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        // Espinha central
        ctx.moveTo(64, midY);
        ctx.lineTo(W - 236, midY);
        // Cabeça do peixe (Problema / Efeito)
        ctx.strokeRect(W - 236, midY - 72, 196, 144);
        // 6 espinhas (3 cima, 3 baixo)
        const xs = [260, 540, 820];
        xs.forEach((x) => {
          ctx.moveTo(x - 105, midY - 230);
          ctx.lineTo(x, midY);
          ctx.moveTo(x - 105, midY + 230);
          ctx.lineTo(x, midY);
        });
        ctx.stroke();

        ctx.fillStyle = labelColor;
        ctx.font = "700 17px system-ui, sans-serif";
        const topLabels = ["MÉTODO", "MÃO DE OBRA", "MÁQUINA / SISTEMA"];
        const botLabels = ["MEDIÇÃO", "MEIO AMBIENTE", "MATERIAIS / INSUMOS"];
        xs.forEach((x, idx) => {
          ctx.fillText(topLabels[idx], x - 160, midY - 246);
          ctx.fillText(botLabels[idx], x - 160, midY + 258);
        });
        ctx.fillText("EFEITO /", W - 190, midY - 10);
        ctx.fillText("PROBLEMA", W - 196, midY + 18);

        // Área inferior limpa para 5 Porquês e Plano de Ação
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(48, 720);
        ctx.lineTo(W - 48, 720);
        ctx.stroke();
        ctx.fillText("CAUSA RAIZ (5 PORQUÊS) & PLANO DE AÇÃO", 56, 756);
      } else if (this.paperStyle === "dmaic") {
        // Template Quadro DMAIC / PDCA
        const pad = 40;
        const gap = 20;
        const colW = (W - pad * 2 - gap) / 2;
        const rowH = (H - pad * 2 - gap * 2) / 3;
        const boxes = [
          { x: pad, y: pad, w: colW, h: rowH, title: "D — DEFINIR (Problema, Escopo, Meta)" },
          { x: pad + colW + gap, y: pad, w: colW, h: rowH, title: "M — MEDIR (Linha de Base, KPIs, P75)" },
          { x: pad, y: pad + rowH + gap, w: colW, h: rowH, title: "A — ANALISAR (Causas Raiz, Gargalos)" },
          { x: pad + colW + gap, y: pad + rowH + gap, w: colW, h: rowH, title: "I — MELHORAR (Ações, Piloto, Fluxo)" },
          { x: pad, y: pad + (rowH + gap) * 2, w: W - pad * 2, h: rowH, title: "C — CONTROLAR (Padronização, POP/IT, Monitoramento)" }
        ];
        ctx.strokeStyle = strongLine;
        ctx.lineWidth = 2;
        ctx.fillStyle = labelColor;
        ctx.font = "700 17px system-ui, sans-serif";
        boxes.forEach((b) => {
          ctx.strokeRect(b.x, b.y, b.w, b.h);
          ctx.fillText(b.title, b.x + 16, b.y + 30);
        });
      } else if (this.paperStyle === "matrix") {
        // Template Matriz 2x2 (Impacto x Esforço)
        const cx = W / 2;
        const cy = H / 2;
        ctx.strokeStyle = strongLine;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(60, cy);
        ctx.lineTo(W - 60, cy);
        ctx.moveTo(cx, 80);
        ctx.lineTo(cx, H - 80);
        ctx.stroke();

        ctx.fillStyle = labelColor;
        ctx.font = "700 18px system-ui, sans-serif";
        ctx.fillText("ALTO IMPACTO · BAIXO ESFORÇO (FAZER AGORA)", 80, 115);
        ctx.fillText("ALTO IMPACTO · ALTO ESFORÇO (PROJETO)", cx + 28, 115);
        ctx.fillText("BAIXO IMPACTO · BAIXO ESFORÇO (DELEGAR/DEPOIS)", 80, cy + 36);
        ctx.fillText("BAIXO IMPACTO · ALTO ESFORÇO (ELIMINAR)", cx + 28, cy + 36);
      }
    }

    _drawShape(ctx, s, isDark) {
      const col = adaptColor(s.color, isDark);
      ctx.save();
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = Math.max(2, s.size);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (s.tool === "line" || s.tool === "arrow") {
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();

        if (s.tool === "arrow") {
          const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
          const headLen = Math.max(14, s.size * 4.2);
          ctx.beginPath();
          ctx.moveTo(s.x2, s.y2);
          ctx.lineTo(s.x2 - headLen * Math.cos(ang - Math.PI / 6), s.y2 - headLen * Math.sin(ang - Math.PI / 6));
          ctx.moveTo(s.x2, s.y2);
          ctx.lineTo(s.x2 - headLen * Math.cos(ang + Math.PI / 6), s.y2 - headLen * Math.sin(ang + Math.PI / 6));
          ctx.stroke();
        }
      } else if (s.tool === "rect") {
        ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
      } else if (s.tool === "ellipse") {
        const cx = (s.x1 + s.x2) / 2;
        const cy = (s.y1 + s.y2) / 2;
        const rx = Math.abs(s.x2 - s.x1) / 2;
        const ry = Math.abs(s.y2 - s.y1) / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawFreehand(ctx, s, isDark) {
      const pts = s.points;
      if (!pts || pts.length === 0) return;
      const col = adaptColor(s.color, isDark);

      ctx.save();
      if (s.tool === "highlighter") {
        ctx.globalAlpha = isDark ? 0.30 : 0.34;
        ctx.strokeStyle = col;
        ctx.lineWidth = s.size;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) / 2;
          const my = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        ctx.stroke();
        ctx.restore();
        return;
      }

      // Pincéis orgânicos com motor Freehand (Tinteiro, Esferográfica, Lápis)
      let thinning = 0.62;
      let streamline = 0.45;
      let alpha = 1;
      let sizeMult = 1.15;

      if (s.tool === "ballpoint" || s.tool === "pen") {
        thinning = 0.22;
        streamline = 0.35;
        sizeMult = 0.95;
      } else if (s.tool === "pencil") {
        thinning = 0.45;
        streamline = 0.25;
        alpha = 0.72;
        sizeMult = 1.05;
      }

      ctx.globalAlpha = alpha;
      ctx.fillStyle = col;
      const outline = Freehand.getStrokeOutline(pts, {
        size: s.size * sizeMult,
        thinning,
        smoothing: 0.5,
        streamline,
        simulatePressure: !!s.simulatePressure
      });
      Freehand.drawPolygonPath(ctx, outline);
      ctx.restore();
    }

    _renderAll(ctx, isDark) {
      this._drawBackground(ctx, isDark);

      const all = this.currentStroke ? [...this.strokes, this.currentStroke] : this.strokes;

      // Camada 1: Marca-textos SEMPRE por baixo da tinta (técnica do Saber Notes — nunca borra a escrita!)
      for (const s of all) {
        if (s.tool === "highlighter") this._drawFreehand(ctx, s, isDark);
      }
      // Camada 2: Traços de caneta e formas geométricas por cima
      for (const s of all) {
        if (s.tool === "highlighter") continue;
        if (s.kind === "shape") this._drawShape(ctx, s, isDark);
        else this._drawFreehand(ctx, s, isDark);
      }
    }

    render() {
      this.ctx.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
      this._renderAll(this.ctx, this.paperTheme === "dark");
    }

    setTool(tool) { this.tool = tool; }
    setColor(color) { this.color = color; }
    setSize(size) { this.size = Number(size) || 3.2; }
    setPenOnly(enabled) {
      this.penOnly = !!enabled;
      this.canvas.style.touchAction = this.penOnly ? "pan-y pinch-zoom" : "none";
    }
    setPaperStyle(style) { this.paperStyle = style; this.render(); }
    setPaperTheme(theme) { this.paperTheme = theme; this.render(); }

    undo() {
      if (this.strokes.length === 0) return;
      this.redoStack.push(this.strokes.pop());
      this.render();
      this.onChange(this.getData());
    }

    redo() {
      if (this.redoStack.length === 0) return;
      this.strokes.push(this.redoStack.pop());
      this.render();
      this.onChange(this.getData());
    }

    clear() {
      if (this.strokes.length === 0) return;
      this.redoStack = [];
      this.strokes = [];
      this.render();
      this.onChange(this.getData());
    }

    loadData(strokes) {
      this.strokes = Array.isArray(strokes) ? JSON.parse(JSON.stringify(strokes)) : [];
      this.redoStack = [];
      this.currentStroke = null;
      this.render();
    }

    getData() { return this.strokes; }

    // Exporta sempre com fundo claro e tinta invertida de alto contraste para leitura perfeita da IA
    exportPNG(headerTitle, headerSubtitle) {
      const out = document.createElement("canvas");
      const headerH = 92;
      out.width = this.logicalWidth;
      out.height = this.logicalHeight + headerH;
      const ctx = out.getContext("2d");

      ctx.fillStyle = "#0b1120";
      ctx.fillRect(0, 0, out.width, headerH);
      ctx.fillStyle = "#f8fafc";
      ctx.font = "bold 26px system-ui, -apple-system, sans-serif";
      ctx.fillText(headerTitle || "Sinapse — MBA PUCRS", 32, 40);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "18px system-ui, -apple-system, sans-serif";
      ctx.fillText(headerSubtitle || "", 32, 70);

      ctx.save();
      ctx.translate(0, headerH);
      this._renderAll(ctx, false);
      ctx.restore();

      return out.toDataURL("image/png");
    }
  }

  window.InkCanvas = InkCanvas;
})();
