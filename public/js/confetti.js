// confetti.js — full-window confetti celebration + synthesized confetti-tube pop.
// No external assets/libraries: particles on a canvas, sound via WebAudio (user feature 2026-12-26).

const COLORS = ["#e63946", "#f4a261", "#2a9d8f", "#e9c46a", "#4fa3e3", "#9b5de5", "#f15bb5", "#00f5d4"];

/** One confetti explosion burst + pop sound. Call on win. */
export function playCelebration() {
  playPopSound();
  spawnConfetti();
}

// Concurrent running celebrations; the results-screen 🎉 buttons cap at 3 (user spec 2026-12-27)
let activeInstances = 0;
export function confettiActive() {
  return activeInstances;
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

// ---------- visuals: confetti EXPLOSION, like the reference celebration video ----------
// Radial bursts from two bottom corners + centre (fast, wide cone), pieces spin and flutter,
// decelerate, then rain down past the bottom (ground). ~15 s total (user spec 2026-12-26).
function spawnConfetti() {
  activeInstances++;
  const canvas = document.createElement("canvas");
  canvas.className = "confetti-canvas";
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.appendChild(canvas);
  const g = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;

  const parts = [];
  const burst = (ox, oy, n, dir, spread, speedMin, speedMax) => {
    for (let i = 0; i < n; i++) {
      const angle = dir + (Math.random() - 0.5) * spread;
      const speed = speedMin + Math.random() * (speedMax - speedMin);
      parts.push({
        x: ox, y: oy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        swayAmp: 0.5 + Math.random() * 1.5, // fluttering fall like Confetti.gif
        swayFreq: 0.006 + Math.random() * 0.016,
        swayPhase: Math.random() * Math.PI * 2,
        w: 3 + Math.random() * 4, // small dense pieces, gif-like
        h: 5 + Math.random() * 6,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        tilt: Math.random() * Math.PI,
        vt: 0.06 + Math.random() * 0.12, // flutter (paper twist)
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        gone: false,
      });
    }
  };

  // One celebration moment only (user feedback 2026-12-27): no delayed second wave.
  // The two cannons fire from the window CORNERS with higher launch speeds so the
  // pieces reach further; a centre pop adds volume at the same instant.
  // Steeper angles (~80°/100°) and higher speeds so the arcs reach the TOP of the
  // window (user feedback 2026-12-27)
  burst(0, H, 200, -Math.PI / 2 + 0.35, 0.9, 26, 46);   // bottom-left corner, steeply up-right
  burst(W, H, 200, -Math.PI / 2 - 0.35, 0.9, 26, 46);   // bottom-right corner, steeply up-left
  burst(W * 0.5, H * 0.55, 160, -Math.PI / 2, Math.PI * 1.6, 12, 28); // centre pop

  const start = performance.now();
  const DURATION = 20000; // last longer (user feedback 2026-12-27)
  function frame(now) {
    const elapsed = now - start;
    g.clearRect(0, 0, W, H);
    let alive = 0;
    for (const p of parts) {
      if (p.gone) continue;
      p.vx *= 0.98;                  // lighter horizontal drag: the burst reaches further...
      p.vy = p.vy * 0.95 + 0.07;     // ...then settles into a SLOWER fluttering fall
                                     // (terminal ~1.4 px/frame) towards and past the ground
      p.x += p.vx + Math.sin(elapsed * p.swayFreq + p.swayPhase) * p.swayAmp;
      p.y += p.vy;
      p.rot += p.vr;
      p.tilt += p.vt;
      if (p.y > H + 60 || p.x < -60 || p.x > W + 60) { p.gone = true; continue; }
      alive++;
      const squash = 0.4 + 0.6 * Math.abs(Math.sin(p.tilt)); // flutter twist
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
      canvas.remove();
      activeInstances--;
    }
  }
  requestAnimationFrame(frame);
}