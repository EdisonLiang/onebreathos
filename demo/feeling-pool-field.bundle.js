var FoFeelingPoolField = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/feelingPoolField.ts
  var feelingPoolField_exports = {};
  __export(feelingPoolField_exports, {
    bindFeelingPoolField: () => bindFeelingPoolField
  });
  var ATTRACT_RADIUS = 112;
  var STICK_RADIUS = 26;
  var HOVER_PAD = 12;
  var ALL_STATES = ["\u8BB0\u4E0B", "\u5728\u60F3", "\u7528\u4E0A", "\u653E\u4E00\u653E"];
  function hashUnit(id, salt) {
    let h = salt * 2654435761;
    for (let i = 0; i < id.length; i++) h = (h ^ id.charCodeAt(i) * 974411) >>> 0;
    return h % 1e4 / 1e4;
  }
  function reducedMotion(host) {
    if (host.closest(".fo-motion-off")) return true;
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  }
  function bindFeelingPoolField(host, feelings, opts) {
    const el = (tag, cls, attrs) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      }
      host.appendChild(node);
      return node;
    };
    const canvas = el("canvas", "fo-pool-field-canvas", { "aria-hidden": "true" });
    const tip = el("div", "fo-pool-field-tip");
    const legend = el("div", "fo-pool-legend", { "data-fo-pool-legend": "1" });
    const legendItems = [
      { state: "\u8BB0\u4E0B", label: "\u8BB0\u4E0B", cls: "is-inbox" },
      { state: "\u5728\u60F3", label: "\u5728\u60F3", cls: "is-think" },
      { state: "\u7528\u4E0A", label: "\u7528\u4E0A", cls: "is-used" },
      { state: "\u653E\u4E00\u653E", label: "\u653E\u4E00\u653E", cls: "is-later" }
    ];
    for (const item of legendItems) {
      const chip = document.createElement("span");
      chip.className = `fo-pool-legend-item ${item.cls}`;
      chip.setAttribute("data-fo-pool-state", item.state);
      const dot = document.createElement("span");
      dot.className = "fo-pool-legend-dot";
      dot.setAttribute("aria-hidden", "true");
      const lab = document.createElement("span");
      lab.textContent = item.label;
      chip.appendChild(dot);
      chip.appendChild(lab);
      legend.appendChild(chip);
    }
    let seed = 1234567;
    const rnd = () => {
      seed = seed * 16807 % 2147483647;
      return seed / 2147483647;
    };
    const dust = Array.from({ length: 220 }, () => ({
      x: rnd(),
      y: rnd(),
      r: 0.5 + rnd() * 1.2,
      a: 0.1 + rnd() * 0.28,
      vx: (rnd() - 0.5) * 12e-5,
      vy: (rnd() - 0.5) * 12e-5,
      ox: 0,
      oy: 0,
      ovx: 0,
      ovy: 0
    }));
    const ambient = ALL_STATES.flatMap(
      (state) => Array.from({ length: 4 }, () => ({
        x: 0.06 + rnd() * 0.88,
        y: 0.12 + rnd() * 0.76,
        vx: (rnd() - 0.5) * 3e-4,
        vy: (rnd() - 0.5) * 24e-5,
        r: 5 + rnd() * 3,
        a: 1,
        state,
        label: state,
        seed: rnd() * Math.PI * 2,
        ox: 0,
        oy: 0,
        ovx: 0,
        ovy: 0
      }))
    );
    const actors = feelings.slice(0, 48).map((f) => {
      const id = f.id || f.path;
      return {
        id,
        label: f.text.slice(0, 24),
        state: f.status,
        x: 0.06 + hashUnit(id, 11) * 0.88,
        y: 0.14 + hashUnit(id, 29) * 0.72,
        vx: (hashUnit(id, 3) < 0.5 ? -1 : 1) * 3e-5,
        vy: (hashUnit(id, 5) < 0.5 ? -1 : 1) * 25e-6,
        r: 6 + hashUnit(id, 7) * 3,
        a: 1,
        seed: hashUnit(id, 37) * Math.PI * 2,
        ox: 0,
        oy: 0,
        ovx: 0,
        ovy: 0
      };
    });
    let ctx = null;
    let width = 0;
    let height = 0;
    let raf = 0;
    let disposed = false;
    let paused = false;
    let last = 0;
    let pointer = null;
    let hover = null;
    let locked = null;
    const motionOn = opts?.motion !== false;
    const palette = () => {
      const style = getComputedStyle(host);
      return {
        ink: style.getPropertyValue("--fo-ink").trim() || "#1c2420",
        red: style.getPropertyValue("--fo-accent").trim() || "#c0392b",
        paper: style.getPropertyValue("--fo-paper").trim() || "#f7f4ee"
      };
    };
    const ringXY = (ring) => ({
      x: ring.x * width + ring.ox,
      y: ring.y * height + ring.oy
    });
    const pickAttractTarget = (pool) => {
      if (!pointer || !pool.length) {
        locked = null;
        return null;
      }
      let under = null;
      let underD = Infinity;
      let near = null;
      let nearD = Infinity;
      for (const ring of pool) {
        const p = ringXY(ring);
        const d = Math.hypot(pointer.x - p.x, pointer.y - p.y);
        const hit = ring.r + HOVER_PAD;
        if (d <= hit && d < underD) {
          under = ring;
          underD = d;
        }
        if (d <= ATTRACT_RADIUS && d < nearD) {
          near = ring;
          nearD = d;
        }
      }
      locked = under || near;
      return locked;
    };
    const attract = (item, x, y) => {
      if (!pointer) return false;
      const dx = pointer.x - x;
      const dy = pointer.y - y;
      const distance = Math.hypot(dx, dy);
      if (distance > ATTRACT_RADIUS) return false;
      if (distance < 0.01) return true;
      const proximity = Math.max(0, (ATTRACT_RADIUS - distance) / ATTRACT_RADIUS);
      const speed = Math.min(1, Math.hypot(pointer.vx, pointer.vy) / 20);
      const pull = proximity * (0.26 + speed * 0.16) * (distance < STICK_RADIUS ? 1.25 : 0.9);
      item.ovx += dx / distance * pull;
      item.ovy += dy / distance * pull;
      if (distance < STICK_RADIUS) {
        const targetOx = pointer.x - (x - item.ox);
        const targetOy = pointer.y - (y - item.oy);
        item.ox += (targetOx - item.ox) * 0.11;
        item.oy += (targetOy - item.oy) * 0.11;
        item.ovx *= 0.8;
        item.ovy *= 0.8;
        return true;
      }
      return false;
    };
    const spring = (item, stick = false) => {
      const k = stick ? 0.026 : 0.06;
      const damp = stick ? 0.89 : 0.86;
      item.ovx = (item.ovx - item.ox * k) * damp;
      item.ovy = (item.ovy - item.oy * k) * damp;
      item.ox += item.ovx;
      item.oy += item.ovy;
      const max = stick ? 54 : 56;
      const away = Math.hypot(item.ox, item.oy);
      if (away > max) {
        item.ox *= max / away;
        item.oy *= max / away;
      }
    };
    const bounce = (item) => {
      if (item.x < 0.04 && item.vx < 0 || item.x > 0.96 && item.vx > 0)
        item.vx *= -1;
      if (item.y < 0.1 && item.vy < 0 || item.y > 0.9 && item.vy > 0)
        item.vy *= -1;
    };
    const sway = (seed2, amount = 1, time = 0) => {
      if (reducedMotion(host) || !motionOn) return { x: 0, y: 0 };
      return {
        x: Math.sin(time * 34e-5 + seed2) * 10 * amount,
        y: Math.cos(time * 29e-5 + seed2 * 2) * 7 * amount
      };
    };
    const drawRing = (x, y, radius, state, colors, isHover) => {
      if (!ctx) return;
      ctx.globalAlpha = state === "\u653E\u4E00\u653E" ? 0.55 : 0.86;
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = colors.ink;
      ctx.fillStyle = colors.ink;
      ctx.setLineDash(isHover ? [3, 3] : []);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      if (state === "\u7528\u4E0A") ctx.fill();
      else ctx.stroke();
      if (state === "\u5728\u60F3") {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.setLineDash([]);
      if (isHover) {
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1;
        ctx.strokeStyle = colors.red;
        ctx.beginPath();
        ctx.arc(x, y, radius + 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    };
    const resize = () => {
      const rect = host.getBoundingClientRect();
      width = Math.max(0, Math.round(rect.width));
      height = Math.max(0, Math.round(rect.height));
      if (width < 2 || height < 2) return;
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx = canvas.getContext("2d");
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (now, step) => {
      if (!ctx || width < 2 || height < 2) return;
      const colors = palette();
      const moving = step && !reducedMotion(host) && motionOn && !paused;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = colors.ink;
      for (const particle of dust) {
        if (step && moving) {
          particle.x = (particle.x + particle.vx + 1) % 1;
          particle.y = (particle.y + particle.vy + 1) % 1;
          spring(particle, false);
        }
        ctx.globalAlpha = particle.a;
        ctx.beginPath();
        ctx.arc(
          particle.x * width + particle.ox,
          particle.y * height + particle.oy,
          particle.r,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      const budget = Math.max(ALL_STATES.length * 2, ambient.length - actors.length);
      const ambientLive = [];
      for (const state of ALL_STATES) {
        const ofType = ambient.filter((r) => r.state === state);
        ambientLive.push(...ofType.slice(0, Math.max(2, Math.floor(budget / ALL_STATES.length))));
      }
      const attractPool = ambientLive.concat(actors);
      const target = step && moving ? pickAttractTarget(attractPool) : locked && pointer ? locked : null;
      if (!pointer) locked = null;
      hover = null;
      for (const actor of ambientLive) {
        if (step && moving) {
          actor.x += actor.vx;
          actor.y += actor.vy;
          bounce(actor);
          let stuck = false;
          if (actor === target) {
            const px = actor.x * width + actor.ox;
            const py = actor.y * height + actor.oy;
            stuck = attract(actor, px, py);
          }
          spring(actor, stuck);
        }
        const s = sway(actor.seed, 1, now);
        const rx = actor.x * width + actor.ox + s.x;
        const ry = actor.y * height + actor.oy + s.y;
        const near = actor === target;
        if (near) hover = actor;
        drawRing(rx, ry, actor.r, actor.state, colors, near);
      }
      for (const actor of actors) {
        if (step && moving) {
          actor.x += actor.vx;
          actor.y += actor.vy;
          bounce(actor);
          let stuck = false;
          if (actor === target) {
            const px = actor.x * width + actor.ox;
            const py = actor.y * height + actor.oy;
            stuck = attract(actor, px, py);
          }
          spring(actor, stuck);
        }
        const s = sway(actor.seed, 1.1, now);
        const x = actor.x * width + actor.ox + s.x;
        const y = actor.y * height + actor.oy + s.y;
        const isHover = actor === target;
        if (isHover) hover = actor;
        drawRing(x, y, actor.r, actor.state, colors, isHover);
      }
      if (hover) {
        tip.textContent = hover.label || hover.state;
        tip.classList.add("is-on");
        tip.style.left = `${Math.min(width - 120, Math.max(8, hover.x * width + hover.ox))}px`;
        tip.style.top = `${Math.max(8, hover.y * height + hover.oy - 28)}px`;
      } else {
        tip.classList.remove("is-on");
        tip.textContent = "";
      }
    };
    const tick = (now) => {
      raf = 0;
      if (disposed) return;
      const delta = last ? Math.min(34, now - last) : 16;
      last = now;
      const animate = !paused && motionOn && !reducedMotion(host);
      draw(now, animate);
      if (animate) raf = requestAnimationFrame(tick);
    };
    const kick = () => {
      if (disposed || raf) return;
      raf = requestAnimationFrame(tick);
    };
    const onPointerMove = (ev) => {
      if (ev.pointerType === "touch") return;
      const rect = canvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      if (pointer) {
        pointer.vx = x - pointer.x;
        pointer.vy = y - pointer.y;
        pointer.x = x;
        pointer.y = y;
      } else {
        pointer = { x, y, vx: 0, vy: 0 };
      }
      kick();
    };
    const onPointerLeave = () => {
      pointer = null;
      locked = null;
      tip.classList.remove("is-on");
    };
    resize();
    draw(performance.now(), false);
    kick();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      resize();
      kick();
    }) : null;
    ro?.observe(host);
    host.addEventListener("pointermove", onPointerMove);
    host.addEventListener("pointerleave", onPointerLeave);
    return {
      destroy() {
        disposed = true;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        ro?.disconnect();
        host.removeEventListener("pointermove", onPointerMove);
        host.removeEventListener("pointerleave", onPointerLeave);
        canvas.remove();
        tip.remove();
        legend.remove();
      },
      pause() {
        paused = true;
      },
      resume() {
        paused = false;
        kick();
      }
    };
  }
  return __toCommonJS(feelingPoolField_exports);
})();

window.bindFeelingPoolField = FoFeelingPoolField.bindFeelingPoolField;
