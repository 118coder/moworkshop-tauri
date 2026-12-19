/* Layer: feature (stage)
 * Responsibility: Procedural stage background paintings, weather particle drawing and deterministic noise.
 * Depends on: injected { width, height, seeded } (stage controller passes W/H and MW.StageDomain.seeded).
 * Exposes: MW.Features.Stage.createBackgroundPainters(ctx) -> { seeded, paintStreet, paintHall, paintStudy, paintWindow, paintVoid, drawWeather }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createBackgroundPainters(ctx = {}) {
    const W = Number(ctx.width) || 1920;
    const H = Number(ctx.height) || 1080;
    const seeded = typeof ctx.seeded === 'function'
      ? ctx.seeded
      : (i, s = 1) => { const x = Math.sin(i * 12.9898 + s * 78.233) * 43758.5453; return x - Math.floor(x); };

    function paintStreet(g, t, pal) {
      const sky = g.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, pal.sky[0]);
      sky.addColorStop(0.55, pal.sky[1]);
      sky.addColorStop(1, '#0a0c0f');
      g.fillStyle = sky; g.fillRect(0, 0, W, H);
      // 月
      g.save();
      const mg = g.createRadialGradient(1420, 190, 8, 1420, 190, 220);
      mg.addColorStop(0, 'rgba(230,236,241,.5)'); mg.addColorStop(0.2, 'rgba(190,205,220,.12)'); mg.addColorStop(1, 'transparent');
      g.fillStyle = mg; g.fillRect(1100, -30, 650, 500);
      g.fillStyle = 'rgba(232,236,238,.85)'; g.beginPath(); g.arc(1420, 190, 48, 0, 7); g.fill();
      g.fillStyle = 'rgba(200,208,212,.22)'; g.beginPath(); g.arc(1408, 176, 9, 0, 7); g.fill(); g.beginPath(); g.arc(1440, 204, 5, 0, 7); g.fill();
      g.restore();
      // 远景楼群
      g.fillStyle = '#0c1116';
      const blocks = [[0, 420, 220, 330], [200, 360, 160, 390], [350, 460, 190, 290], [540, 400, 130, 350], [1130, 430, 150, 320], [1270, 380, 200, 370]];
      blocks.forEach(([x, y, w, h]) => g.fillRect(x, y, w, h));
      // 窗
      blocks.forEach(([x, y, w, h]) => {
        for (let yy = y + 30; yy < y + h - 20; yy += 44) {
          for (let xx = x + 18; xx < x + w - 16; xx += 34) {
            if (((xx * 7 + yy * 3) % 11) < 3) continue;
            g.fillStyle = ((xx + yy) % 5 === 0) ? 'rgba(228,180,95,.5)' : 'rgba(150,180,200,.12)';
            g.fillRect(xx, yy, 15, 20);
          }
        }
      });
      // 旧宅
      const hx = 1290, hy = 430;
      g.fillStyle = '#0a0d11'; g.fillRect(hx, hy, 430, 400);
      g.beginPath(); g.moveTo(hx - 40, hy); g.lineTo(hx + 200, hy - 120); g.lineTo(hx + 470, hy); g.closePath(); g.fill();
      // 屋顶雪
      g.strokeStyle = 'rgba(238,242,245,.35)'; g.lineWidth = 5; g.beginPath(); g.moveTo(hx - 38, hy); g.lineTo(hx + 200, hy - 118); g.lineTo(hx + 466, hy); g.stroke();
      // 门与灯
      g.fillStyle = '#171208'; g.fillRect(hx + 180, hy + 210, 92, 190);
      const dg = g.createRadialGradient(hx + 226, hy + 300, 4, hx + 226, hy + 300, 150);
      dg.addColorStop(0, 'rgba(228,180,95,.55)'); dg.addColorStop(.3, 'rgba(228,180,95,.14)'); dg.addColorStop(1, 'transparent');
      g.fillStyle = dg; g.fillRect(hx + 60, hy + 160, 340, 300);
      // 路灯
      g.strokeStyle = '#14181c'; g.lineWidth = 8; g.beginPath(); g.moveTo(760, 940); g.lineTo(760, 560); g.lineTo(830, 560); g.stroke();
      g.fillStyle = '#1b2025'; g.beginPath(); g.arc(830, 585, 17, 0, 7); g.fill();
      const lg = g.createRadialGradient(830, 585, 4, 830, 585, 260);
      lg.addColorStop(0, 'rgba(255,226,170,.75)'); lg.addColorStop(.25, 'rgba(255,205,140,.16)'); lg.addColorStop(1, 'transparent');
      g.fillStyle = lg; g.fillRect(540, 300, 580, 600);
      // 树干
      g.strokeStyle = '#0b0e12'; g.lineWidth = 11;
      [[250, 940], [1080, 920]].forEach(([x, y]) => {
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 10, y - 200, x + 40, y - 330); g.stroke();
        g.lineWidth = 5;
        g.beginPath(); g.moveTo(x + 24, y - 220); g.quadraticCurveTo(x - 70, y - 300, x - 110, y - 330); g.stroke();
        g.beginPath(); g.moveTo(x + 32, y - 280); g.quadraticCurveTo(x + 120, y - 330, x + 160, y - 400); g.stroke();
        g.lineWidth = 11;
      });
      // 地面积雪
      const sg = g.createLinearGradient(0, 800, 0, H);
      sg.addColorStop(0, 'rgba(218,224,226,.62)'); sg.addColorStop(.35, 'rgba(207,214,218,.78)'); sg.addColorStop(1, 'rgba(170,180,188,.88)');
      g.fillStyle = sg; g.beginPath(); g.moveTo(0, 880); g.quadraticCurveTo(500, 840, 1000, 880); g.quadraticCurveTo(1500, 920, W, 860); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fill();
      // 雪地阴影与足迹
      g.fillStyle = 'rgba(90,105,115,.12)';
      g.beginPath(); g.ellipse(820, 990, 220, 26, 0, 0, 7); g.fill();
      for (let i = 0; i < 7; i++) {
        g.beginPath(); g.ellipse(900 + i * 46, 1010 - i * 6, 9, 4, -0.2, 0, 7); g.fillStyle = 'rgba(70,82,92,.18)'; g.fill();
      }
      // 冷色雾
      const fg = g.createLinearGradient(0, 700, 0, 1080);
      fg.addColorStop(0, 'transparent'); fg.addColorStop(1, 'rgba(10,14,20,.55)');
      g.fillStyle = fg; g.fillRect(0, 600, W, 480);
    }

    function paintHall(g, t, pal) {
      const bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#12151a'); bg.addColorStop(.6, '#1a1b1e'); bg.addColorStop(1, '#0b0c0e');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      // 壁纸竖纹
      for (let x = 0; x < W; x += 26) {
        g.fillStyle = (x / 26) % 2 ? 'rgba(255,255,255,.014)' : 'rgba(0,0,0,.06)';
        g.fillRect(x, 0, 13, 780);
      }
      // 护墙板
      g.fillStyle = '#141210'; g.fillRect(0, 690, W, 390);
      g.strokeStyle = 'rgba(228,180,95,.1)'; g.lineWidth = 2; g.strokeRect(40, 716, 520, 300);
      g.font = '600 90px "Songti SC","SimSun",serif'; g.fillStyle = 'rgba(228,180,95,.22)';
      g.beginPath(); g.arc(960, 300, 120, 0, 7); g.strokeStyle = 'rgba(237,231,218,.12)'; g.lineWidth = 3; g.stroke();
      g.beginPath(); g.arc(960, 300, 92, 0, 7); g.stroke();
      g.fillStyle = 'rgba(237,231,218,.16)'; g.textAlign = 'center'; g.font = '500 44px "Songti SC",serif'; g.fillText('舊', 960, 318);
      // 门
      g.fillStyle = '#0a0b0c'; g.fillRect(760, 190, 400, 520);
      g.strokeStyle = 'rgba(160,190,210,.12)'; g.lineWidth = 3; g.strokeRect(760, 190, 400, 520);
      g.fillStyle = '#15181c'; g.fillRect(780, 210, 170, 480); g.fillRect(970, 210, 170, 480);
      // 门缝冷光
      const dg = g.createLinearGradient(950, 0, 970, 0);
      dg.addColorStop(0, 'rgba(140,190,220,0)'); dg.addColorStop(.5, 'rgba(150,200,230,.5)'); dg.addColorStop(1, 'rgba(140,190,220,0)');
      g.fillStyle = dg; g.fillRect(948, 300, 24, 400);
      const spill = g.createRadialGradient(960, 700, 10, 960, 700, 300);
      spill.addColorStop(0, 'rgba(150,200,230,.18)'); spill.addColorStop(1, 'transparent');
      g.fillStyle = spill; g.fillRect(660, 420, 600, 500);
      // 木地板透视
      g.strokeStyle = 'rgba(228,180,95,.055)'; g.lineWidth = 2;
      for (let i = -6; i <= 6; i++) { g.beginPath(); g.moveTo(960 + i * 40, 700); g.lineTo(960 + i * 210, 1080); g.stroke(); }
      for (let yy = 720; yy < 1080; yy += 46) {
        g.beginPath(); g.moveTo(0, yy); g.lineTo(W, yy + 6); g.strokeStyle = 'rgba(0,0,0,.18)'; g.stroke();
      }
      // 玄关桌
      g.fillStyle = '#17130e'; g.fillRect(1340, 600, 420, 26); g.fillRect(1370, 626, 22, 320); g.fillRect(1710, 626, 22, 320);
      g.fillStyle = '#1c1710'; g.fillRect(1560, 500, 44, 100);
      const lamp = g.createRadialGradient(1582, 486, 4, 1582, 486, 220);
      lamp.addColorStop(0, 'rgba(255,210,140,.6)'); lamp.addColorStop(.3, 'rgba(255,190,110,.14)'); lamp.addColorStop(1, 'transparent');
      g.fillStyle = lamp; g.fillRect(1340, 260, 500, 500);
      // 楼梯
      g.fillStyle = '#0e1013';
      g.beginPath(); g.moveTo(1760, 860); g.lineTo(1920, 760); g.lineTo(1920, 1080); g.lineTo(1760, 1080); g.closePath(); g.fill();
      for (let i = 0; i < 5; i++) { g.strokeStyle = 'rgba(237,231,218,.07)'; g.beginPath(); g.moveTo(1760 + i * 32, 860 - i * 20); g.lineTo(1920, 760 - i * 20); g.stroke(); }
      // 钟
      g.fillStyle = '#1e1a13'; g.fillRect(300, 250, 120, 320);
      g.beginPath(); g.arc(360, 310, 44, 0, 7); g.fillStyle = '#d8d0bd'; g.fill();
      g.strokeStyle = '#2a241c'; g.lineWidth = 3; g.beginPath(); g.moveTo(360, 310); g.lineTo(360, 284); g.moveTo(360, 310); g.lineTo(382, 318); g.stroke();
      // 压暗
      const vg = g.createLinearGradient(0, 0, 0, H);
      vg.addColorStop(0, 'rgba(0,0,0,.35)'); vg.addColorStop(.45, 'transparent'); vg.addColorStop(1, 'rgba(0,0,0,.5)');
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
    }

    function paintStudy(g, t, pal) {
      const bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#0d1014'); bg.addColorStop(.5, '#16171a'); bg.addColorStop(1, '#08090b');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      // 书架
      const shelfX = [0, 1680], shelfW = 240;
      shelfX.forEach((sx) => {
        g.fillStyle = '#120f0c'; g.fillRect(sx, 60, shelfW, 760);
        for (let row = 0; row < 4; row++) {
          const y = 100 + row * 180;
          g.fillStyle = '#1a1611'; g.fillRect(sx + 10, y + 150, shelfW - 20, 12);
          for (let x = sx + 24; x < sx + shelfW - 24; x += 17) {
            const hh = 60 + ((x * 13 + row * 7) % 46);
            const c = ['#3b3026', '#2c2a22', '#46382a', '#262b2e', '#4a4034'][(x + row) % 5];
            g.fillStyle = c; g.fillRect(x, y + 150 - hh, 12, hh);
            g.fillStyle = 'rgba(228,180,95,.16)'; g.fillRect(x + 2, y + 160 - hh, 8, 2);
          }
        }
      });
      // 窗
      g.fillStyle = '#060a10'; g.fillRect(520, 100, 880, 400);
      g.strokeStyle = 'rgba(200,220,235,.18)'; g.lineWidth = 6; g.strokeRect(520, 100, 880, 400);
      g.lineWidth = 4; g.beginPath(); g.moveTo(960, 100); g.lineTo(960, 500); g.moveTo(520, 300); g.lineTo(1400, 300); g.stroke();
      // 窗外雨幕
      g.save(); g.beginPath(); g.rect(526, 106, 868, 388); g.clip();
      g.fillStyle = '#0c1620'; g.fillRect(520, 100, 880, 400);
      for (let i = 0; i < 70; i++) {
        const x = 540 + ((i * 97 + t * 3.2) % 840), y = 110 + ((i * 53 + t * 6) % 380);
        g.strokeStyle = 'rgba(150,180,205,.2)'; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x - 8, y + 26); g.stroke();
      }
      g.fillStyle = 'rgba(120,160,190,.1)'; g.beginPath(); g.arc(760, 210, 40, 0, 7); g.fill();
      g.restore();
      // 书桌
      g.fillStyle = '#17120d'; g.fillRect(430, 700, 1050, 30);
      g.fillStyle = '#120e0a'; g.fillRect(470, 730, 32, 300); g.fillRect(1408, 730, 32, 300);
      g.fillStyle = 'rgba(228,180,95,.05)'; g.fillRect(430, 836, 1050, 8);
      // 打字机/纸
      g.fillStyle = '#26221b'; g.fillRect(740, 610, 170, 92); g.fillRect(768, 570, 116, 50);
      g.fillStyle = '#cfc7b4'; g.fillRect(760, 636, 130, 50);
      g.strokeStyle = 'rgba(0,0,0,.25)'; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(770, 648 + i * 9); g.lineTo(880, 648 + i * 9); g.stroke(); }
      // 绿罩台灯
      g.fillStyle = '#1a241a'; g.beginPath(); g.ellipse(1170, 628, 78, 26, 0, 0, 7); g.fill();
      g.fillStyle = '#243326'; g.fillRect(1166, 630, 8, 70); g.fillRect(1150, 698, 40, 8);
      const lamp = g.createRadialGradient(1170, 640, 10, 1170, 640, 430);
      lamp.addColorStop(0, 'rgba(190,225,170,.4)'); lamp.addColorStop(.18, 'rgba(150,195,140,.13)'); lamp.addColorStop(1, 'transparent');
      g.fillStyle = lamp; g.fillRect(760, 300, 820, 720);
      // 椅子
      g.fillStyle = '#0b0a09'; g.beginPath(); g.roundRect(250, 620, 190, 320, 30); g.fill();
      g.fillRect(270, 900, 20, 90); g.fillRect(400, 900, 20, 90);
      // 相框
      g.strokeStyle = 'rgba(228,180,95,.22)'; g.lineWidth = 4; g.strokeRect(1500, 220, 90, 120); g.strokeRect(1400, 250, 60, 80);
      // 暗角
      const vg = g.createRadialGradient(960, 560, 300, 960, 560, 1100);
      vg.addColorStop(0, 'transparent'); vg.addColorStop(1, 'rgba(0,0,0,.62)');
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
    }

    function paintWindow(g, t, pal) {
      g.fillStyle = '#070b0f'; g.fillRect(0, 0, W, H);
      // 窗外城市光斑
      const bokeh = [[300, 420, 90], [520, 330, 50], [760, 480, 120], [1080, 300, 70], [1320, 430, 100], [1560, 360, 60]];
      bokeh.forEach(([x, y, r], i) => {
        const gg = g.createRadialGradient(x, y, 2, x, y, r);
        gg.addColorStop(0, i % 2 ? 'rgba(226,85,154,.3)' : 'rgba(87,201,195,.26)');
        gg.addColorStop(1, 'transparent'); g.fillStyle = gg; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      });
      // 雨滴挂在玻璃上
      for (let i = 0; i < 120; i++) {
        const x = (i * 173 + 37) % W, y = ((i * 91 + t * 0.9) % H);
        const r = 2 + (i % 5);
        g.fillStyle = 'rgba(190,215,230,.2)'; g.beginPath(); g.ellipse(x, y, r * 0.7, r * 1.6, 0, 0, 7); g.fill();
        g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.arc(x - 1, y - r, r * .35, 0, 7); g.fill();
      }
      // 窗框
      g.strokeStyle = '#050708'; g.lineWidth = 34; g.strokeRect(0, 0, W, H);
      g.lineWidth = 26; g.beginPath(); g.moveTo(960, 0); g.lineTo(960, H); g.moveTo(0, 540); g.lineTo(W, 540); g.stroke();
      g.strokeStyle = 'rgba(150,180,200,.08)'; g.lineWidth = 2; g.strokeRect(24, 24, W - 48, H - 48);
      const vg = g.createRadialGradient(960, 540, 240, 960, 540, 1150);
      vg.addColorStop(0, 'transparent'); vg.addColorStop(1, 'rgba(0,0,0,.6)');
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
    }

    function paintVoid(g, t, pal, key) {
      g.fillStyle = '#060708'; g.fillRect(0, 0, W, H);
      const rg = g.createRadialGradient(W * .5, H * .44, 60, W * .5, H * .5, 900);
      rg.addColorStop(0, 'rgba(70,80,92,.28)'); rg.addColorStop(.4, 'rgba(28,32,38,.18)'); rg.addColorStop(1, 'transparent');
      g.fillStyle = rg; g.fillRect(0, 0, W, H);
      // 若背景名不是内置键，画一个编号占位与名字
      if (key && key !== 'void') {
        g.font = '500 46px "Songti SC",serif'; g.fillStyle = 'rgba(237,231,218,.24)'; g.textAlign = 'center';
        g.fillText(key, W / 2, H / 2 + 150);
        g.strokeStyle = 'rgba(237,231,218,.12)'; g.lineWidth = 2; g.strokeRect(660, 330, 600, 340);
      }
    }


    function drawWeather(g, weather, t, pal) {
      const { rain, snow, fog, dust } = weather || {};
      if (fog > 0.02) {
        g.save();
        for (let i = 0; i < 3; i++) {
          const y = 420 + i * 160 + Math.sin(t * 0.002 + i) * 30;
          const fg = g.createLinearGradient(0, y - 180, 0, y + 220);
          fg.addColorStop(0, 'transparent'); fg.addColorStop(.5, `rgba(150,170,190,${0.07 * fog})`); fg.addColorStop(1, 'transparent');
          g.fillStyle = fg; g.fillRect(0, y - 180, W, 400);
        }
        const side = g.createLinearGradient(0, 0, W, 0);
        side.addColorStop(0, `rgba(160,175,190,${0.12 * fog})`); side.addColorStop(.5, 'transparent'); side.addColorStop(1, `rgba(160,175,190,${0.08 * fog})`);
        g.fillStyle = side; g.fillRect(0, 0, W, H);
        g.restore();
      }
      if (dust > 0.02) {
        g.save();
        for (let i = 0; i < Math.round(70 * dust); i++) {
          const x = (seeded(i) * W + t * (6 + seeded(i, 2) * 10)) % W;
          const y = (seeded(i, 3) * H + Math.sin(t * .01 + i) * 20) % H;
          const r = .8 + seeded(i, 4) * 2.2;
          g.fillStyle = `rgba(255,226,180,${0.12 + seeded(i, 5) * 0.28})`;
          g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        }
        g.restore();
      }
      if (snow > 0.02) {
        g.save();
        const n = Math.round(110 * snow);
        for (let i = 0; i < n; i++) {
          const sp = 0.6 + seeded(i, 6) * 1.4;
          const x = (seeded(i, 7) * W + Math.sin(t * 0.01 * sp + i) * 40) % W;
          const y = (seeded(i, 8) * H + t * 0.55 * sp) % H;
          const r = 1.2 + seeded(i, 9) * 3.2;
          g.fillStyle = `rgba(245,248,250,${0.2 + seeded(i, 10) * 0.5})`;
          g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
          if (r > 3) { g.strokeStyle = 'rgba(255,255,255,.2)'; g.lineWidth = .8; g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke(); }
        }
        g.restore();
      }
      if (rain > 0.02) {
        g.save();
        const n = Math.round(130 * rain);
        g.lineWidth = 1.6;
        for (let i = 0; i < n; i++) {
          const sp = 2 + seeded(i, 11) * 2;
          const x = (seeded(i, 12) * W + t * 2.2) % W;
          const y = (seeded(i, 13) * H + t * 7 * sp) % (H + 80);
          const len = 26 + seeded(i, 14) * 34;
          const gr = g.createLinearGradient(x, y, x - 10, y + len);
          gr.addColorStop(0, 'rgba(160,190,215,0)'); gr.addColorStop(.5, `rgba(170,200,225,${0.18 + rain * .22})`); gr.addColorStop(1, 'transparent');
          g.strokeStyle = gr; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 10, y + len); g.stroke();
        }
        g.restore();
      }
    }

    return { seeded, paintStreet, paintHall, paintStudy, paintWindow, paintVoid, drawWeather };
  }

  MW.Features.Stage.createBackgroundPainters = createBackgroundPainters;
})();
