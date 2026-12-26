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

// ---------- visuals: confetti rain from above the window, falling to the ground ----------
// User spec (2026-12-26): rain reaches above the window, falls past the bottom (ground),
// lasts ~15 s total, realistic (sway, flutter, varied sizes).
function spawnConfetti() {
  const canvas = document.createElement("canvas");
  canvas.className = "confetti-canvas";
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.appendChild(canvas);
  const g = canvas.getContext("2d");

  const parts = [];
  const spawn = (n, fromTop) => {
    for (let i = 0; i < n; i++) {
      parts.push({
        x: Math.random() * canvas.width,
        y: fromTop
          ? -20 - Math.random() * canvas.height * 0.6 // start above the visible window
          : -20 - Math.random() * 80,
        vy: 1.2 + Math.random() * 2.4,
        swayAmp: 0.4 + Math.random() * 1.4,
        swayFreq: 0.008 + Math.random() * 0.02,
        swayPhase: Math.random() * Math.PI * 2,
        w: 4 + Math.random() * 6,
        h: 7 + Math.random() * 9,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.22,
        tilt: Math.random() * Math.PI,
        vt: 0.05 + Math.random() * 0.1, // flutter (paper twist)
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        gone: false,
      });
    }
  };

  spawn(260, true);          // main rain, filling from above the window
  const secondWave = setTimeout(() => spawn(160, true), 2500); // late wave keeps it alive

  const start = performance.now();
  const DURATION = 15000; // user spec: 15 s total
  function frame(now) {
    const elapsed = now - start;
    g.clearRect(0, 0, canvas.width, canvas.height);
    let alive = 0;
    for (const p of parts) {
      if (p.gone) continue;
      p.vy += 0.045;                       // gravity, capped by drag below
      p.vy = Math.min(p.vy, 4.5);          // terminal velocity (paper, not stone)
      p.x += Math.sin(elapsed * p.swayFreq + p.swayPhase) * p.swayAmp;
      p.y += p.vy;
      p.rot += p.vr;
      p.tilt += p.vt;
      if (p.y > canvas.height + 40) { p.gone = true; continue; } // fell to the ground
      alive++;
      const squash = 0.4 + 0.6 * Math.abs(Math.sin(p.tilt));     // flutter twist
      g.save();
      g.globalAlpha = 0.95;
      g.translate(p.x, p.y);
      g.rotate(p.rot);
      g.scale(1, squash);
      g.fillStyle = p.color;
      g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      g.restore();
    }
    if ((alive > 0 || elapsed < 4000) && elapsed < DURATION) {
      requestAnimationFrame(frame);
    } else {
      clearTimeout(secondWave);
      canvas.remove();
    }
  }
  requestAnimationFrame(frame);
}