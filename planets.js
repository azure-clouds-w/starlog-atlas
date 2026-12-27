/* ============================================================
 * StarLog · planets.js
 * 100 颗梦幻像素星球渲染器（纯 Canvas，无图片依赖）
 * 数据：planets-data.js（window.PLANET_DEFS，由 gen_planets.py 依据
 *       《100颗梦幻像素星球清单》生成）
 * 用法：drawPlanet(canvas, def, { growth: 0~1, t: 秒, seed })
 *
 * 绘制规范（按文档）：
 *   圆形星球主体、像素块分明；左上高光、右下暗部（暗部偏蓝紫，不画纯黑）；
 *   地表过渡用有序抖动 dither；外圈柔和大气光晕（颜色随主色 / 梦幻化方向）；
 *   品级决定 云带 / 星环 / 卫星 / 异象特效。
 * ============================================================ */
(function(){
  'use strict';

  const RARITY = {
    common:    { label: '普通', color: '#93a7d4', stars: 1, bonus: 10 },
    uncommon:  { label: '少见', color: '#5eead4', stars: 2, bonus: 25 },
    rare:      { label: '稀有', color: '#c084fc', stars: 3, bonus: 50 },
    legendary: { label: '传说', color: '#fcd34d', stars: 4, bonus: 100 }
  };

  const RARITY_ORDER = ['common', 'uncommon', 'rare', 'legendary'];

  const PLANETS = window.PLANET_DEFS || [];

  /* ---------- 工具 ---------- */
  function hexToRgb(h){
    const s = String(h || '#9aa6c0').replace('#', '');
    return [parseInt(s.slice(0, 2), 16) || 0, parseInt(s.slice(2, 4), 16) || 0, parseInt(s.slice(4, 6), 16) || 0];
  }
  const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix3 = (a, b, k) => [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k)
  ];
  function hash2(x, y){
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function hsl(h, s, l){
    const a = s * Math.min(l, 1 - l);
    const f = n => {
      const k = (n + h * 12) % 12;
      return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
  }

  /* 5 级色阶：暗部偏蓝紫，亮部偏暖白（不出现纯黑） */
  function makePalette(baseHex){
    const b = hexToRgb(baseHex);
    const indigo = [40, 32, 78];
    const warmWhite = [255, 249, 240];
    return [
      mix3(mix3(b, [0, 0, 0], 0.70), indigo, 0.62),
      mix3(mix3(b, [0, 0, 0], 0.40), indigo, 0.28),
      b,
      mix3(b, warmWhite, 0.30),
      mix3(b, warmWhite, 0.56)
    ];
  }

  /* 4×4 有序抖动矩阵（像素过渡用） */
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  /* ---------- 地表采样：返回 { v: 明暗 0~1, e: 自发光 0~1 } ---------- */
  function terrainAt(def, lat, lon, t, seed){
    const p = def.pattern || '';
    const p2 = def.pattern2 || '';
    let v = 0.5, e = 0;
    const n1 = Math.sin(lat * 5 + seed) * Math.cos(lon * 2.3 + seed);
    const n2 = Math.sin(lon * 3.1 - lat * 2.2 + seed * 0.6);

    switch(p){
      case 'cracks': {                 // 风蚀龟裂地
        v += 0.1 * Math.sin(lat * 6 + seed);
        const c1 = Math.abs(Math.sin(lon * 2.4 + Math.sin(lat * 3.1 + seed) * 0.9));
        const c2 = Math.abs(Math.sin(lat * 3.6 - Math.sin(lon * 2.7) * 0.8));
        if(c1 < 0.1 || c2 < 0.1) v -= 0.28;
        break;
      }
      case 'dunes': {                  // 沙垄起伏
        v += 0.22 * Math.sin(lat * 7 + Math.sin(lon * 1.6 + seed) * 1.4);
        v += 0.08 * n2;
        break;
      }
      case 'craters': {                // 陨石坑 / 撞击坑
        const h = hash2(Math.floor((lon + Math.PI) * 2.2) + seed * 3, Math.floor((lat + 1.6) * 3.4));
        if(h > 0.84) v += 0.3;
        else if(h < 0.14) v -= 0.2;
        v += 0.08 * n1;
        break;
      }
      case 'ridges': {                 // 山脊 / 山脉 / 裸岩
        const r = Math.abs(Math.sin(lon * 2.1 + seed) * Math.cos(lat * 1.7 + seed * 0.5));
        v += r > 0.74 ? 0.26 : -0.14 + 0.24 * r;
        break;
      }
      case 'peaks': {                  // 孤峰群
        const r = Math.abs(Math.sin(lon * 3.3 + seed) * Math.sin(lat * 3.9));
        v += r > 0.8 ? 0.3 : -0.06;
        break;
      }
      case 'plateau': {                // 高原台地 / 岩台
        const s = Math.sin(lat * 3.4 + Math.sin(lon * 1.6 + seed) * 0.8);
        v += s > 0.55 ? 0.22 : (s > 0 ? 0.06 : -0.12);
        break;
      }
      case 'cliffs': {                 // 断崖峭壁
        const band = Math.sin(lon * 3 + seed);
        v += band > 0.6 ? 0.24 : (band < -0.6 ? -0.22 : 0.02);
        break;
      }
      case 'snow': {                   // 雪线残斑 / 雪盖平原
        v += 0.18 * n1;
        if(lat < -0.25 + 0.2 * Math.sin(lon * 2 + seed)) v += 0.2;
        break;
      }
      case 'icecracks': {              // 冰川沟壑 / 冰裂网纹
        v += 0.14 * Math.sin(lat * 5 + lon * 1.2 + seed);
        const c1 = Math.abs(Math.sin(lon * 2.8 + Math.sin(lat * 2.6) * 0.9));
        const c2 = Math.abs(Math.sin(lat * 3.2 - Math.sin(lon * 2.4) * 0.8));
        if(c1 < 0.09 || c2 < 0.09) v -= 0.2;
        break;
      }
      case 'lagoons': {                // 环礁湖带 / 浅海湾群岛
        v += 0.18 * Math.sin(lat * 6 + Math.sin(lon * 1.4 + seed) * 1.3);
        if(Math.sin(lon * 2.2 + lat * 3.1 + seed) > 0.72) v += 0.2;
        break;
      }
      case 'ocean': {                  // 平静海面 / 洋流 / 海波
        v += 0.16 * Math.sin(lat * 8 + lon * 1.3 + seed);
        v += 0.08 * n2;
        break;
      }
      case 'whirl': {                  // 深海旋涡
        const dx = lon - 0.5, dy = lat + 0.15;
        const rr = Math.sqrt(dx * dx * 0.7 + dy * dy);
        const ang = Math.atan2(dy, dx) + rr * 7 - t * 1.4;
        v += 0.2 * Math.sin(ang * 2) * Math.exp(-rr * rr * 4);
        break;
      }
      case 'lava': {                   // 炽热熔流 / 岩浆河（裂缝发光）
        v = 0.34 + 0.12 * Math.sin(lat * 5 + seed);
        const c1 = Math.abs(Math.sin(lon * 2.5 + Math.sin(lat * 2.9 + seed) * 1.1));
        const c2 = Math.abs(Math.sin(lat * 3.4 - Math.sin(lon * 2.1) * 0.9));
        if(c1 < 0.085 || c2 < 0.085) e = 1;
        break;
      }
      case 'basalt': {                 // 玄武岩原
        v = 0.32 + 0.1 * Math.sin(lon * 2 + lat * 3 + seed);
        if(Math.abs(Math.sin(lon * 2.1 + lat * 1.3 + seed)) < 0.09) e = 0.75;
        break;
      }
      case 'forest': {                 // 密林 / 树冠 / 沼泽
        const h = hash2(Math.floor((lon + 3) * 2.6) + seed * 5, Math.floor((lat + 2) * 3.0));
        v += h > 0.55 ? 0.2 : -0.16;
        v += 0.08 * n1;
        break;
      }
      case 'gobi': {                   // 雅丹垄脊 / 盐湖床 / 戈壁砾漠
        v += 0.14 * Math.sin(lon * 3.4 + lat * 1.3 + seed) + 0.08 * Math.sin(lat * 9 + seed);
        break;
      }
      case 'stripes': {                // 条纹气态巨行星（横向宽条纹）
        v = 0.5 + 0.26 * Math.sin(lat * 7.5 + Math.sin(lon * 1.4 + seed) * 1.1)
              + 0.08 * Math.sin(lat * 16 + lon * 2 + seed);
        break;
      }
      case 'icebands': {               // 冰巨星：柔纹 + 极地涡旋
        v = 0.5 + 0.14 * Math.sin(lat * 5 + seed) + 0.05 * Math.sin(lat * 11 + lon + seed);
        if(Math.abs(lat) > 0.9) v += 0.12;
        break;
      }
      case 'bands': {                  // 环带行星底表
        v = 0.52 + 0.14 * Math.sin(lat * 6 + seed) + 0.06 * Math.sin(lon * 2 + lat * 2);
        break;
      }
      case 'rubble': {                 // 碎核：暗表 + 裂纹透光
        v = 0.34 + 0.12 * Math.sin(lat * 4 + seed) + 0.06 * Math.sin(lon * 3);
        const c1 = Math.abs(Math.sin(lon * 2.3 + Math.sin(lat * 2.4) * 1.1));
        const c2 = Math.abs(Math.sin(lat * 3.0 - Math.sin(lon * 2.0) * 0.9));
        if(c1 < 0.085 || c2 < 0.085) e = 0.85;
        break;
      }
      case 'facets': {                 // 晶体矿脉：棱面 + 晶脉发光
        const a = Math.atan2(Math.sin(lon), Math.sin(lat) + 0.3);
        const k = Math.round(a * 2.2 + seed);
        v = 0.46 + 0.2 * Math.sin(k * 1.9 + seed) + 0.12 * Math.sin(lat * 7 + k);
        if(Math.abs(Math.sin(lon * 3.5 + lat * 2.5 + seed)) < 0.07) e = 0.7;
        break;
      }
      case 'dual': {                   // 双色对立地表（传说）
        v = 0.5 + (Math.sin(lon) > 0 ? 0.14 : -0.1) + 0.1 * Math.sin(lat * 5 + seed);
        break;
      }
      default: {
        v += 0.12 * n1;
      }
    }

    // 副纹理（叠加的小细节）
    if(p2 === 'gobi') v += 0.06 * Math.sin(lon * 4 + lat * 1.6 + seed);
    else if(p2 === 'craters'){
      const h = hash2(Math.floor((lon + Math.PI) * 2.6) + seed * 2, Math.floor((lat + 1.6) * 3.8));
      if(h > 0.88) v += 0.22;
    } else if(p2 === 'snow'){
      if(lat < -0.3) v += 0.2;
    }

    return { v: clamp01(v), e: clamp01(e) };
  }

  /* ---------- 像素星球渲染 ---------- */
  function drawPlanet(canvas, def, opt){
    opt = opt || {};
    def = def || {};
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const growth = opt.growth == null ? 1 : clamp01(opt.growth);
    const t = opt.t || 0;
    const seed = (opt.seed || 0) * 6.283;

    const img = ctx.createImageData(size, size);
    const data = img.data;

    const pal = makePalette(def.base);
    const glowC = hexToRgb(def.glow || '#9fd0ff');
    const accentC = mix3(glowC, [255, 246, 230], 0.45);
    const ringC = hexToRgb(def.ringColor || def.glow || '#dfe9ff');
    const cloudC = mix3(glowC, [255, 255, 255], 0.62);
    const moonC = def.moonStyle === 'crystal' ? mix3(glowC, [255, 255, 255], 0.5) : [236, 232, 255];

    const cx = (size - 1) / 2, cy = (size - 1) / 2;
    const grow = 0.42 + 0.58 * growth;
    const R = size * 0.30 * grow;
    const r2 = R * R;

    const ringShow = def.rings ? clamp01((growth - 0.3) / 0.4) : 0;
    const ringInner = def.rings >= 2 ? 0.56 : 0.8;
    const moonCount = def.moons ? Math.max(0, Math.round(def.moons * clamp01((growth - 0.15) / 0.5))) : 0;

    // 左上方的光源
    const L = { x: -0.55, y: -0.5, z: 0.67 };

    const put = (x, y, c, alpha) => {
      if(x < 0 || y < 0 || x >= size || y >= size) return;
      const i = (y * size + x) * 4;
      if(alpha >= 1 || data[i + 3] === 0){
        data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2];
        data[i + 3] = alpha >= 1 ? 255 : Math.round(clamp01(alpha) * 255);
      }else{
        data[i]     = Math.round(c[0] * alpha + data[i]     * (1 - alpha));
        data[i + 1] = Math.round(c[1] * alpha + data[i + 1] * (1 - alpha));
        data[i + 2] = Math.round(c[2] * alpha + data[i + 2] * (1 - alpha));
        data[i + 3] = Math.max(data[i + 3], Math.round(clamp01(alpha) * 255));
      }
    };

    for(let y = 0; y < size; y++){
      for(let x = 0; x < size; x++){
        const px = x - cx, py = y - cy;
        const d2 = px * px + py * py;
        const inSphere = d2 <= r2;

        // ---- 星环 ----
        if(ringShow > 0){
          const rx = px / (R * 1.78), ry = py / (R * 0.46);
          const dn = rx * rx + ry * ry;
          if(dn >= ringInner * ringInner && dn <= 1){
            const front = py > 0;                       // 下半部分挡在星球前面
            const style = def.ringStyle || 'ice';
            let show = true;
            if(style === 'rift'){                       // 碎裂断环
              const ang = Math.atan2(py / (R * 0.46), px / (R * 1.78));
              if(Math.abs(Math.sin(ang * 1.5 + seed)) < 0.24) show = false;
            }else if(style === 'debris'){               // 碎片环带
              if(hash2(x * 1.7 + seed * 4, y * 1.7) > 0.70) show = false;
            }
            if(show && (!inSphere || front)){
              const band = Math.abs(Math.floor(dn * 11 + Math.atan2(py, px) * 2.4 + t * 1.2)) % 2;
              let base = band ? ringC : mix3(ringC, [40, 34, 70], 0.4);
              const lit = 0.6 + 0.4 * clamp01(1 - (px + R * 1.78) / (R * 3.56));
              let alpha = 0.92 * Math.min(1, ringShow * 1.4);
              if(style === 'glow' || style === 'huge'){
                base = mix3(base, [255, 250, 230], 0.35);
                alpha = 1;
              }else if(style === 'aurora' || style === 'halo'){
                alpha *= 0.72;
              }
              put(x, y, [Math.round(base[0] * lit), Math.round(base[1] * lit), Math.round(base[2] * lit)], alpha);
              continue;
            }
          }
        }

        // ---- 星球本体 ----
        if(inSphere){
          const nx = px / R, ny = py / R;
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
          const lat = Math.asin(Math.max(-1, Math.min(1, ny)));
          const lon = Math.atan2(nx, nz) + t * 0.5 + seed;

          const tv = terrainAt(def, lat, lon, t, seed);
          const v = tv.v;

          const diff = Math.max(0, nx * L.x + ny * L.y + nz * L.z);
          const rim = Math.pow(1 - nz, 2.4) * 0.3;
          const shade = clamp01(v * 0.5 + diff * 0.7 - 0.14 + rim);

          const b = BAYER[(y & 3) * 4 + (x & 3)] / 16;   // 有序抖动过渡
          let idx = Math.floor(clamp01(shade + (b - 0.5) * 0.24) * pal.length);
          idx = Math.min(pal.length - 1, Math.max(0, idx));
          let col = pal[idx].slice();

          // 自发光（岩浆河 / 晶脉 / 碎核裂缝）
          if(tv.e > 0){
            const puls = 0.72 + 0.28 * Math.sin(t * 3 + lon * 2);
            col = mix3(col, accentC, clamp01(tv.e * puls));
          }

          // 云带 / 云层（稀有+ 明显云带；少见薄云）
          if(def.clouds >= 2){
            const cl = Math.sin(lat * 9 + lon * 1.2 + t * 0.35 + seed) + Math.sin(lon * 2.2 + seed);
            if(cl > 0.85) col = mix3(col, cloudC, 0.55);
          }else if(def.clouds >= 1.5){
            if(Math.sin(lat * 7 + lon * 1.1 + seed) > 0.86) col = mix3(col, cloudC, 0.35);
          }

          // 极光
          if(def.aurora){
            const a = Math.max(0, 1 - Math.abs(Math.abs(lat) - 1.0) * 2.6);
            if(a > 0 && Math.sin(lon * 3 + t * 2.2) > -0.2) col = mix3(col, accentC, 0.55 * a);
          }

          // 风暴斑（气态巨行星）
          if(def.storm){
            const dl = Math.sin(lon - 0.8), db = lat + 0.25;
            const dd = Math.sqrt(dl * dl * 0.6 + db * db);
            if(dd < 0.42) col = mix3(col, accentC, 0.75 * (1 - dd / 0.42));
          }

          // ---- 传说异象 ----
          if(def.special === 'void'){                      // 虚空核心
            const dc = Math.sqrt(d2) / R;
            if(dc < 0.42){
              const k = clamp01(dc / 0.42);
              col = dc < 0.3 ? [12, 8, 30] : mix3([12, 8, 30], glowC, 0.3 + 0.6 * k);
            }
          }else if(def.special === 'rift'){                // 裂界
            const line = Math.abs(px - Math.sin(py / R * 2.6 + seed) * R * 0.16);
            if(line < R * 0.1){
              col = mix3(col, [255, 240, 206], 0.55 + 0.45 * (1 - line / (R * 0.1)));
            }else if(px > 0){
              col = mix3(col, [255, 214, 170], 0.12);      // 两侧地貌略有色差
            }
          }else if(def.special === 'raincore'){            // 虹核 + 七色光脉
            const dc = Math.sqrt(d2) / R;
            const ang = Math.atan2(py, px);
            if(dc < 0.46){
              const hue = (ang / (Math.PI * 2) + 1 + t * 0.15) % 1;
              col = dc < 0.2 ? [255, 255, 246] : hsl(hue, 0.85, 0.62);
            }else if(Math.abs(Math.sin(ang * 7 + seed)) < 0.09 && dc < 0.95){
              col = mix3(col, accentC, 0.5);
            }
          }else if(def.special === 'twin'){                // 双曜残核：两半色差
            if(px > 0) col = mix3(col, accentC, 0.22);
          }else if(def.special === 'mistdome'){            // 雾穹笼罩顶端
            if(ny < -0.05){
              const k = clamp01((-ny) * 1.25);
              col = mix3(col, cloudC, 0.6 * k);
            }
          }

          put(x, y, col, 1);
          continue;
        }

        // ---- 外圈大气光晕（像素抖动，颜色随主色 / 梦幻化方向）----
        const d = Math.sqrt(d2);
        const haloR = R * (def.clouds >= 3 ? 1.55 : 1.36);
        if(d > R && d <= haloR){
          if(((x + y) & 1) === 0){
            const k = 1 - (d - R) / (haloR - R);
            const strength = (0.3 + 0.5 * growth) * (def.aura ? 1.5 : 0.9) * (def.clouds >= 3 ? 1.25 : 1);
            put(x, y, glowC, clamp01(k * strength));
          }
        }
      }
    }

    // ---- 虚空核心外围的紫色光环（传说）----
    if(def.special === 'void'){
      for(let i = 0; i < 64; i++){
        const a = i / 64 * Math.PI * 2 + t * 0.3;
        for(const rr of [0.52, 0.60]){
          put(Math.round(cx + Math.cos(a) * R * rr), Math.round(cy + Math.sin(a) * R * rr), glowC, 0.75);
        }
      }
    }

    // ---- 漂浮碎片（碎核 / 双曜）----
    if(def.terrain === 'shattered' || def.special === 'twin' || def.pattern === 'rubble'){
      const nDeb = def.special === 'twin' ? 10 : 7;
      for(let i = 0; i < nDeb; i++){
        const a = t * 0.3 + i * (Math.PI * 2 / nDeb) + seed;
        const rr = R * (1.34 + 0.2 * ((i * 37) % 5) / 5);
        const dx = Math.round(cx + Math.cos(a) * rr);
        const dy = Math.round(cy + Math.sin(a) * rr * 0.74);
        const c = i % 3 === 0 ? accentC : mix3(pal[2], [255, 255, 255], 0.35);
        put(dx, dy, c, 1);
        if(i % 4 === 0) put(dx + 1, dy, c, 1);
      }
    }

    // ---- 卫星 ----
    for(let m = 0; m < moonCount; m++){
      const a = t * (0.55 + m * 0.3) + m * 2.2 + seed;
      const orbitX = def.moonStyle === 'main' ? 1.55 : 1.62;
      const orbitY = def.moonStyle === 'main' ? 0.6 : 0.52;
      const mx = cx + Math.cos(a) * R * orbitX;
      const my = cy + Math.sin(a) * R * orbitY;
      if((mx - cx) * (mx - cx) + (my - cy) * (my - cy) < r2 * 1.05) continue;   // 绕到星球背后
      let mr = 1.5;
      if(def.moonStyle === 'main') mr = 2.3;
      else if(def.moonStyle === 'twin') mr = m === 0 ? 2.1 : 1.2;
      else if(def.moonStyle === 'mixed') mr = m === 0 ? 1.7 : 1.0;
      else if(def.moonStyle === 'many') mr = m === 0 ? 1.6 : 1.1;
      else mr = (m % 2 === 0) ? 1.5 : 1.0;
      for(let oy = -3; oy <= 3; oy++){
        for(let ox = -3; ox <= 3; ox++){
          if(ox * ox + oy * oy <= mr * mr + 0.35){
            put(Math.round(mx) + ox, Math.round(my) + oy, moonC, 1);
          }
        }
      }
    }

    ctx.putImageData(img, 0, 0);
  }

  /* ---------- 导出 ---------- */
  window.RARITY = RARITY;
  window.RARITY_ORDER = RARITY_ORDER;
  window.PLANETS = PLANETS;
  window.drawPlanet = drawPlanet;
})();
