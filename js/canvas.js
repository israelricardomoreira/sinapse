// Sinapse v1.0 — Motor de Escrita à Mão otimizado para Samsung Galaxy Tab S9 FE (S Pen)
// Suporta Pointer Events com rejeição de palma (pen-only por padrão), pressão, traço suave e exportação PNG.

(function () {
  class InkCanvas {
    constructor(canvasEl, options = {}) {
      this.canvas = canvasEl;
      this.ctx = canvasEl.getContext("2d");
      this.onChange = options.onChange || (() => {});

      // Dimensão lógica fixa de folha A4/tablet confortável em alta resolução
      this.logicalWidth = options.width || 1200;
      this.logicalHeight = options.height || 1600;

      this.strokes = [];
      this.redoStack = [];
      this.currentStroke = null;
      this.activePointerId = null;

      // Ferramentas
      this.tool = "pen"; // pen | highlighter | eraser
      this.color = "#1e293b";
      this.size = 2.6;
      this.penOnly = true; // Rejeição de palma nativa no S9 FE
      this.paperStyle = "dotted"; // dotted | lined | grid | blank
      this.paperTheme = "paper"; // paper (claro/creme) | dark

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
      return {
        x: Math.round((e.clientX - rect.left) * scaleX * 10) / 10,
        y: Math.round((e.clientY - rect.top) * scaleY * 10) / 10,
        p: e.pointerType === "pen" && e.pressure > 0 ? Math.round(e.pressure * 100) / 100 : 0.5
      };
    }

    _shouldAcceptPointer(e) {
      if (e.button !== 0 && e.pointerType === "mouse") return false;
      if (this.penOnly && e.pointerType === "touch") return false;
      return true;
    }

    _bindEvents() {
      this.canvas.addEventListener("pointerdown", (e) => {
        if (!this._shouldAcceptPointer(e)) return;
        e.preventDefault();
        this.activePointerId = e.pointerId;
        this.canvas.setPointerCapture(e.pointerId);

        const pt = this._getCoords(e);
        if (this.tool === "eraser") {
          this._eraseAt(pt.x, pt.y);
          return;
        }

        this.currentStroke = {
          tool: this.tool,
          color: this.color,
          size: this.tool === "highlighter" ? 18 : this.size,
          points: [pt]
        };
        this.redoStack = [];
        this.render();
      });

      this.canvas.addEventListener("pointermove", (e) => {
        if (this.activePointerId !== e.pointerId) return;
        e.preventDefault();

        const coalesced = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        for (const ev of coalesced) {
          const pt = this._getCoords(ev);
          if (this.tool === "eraser") {
            this._eraseAt(pt.x, pt.y);
            continue;
          }
          if (!this.currentStroke) continue;
          const prev = this.currentStroke.points[this.currentStroke.points.length - 1];
          const dx = pt.x - prev.x;
          const dy = pt.y - prev.y;
          if (dx * dx + dy * dy >= 1.8) {
            this.currentStroke.points.push(pt);
          }
        }
        this.render();
      });

      const finishStroke = (e) => {
        if (this.activePointerId !== e.pointerId) return;
        this.activePointerId = null;
        if (this.currentStroke && this.currentStroke.points.length > 0) {
          this.strokes.push(this.currentStroke);
          this.currentStroke = null;
          this.render();
          this.onChange(this.getData());
        }
      };

      this.canvas.addEventListener("pointerup", finishStroke);
      this.canvas.addEventListener("pointercancel", finishStroke);
    }

    _eraseAt(x, y) {
      const radiusSq = 22 * 22;
      const before = this.strokes.length;
      this.strokes = this.strokes.filter((stroke) => {
        for (let i = 0; i < stroke.points.length; i++) {
          const dx = stroke.points[i].x - x;
          const dy = stroke.points[i].y - y;
          if (dx * dx + dy * dy <= radiusSq) return false;
        }
        return true;
      });
      if (this.strokes.length !== before) {
        this.render();
        this.onChange(this.getData());
      }
    }

    _drawBackground(ctx, forceLight = false) {
      const isDark = !forceLight && this.paperTheme === "dark";
      ctx.fillStyle = isDark ? "#131926" : "#fcfbf7";
      ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);

      if (this.paperStyle === "blank") return;

      const lineColor = isDark ? "rgba(148, 163, 184, 0.14)" : "rgba(100, 116, 139, 0.18)";
      const dotColor = isDark ? "rgba(148, 163, 184, 0.25)" : "rgba(100, 116, 139, 0.30)";
      const step = 38;

      if (this.paperStyle === "lined") {
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let y = 76; y < this.logicalHeight; y += step) {
          ctx.moveTo(40, y);
          ctx.lineTo(this.logicalWidth - 40, y);
        }
        ctx.stroke();
        // Margem discreta
        ctx.strokeStyle = isDark ? "rgba(248, 113, 113, 0.22)" : "rgba(239, 68, 68, 0.20)";
        ctx.beginPath();
        ctx.moveTo(96, 0);
        ctx.lineTo(96, this.logicalHeight);
        ctx.stroke();
      } else if (this.paperStyle === "grid") {
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let y = step; y < this.logicalHeight; y += step) {
          ctx.moveTo(0, y);
          ctx.lineTo(this.logicalWidth, y);
        }
        for (let x = step; x < this.logicalWidth; x += step) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, this.logicalHeight);
        }
        ctx.stroke();
      } else if (this.paperStyle === "dotted") {
        ctx.fillStyle = dotColor;
        for (let y = step; y < this.logicalHeight; y += step) {
          for (let x = step; x < this.logicalWidth; x += step) {
            ctx.fillRect(x - 1, y - 1, 2.2, 2.2);
          }
        }
      }
    }

    _drawStroke(ctx, stroke, forceLight = false) {
      const pts = stroke.points;
      if (!pts || pts.length === 0) return;

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      let strokeColor = stroke.color;
      if (forceLight && strokeColor === "#f8fafc") {
        strokeColor = "#0f172a";
      }

      if (stroke.tool === "highlighter") {
        ctx.globalAlpha = 0.28;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = stroke.size;
      } else {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = strokeColor;
      }

      if (pts.length === 1) {
        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, Math.max(1.2, stroke.size * 0.6), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      if (stroke.tool === "highlighter") {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const midX = (pts[i].x + pts[i + 1].x) / 2;
          const midY = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
        }
        ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        ctx.stroke();
        ctx.restore();
        return;
      }

      // Caneta com variação suave de pressão por segmento
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const pressure = ((p0.p || 0.5) + (p1.p || 0.5)) / 2;
        ctx.lineWidth = Math.max(1.1, stroke.size * (0.65 + pressure * 0.95));
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    render() {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
      this._drawBackground(ctx, false);
      for (const s of this.strokes) {
        this._drawStroke(ctx, s, false);
      }
      if (this.currentStroke) {
        this._drawStroke(ctx, this.currentStroke, false);
      }
    }

    setTool(tool) {
      this.tool = tool;
    }

    setColor(color) {
      this.color = color;
    }

    setSize(size) {
      this.size = Number(size) || 2.6;
    }

    setPenOnly(enabled) {
      this.penOnly = !!enabled;
      // Quando penOnly=true, touch-action: pan-y pinch-zoom permite rolar/zoom com o dedo sem riscar!
      this.canvas.style.touchAction = this.penOnly ? "pan-y pinch-zoom" : "none";
    }

    setPaperStyle(style) {
      this.paperStyle = style;
      this.render();
    }

    setPaperTheme(theme) {
      this.paperTheme = theme;
      this.render();
    }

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

    getData() {
      return this.strokes;
    }

    exportPNG(headerTitle, headerSubtitle) {
      const out = document.createElement("canvas");
      const headerH = 88;
      out.width = this.logicalWidth;
      out.height = this.logicalHeight + headerH;
      const ctx = out.getContext("2d");

      // Cabeçalho limpo para leitura da IA / arquivamento
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, out.width, headerH);
      ctx.fillStyle = "#f8fafc";
      ctx.font = "bold 26px system-ui, -apple-system, sans-serif";
      ctx.fillText(headerTitle || "Sinapse — MBA PUCRS", 32, 38);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "18px system-ui, -apple-system, sans-serif";
      ctx.fillText(headerSubtitle || "", 32, 68);

      ctx.save();
      ctx.translate(0, headerH);
      this._drawBackground(ctx, true);
      for (const s of this.strokes) {
        this._drawStroke(ctx, s, true);
      }
      ctx.restore();

      return out.toDataURL("image/png");
    }
  }

  window.InkCanvas = InkCanvas;
})();
