/* 互动面板的示意预览：用示例立绘摆出 N 个座位，按当前参数演示「谁在说话、其余怎么退后」。
 * 位移、透明、变暗、模糊全部取自舞台同一条公式 MW.FrameLayout.ivState；座位锚点、朝向和
 * 发言权交接的状态迁移与内核 interactive.rs 保持一致，所以预览里看到的就是正式演出的样子。 */
(function (MW) {
  'use strict';
  const W = 1920, H = 1080, MID = 960;
  const CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  // 工程里一个角色都没有时的示例立绘（程序内置的四张）。
  const SAMPLES = ['liu-normal', 'cui-normal', 'liu-angry', 'cui-cold'];
  const PERIOD = 84; // 每隔多少帧换一个人说话，约 2.8 秒
  const images = new Map();

  // 与内核 interactive.rs::seat_coords 严格同源：线性 / 弧形 / 双排交错 / 三阶扇形。
  function seatCoords(layout, seat, n, major) {
    const mirror = (x, a, b) => (major === 'right' ? a + b - x : x);
    const lerp = (a, b, i, cnt) => a + (b - a) * (cnt <= 1 ? 0.5 : i / (cnt - 1));
    let eff = layout || 'linear';
    if (eff === 'court' && n <= 4) eff = 'arc';
    if (eff === 'two_row' && n <= 3) eff = 'arc';
    if (eff === 'arc' && n > 2) {
      const a = 220, b = 1700, t = seat / (n - 1), u = 2 * t - 1, d = Math.max(0, 1 - u * u);
      return { x: mirror(a + (b - a) * t, a, b), yOff: -34 * d, scale: Math.max(0.72, 1 - 0.08 * d) };
    }
    if (eff === 'two_row') {
      const front = Math.ceil(n / 2), back = n - front;
      if (seat < front) return { x: mirror(lerp(260, 1660, seat, front), 260, 1660), yOff: 0, scale: 0.98 };
      return { x: mirror(lerp(340, 1580, seat - front, back), 340, 1580), yOff: -85, scale: 0.82 };
    }
    if (eff === 'court') {
      const r0 = Math.max(2, Math.floor(n / 3)), r2 = Math.max(1, Math.floor(n / 3)), r1 = Math.max(0, n - r0 - r2);
      if (seat < r0) return { x: mirror(lerp(240, 1680, seat, r0), 240, 1680), yOff: 0, scale: 0.98 };
      if (seat < r0 + r1) return { x: mirror(lerp(320, 1600, seat - r0, r1), 320, 1600), yOff: -65, scale: 0.86 };
      return { x: mirror(lerp(400, 1520, seat - r0 - r1, r2), 400, 1520), yOff: -125, scale: 0.74 };
    }
    const x = 460 + 1000 * (n <= 1 ? 0 : seat / (n - 1));
    return { x: major === 'right' ? 1920 - x : x, yOff: 0, scale: 1 };
  }
  function anchor(seat, n, major) {
    return seatCoords('linear', seat, n, major).x;
  }
  function sign(seat, n, major) {
    let t = n <= 1 ? 0.5 : seat / (n - 1);
    if (major === 'right') t = 1 - t;
    return Math.abs(t - 0.5) < 1e-9 ? 0 : t < 0.5 ? -1 : 1;
  }
  // 优先用工程里角色的默认立绘，不够时用内置示例补齐。
  function portraits(count) {
    const summary = MW.S?.summary || {};
    const mine = (summary.characters || [])
      .map((c) => c.portraits?.default || c.portraits?.[c.subtype] || summary.mediaAssets?.[c.animation])
      .filter((k) => k && k !== 'NA');
    const unique = mine.filter((k, i) => mine.indexOf(k) === i);
    return Array.from({ length: count }, (_, i) => unique[i] || SAMPLES[i % SAMPLES.length]);
  }
  function image(key, redraw) {
    let rec = images.get(key);
    if (!rec) {
      const img = new Image();
      rec = { img, ready: false };
      img.onload = () => { rec.ready = true; redraw(); };
      img.onerror = () => { rec.failed = true; };
      img.src = MW.assetURL(key.replace(/^char:/, ''));
      images.set(key, rec);
    }
    return rec;
  }

  function create(canvas, spec) {
    const host = !!spec.host, count = Math.max(1, spec.seats || 2);
    const keys = spec.portraits||portraits(count), fps = () => MW.S?.tl?.fps || 30;
    let params = {}, speaker = 0, epoch = 0, time = 0, last = 0, raf = 0, running = false;
    const state = keys.map((portrait, i) => ({
      portrait, role: i === 0 ? 'active' : 'inactive', wasActive: false,
      stateStart: 0, stateDur: 0, enterStart: 0, enterDur: 15, exitStart: 0, exitDur: 0,
    }));
    const major = () => (params.major === 'right' ? 'right' : 'left');
    const num = (key, fallback) => (Number.isFinite(+params[key]) ? +params[key] : fallback);

    function meta(i) {
      const s = state[i], sg = sign(i, count, major());
      const sc = seatCoords(params.layout || 'linear', i, count, major());
      return {
        role: s.role, wasActive: s.wasActive, weaken: params.weaken || 'dim', weakenRate: num('rate', 65),
        backDx: sg * num('back', 45), downDy: num('down', 30),
        enterStart: s.enterStart, enterDur: s.enterDur, enterDx: sg * num('dist', 64),
        stateStart: s.stateStart, stateDur: s.stateDur,
        exitStart: s.exitStart, exitDur: s.exitDur, exitDx: sg * num('dist', 64), seatScale: sc.scale, switches: [],
      };
    }
    // 换人说话：状态迁移与内核 seat_speaker 一致（退场式弱化时先滑出，再开口时重新滑入）。
    function handOver(next, t) {
      const dur = num('dur', 15), inDur = num('in_dur', 15), outDur = num('out_dur', 15);
      state.forEach((s, i) => {
        if (i === next) {
          const wasActive = s.role === 'active', wasOut = s.role === 'exiting';
          if (wasOut) { s.enterStart = t; s.enterDur = inDur; }
          s.role = 'active';
          if (!wasActive) { s.stateStart = t; s.stateDur = dur; } else s.stateDur = 0;
          s.wasActive = !wasOut && s.wasActive;
          s.exitStart = 0; s.exitDur = 0;
        } else if (s.role === 'active') {
          if (params.weaken === 'exit') { s.role = 'exiting'; s.exitStart = t; s.exitDur = Math.max(1, outDur); }
          else { s.role = 'inactive'; s.wasActive = true; s.stateStart = t; s.stateDur = dur; }
        }
      });
      speaker = next;
    }

    function paint(g) {
      const grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#1f2a37');
      grad.addColorStop(1, '#0d1117');
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(237,231,218,.06)';
      g.fillRect(0, H - 150, W, 150);
      g.strokeStyle = 'rgba(237,231,218,.14)';
      g.setLineDash([10, 12]);
      g.beginPath();
      g.moveTo(MID, 0);
      g.lineTo(MID, H);
      g.stroke();
      g.setLineDash([]);
    }
    function drawSeat(g, i, t) {
      const sc = seatCoords(params.layout || 'linear', i, count, major());
      const sp = { portrait: keys[i], x: sc.x, interactive: meta(i) };
      const st = MW.FrameLayout.ivState(sp, t);
      const name = spec.labels?.[i] || (host ? (i === 0 ? '主角' : '来客') : '座位' + (i + 1));
      const x = sp.x + st.dx, y = H + sc.yOff + st.dy;
      if (keys[i] && st.alphaMul > 0.01) {
        const rec = image(keys[i], draw), img = rec.ready ? rec.img : null;
        const scale = st.scale || sc.scale || 1;
        const h = 860 * scale, w = img ? img.naturalWidth * h / img.naturalHeight : 360 * scale;
        g.save();
        g.globalAlpha = st.alphaMul;
        g.filter = `brightness(${st.dim})${st.blur > 0.2 ? ` blur(${st.blur}px)` : ''}`;
        if (img) g.drawImage(img, x - w / 2, y - h, w, h);
        else {
          // 没有立绘时也要让用户看得出“这里有一个角色”，避免十人预览变成一排灰块。
          const hue = (i * 47 + 205) % 360;
          const body = `hsla(${hue}, 35%, 62%, .20)`;
          const edge = `hsla(${hue}, 55%, 78%, .34)`;
          g.fillStyle = body;
          g.strokeStyle = edge;
          g.lineWidth = 5;
          g.beginPath();
          g.roundRect(x - w / 2 + 28, y - h + 90, w - 56, h - 100, 26);
          g.fill();
          g.stroke();
          g.fillStyle = edge;
          g.beginPath();
          g.arc(x, y - h + 190, Math.max(34, w * .16), 0, Math.PI * 2);
          g.fill();
          g.beginPath();
          g.roundRect(x - w * .19, y - h + 275, w * .38, h * .34, w * .14);
          g.fill();
        }
        g.restore();
      }
      // 标签按席位数自动收窄，并跟随前后排错开，十人预览时不会全部挤在同一条线上。
      const labelScale = count >= 9 ? .72 : count >= 7 ? .84 : 1;
      const labelWidth = Math.max(96, Math.min(220, 290 * labelScale));
      const labelY = H - 42 + sc.yOff * .42;
      const labelFont = Math.round(30 * labelScale);
      const active = i === speaker;
      const fullLabel = active ? `${name} · 说话` : name;
      g.save();
      g.globalAlpha = Math.max(0.34, Math.min(1, st.alphaMul));
      g.font = `600 ${labelFont}px "PingFang SC","Microsoft YaHei",sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      let label = fullLabel;
      while (label.length > 2 && g.measureText(label + '…').width > labelWidth - 24) label = label.slice(0, -1);
      if (label !== fullLabel) label += '…';
      const labelHeight = Math.max(34, labelFont + 14);
      g.fillStyle = active ? 'rgba(87, 67, 24, .90)' : 'rgba(20, 27, 36, .82)';
      g.strokeStyle = active ? 'rgba(255, 224, 138, .78)' : 'rgba(237, 231, 218, .16)';
      g.lineWidth = active ? 2 : 1;
      g.beginPath();
      g.roundRect(sp.x - labelWidth / 2, labelY - labelHeight / 2, labelWidth, labelHeight, labelHeight / 2);
      g.fill();
      g.stroke();
      g.fillStyle = active ? '#ffe08a' : 'rgba(237,231,218,.72)';
      g.fillText(label, sp.x, labelY);
      g.restore();
    }
    function draw(t) {
      const g = canvas.getContext('2d');
      if (!g) return;
      const k = canvas.width / W;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.save();
      g.scale(k, k);
      paint(g);
      // 说话的人最后画，站在最前面；同为未发言时前排压后排。
      const rowOrder = (i) => {
        const sc = seatCoords(params.layout || 'linear', i, count, major());
        return (i === speaker ? 1000 : 0) + Math.round(sc.yOff);
      };
      for (const i of state.map((_, i) => i).sort((a, b) => rowOrder(a) - rowOrder(b))) drawSeat(g, i, t);
      g.restore();
    }
    let step=0;
    function frame(now) {
      if (!running) return;
      const dt = last ? Math.min(64, now - last) : 0;
      last = now;
      time += (dt * fps()) / 1000;
      if (keys.length > 1 && time - epoch >= PERIOD) {
        epoch = time;
        handOver(spec.order?.length ? spec.order[++step % spec.order.length] : host ? (speaker === 0 ? 1 : 0) : (speaker + 1) % keys.length, time);
      }
      draw(time);
      raf = requestAnimationFrame(frame);
    }
    return {
      set(next) {
        params = next || {};
        if (!running) draw(time);
      },
      // 直接看某个人说话时的样子
      jump(i) {
        epoch = time;
        if(keys.length)handOver(Math.max(0, Math.min(keys.length - 1, +i || 0)), time);
        if (!running) draw(time);
      },
      start() {
        if (running || !canvas) return;
        running = true;
        last = 0;
        raf = requestAnimationFrame(frame);
      },
      stop() {
        running = false;
        cancelAnimationFrame(raf);
      },
      get speaker() { return speaker; },
    };
  }

  MW.InteractivePreview = { create, anchor, seatCoords, sign, portraits };
})(window.MW);



