// Sinapse v2.0 — Motor de traço orgânico sensível à pressão (inspirado em perfect-freehand, MIT)
// Gera polígonos suaves de contorno para S Pen (Tinteiro, Esferográfica, Lápis) 100% offline.

(function () {
  function dist(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function unitVector(a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  }

  function perp(v) {
    return [-v[1], v[0]];
  }

  /**
   * Recebe array de pontos [{x, y, p}] e retorna polígono fechado [[x,y], ...]
   */
  function getStrokeOutline(points, options = {}) {
    const size = options.size || 4;
    const thinning = options.thinning !== undefined ? options.thinning : 0.6;
    const smoothing = options.smoothing !== undefined ? options.smoothing : 0.5;
    const streamline = options.streamline !== undefined ? options.streamline : 0.45;
    const simulatePressure = !!options.simulatePressure;

    if (!points || points.length === 0) return [];

    // 1. Streamline (suavização exponencial de entrada)
    const pts = [];
    let prev = [points[0].x, points[0].y, points[0].p || 0.5];
    pts.push(prev);

    for (let i = 1; i < points.length; i++) {
      const curr = points[i];
      const t = 1 - streamline * 0.7;
      const nx = lerp(prev[0], curr.x, t);
      const ny = lerp(prev[1], curr.y, t);
      const d = Math.hypot(nx - prev[0], ny - prev[1]);
      if (d < 0.8 && i < points.length - 1) continue;

      let np = curr.p !== undefined ? curr.p : 0.5;
      if (simulatePressure) {
        const sp = Math.min(1, d / (size * 2.2));
        np = lerp(prev[2], Math.max(0.18, 1 - sp * 0.65), 0.35);
      } else {
        np = lerp(prev[2], np, 0.5);
      }

      prev = [nx, ny, np];
      pts.push(prev);
    }

    // Ponto único -> círculo
    if (pts.length === 1) {
      const r = Math.max(1.2, (size * (0.5 + pts[0][2] * 0.5)) / 2);
      const circle = [];
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        circle.push([pts[0][0] + Math.cos(ang) * r, pts[0][1] + Math.sin(ang) * r]);
      }
      return circle;
    }

    // 2. Calcula largura por ponto e bordas esquerda/direita
    const left = [];
    const right = [];
    const total = pts.length;

    for (let i = 0; i < total; i++) {
      const curr = pts[i];
      const next = i < total - 1 ? pts[i + 1] : pts[i];
      const prevPt = i > 0 ? pts[i - 1] : pts[i];

      const v1 = i > 0 ? unitVector(prevPt, curr) : unitVector(curr, next);
      const v2 = i < total - 1 ? unitVector(curr, next) : v1;
      const avg = [v1[0] + v2[0], v1[1] + v2[1]];
      const avgLen = Math.hypot(avg[0], avg[1]) || 1;
      const dir = [avg[0] / avgLen, avg[1] / avgLen];
      const n = perp(dir);

      // Taper suave nas pontas (início e fim do traço)
      let taper = 1;
      if (i < 2) taper = 0.55 + i * 0.22;
      if (i > total - 3) taper = Math.min(taper, 0.45 + (total - 1 - i) * 0.25);

      const pressureFactor = 1 - thinning + thinning * (curr[2] * 1.45);
      const radius = Math.max(0.7, (size * pressureFactor * taper) / 2);

      // Smoothing leve
      const ox = n[0] * radius * (1 + smoothing * 0.05);
      const oy = n[1] * radius * (1 + smoothing * 0.05);

      left.push([curr[0] - ox, curr[1] - oy]);
      right.push([curr[0] + ox, curr[1] + oy]);
    }

    // 3. Fecha polígono (esquerda + cap final + direita invertida + cap inicial)
    const endCap = [];
    const last = pts[total - 1];
    const lastLeft = left[left.length - 1];
    const lastRight = right[right.length - 1];
    const endR = dist(lastLeft, lastRight) / 2;
    const endDir = unitVector(pts[total - 2], last);
    endCap.push([last[0] + endDir[0] * endR * 0.85, last[1] + endDir[1] * endR * 0.85]);

    const startCap = [];
    const first = pts[0];
    const startR = dist(left[0], right[0]) / 2;
    const startDir = unitVector(pts[1], first);
    startCap.push([first[0] + startDir[0] * startR * 0.75, first[1] + startDir[1] * startR * 0.75]);

    return [...left, ...endCap, ...right.reverse(), ...startCap];
  }

  function drawPolygonPath(ctx, outline) {
    if (!outline || outline.length < 3) return;
    ctx.beginPath();
    const len = outline.length;
    ctx.moveTo(outline[0][0], outline[0][1]);
    for (let i = 1; i < len; i++) {
      const p0 = outline[i];
      const p1 = outline[(i + 1) % len];
      const midX = (p0[0] + p1[0]) / 2;
      const midY = (p0[1] + p1[1]) / 2;
      ctx.quadraticCurveTo(p0[0], p0[1], midX, midY);
    }
    ctx.closePath();
    ctx.fill();
  }

  window.SinapseFreehand = {
    getStrokeOutline,
    drawPolygonPath
  };
})();
