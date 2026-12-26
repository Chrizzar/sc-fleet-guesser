// confetti.js — full-window confetti celebration + synthesized confetti-tube pop.
// No external assets/libraries: particles on a canvas, sound via WebAudio (user feature 2026-12-26).

const COLORS = ["#e63946", "#f4a261", "#2a9d8f", "#e9c46a", "#4fa3e3", "#9b5de5", "#f15bb5", "#00f5d4"];

/** One confetti explosion burst + pop sound. Call on win. */
export function playCelebration() {
  playPopSound();
  spawnConfetti();
}

// ---------- audio: realistic-ish confetti tube explosion, fading out ----------
function playPopSound() {
  try {
    const ctx = new (window.AudioContext ?? window.webkitAudioContext)();
    const t0 = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);

    // Noise burst (the "pff/crack" of the charge)
    const dur = 1.2;
    const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(2400, t0);
    bp.frequency.exponentialRampToValueAtTime(700, t0 + dur);
    bp.Q.value = 0.8;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.9, t0);
    nGain.gain.exponentialRampToValueAtTime(0.001, t0 + dur); // fade out
    noise.connect(bp).connect(nGain).connect(master);
    noise.start(t0);
    noise.stop(t0 + dur);

    // Low "whump" (tube body)
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(150, t0);
    osc.frequency.exponentialRampToValueAtTime(50, t0 + 0.35);
    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.7, t0);
    oGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.4);
    osc.connect(oGain).connect(master);
    osc.start(t0);
    osc.stop(t0 + 0.45);

    // Sparkle tail
    const spark = ctx.createBufferSource();
    spark.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 5000;
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.25, t0 + 0.05);
    sGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.9);
    spark.connect(hp).connect(sGain).connect(master);
    spark.start(t0 + 0.05);
    spark.stop(t0 + 1.0);

    setTimeout(() => ctx.close().catch(() => {}), 2000);
  } catch {
    /* audio unavailable (autoplay policy etc.) — confetti still plays */
  }
}

// ---------- visuals: canvas particle explosion ----------
function spawnConfetti() {
  const canvas = document.createElement("canvas");
  canvas.className = "confetti-canvas";
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.appendChild(canvas);
  const g = canvas.getContext("2d");

  const parts = [];
  const burst = (x, y, n, spread) => {
    for (let i = 0; i < n; i++) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * spread;
      const speed = 6 + Math.random() * 9;
      parts.push({
        x, y,
        vx: Math.cos(angle) * speed * (0.6 + Math.random() * 0.8),
        vy: Math.sin(angle) * speed,
        w: 5 + Math.random() * 6,
        h: 8 + Math.random() * 8,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        life: 1,
        decay: 0.0012 + Math.random() * 0.002, // slower fall = longer celebration
      });
    }
  };

  // Two side cannons + one centre pop (like the reference video's explosion)
  burst(canvas.width * 0.15, canvas.height * 0.95, 90, 1.1);
  burst(canvas.width * 0.85, canvas.height * 0.95, 90, 1.1);
  burst(canvas.width * 0.5, canvas.height * 0.35, 120, Math.PI * 2);

  const start = performance.now();
  function frame(now) {
    const elapsed = now - start;
    g.clearRect(0, 0, canvas.width, canvas.height);
    let alive = 0;
    for (const p of parts) {
      if (p.life <= 0) continue;
      alive++;
      p.vy += 0.18; // gravity
      p.vx *= 0.985; // drag
      p.vy *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      p.life -= p.decay;
      g.save();
      g.globalAlpha = Math.max(0, Math.min(1, p.life * 1.4));
      g.translate(p.x, p.y);
      g.rotate(p.rot);
      g.fillStyle = p.color;
      g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      g.restore();
    }
    if (alive > 0 && elapsed < 12000) {
      requestAnimationFrame(frame);
    } else {
      canvas.remove();
    }
  }
  requestAnimationFrame(frame);
}