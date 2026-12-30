/* ============================================================================
 * music.js — Fleet Guesser ambient music module (window.FGMusic)
 * ----------------------------------------------------------------------------
 * Self-contained, procedurally generated ambient music for the Fleet Guesser
 * (Star Citizen ship guessing) game. Plain browser script: no modules, no
 * build step, no external assets, no network. Everything is synthesized with
 * the Web Audio API at runtime.
 *
 * MUSICAL DESIGN
 *   - Key/feel: D minor, calm and spacious ("hopeful-but-mysterious" space
 *     vibe, inspired by sweeping orchestral-ambient cues). No vocals.
 *   - Progression (i - VI - III - VII): Dm -> Bb -> F -> C, one chord every
 *     CHORD_DUR seconds (12 s at 60 BPM feel; a full cycle is 48 s).
 *   - Bowed strings: 4-note sustained voicing per chord, two slightly
 *     detuned sawtooth oscillators per note through a per-note lowpass,
 *     slow attack (~3 s) and long release (~4 s) so chords overlap legato.
 *     A slow LFO adds gentle vibrato on detune after the attack.
 *   - Sparse piano accents: triangle+sine voices with a ~10 ms attack and
 *     exponential decay, picked randomly from chord-tone/color pools on the
 *     beat grid (min 2-beat spacing, ~22% chance per eligible beat).
 *   - Wind/air bed: one looping white-noise buffer through a bandpass whose
 *     frequency is swept by a ~37 s LFO; kept very quiet.
 *
 * SCHEDULING (drift-free, loopable)
 *   - Classic lookahead scheduler: a setInterval tick (500 ms) schedules all
 *     events whose start time falls within LOOKAHEAD seconds of the audio
 *     clock. All event times are derived from exact AudioContext-clock
 *     timestamps (nextChordTime += CHORD_DUR), so timing never drifts and
 *     the progression loops seamlessly forever.
 *   - If the context stalls (tab sleep, laptop suspend), the scheduler
 *     resyncs by snapping nextChordTime forward instead of dumping a burst
 *     of past-dated events.
 *
 * PERFORMANCE
 *   - Hard voice cap (MAX_VOICES = 24). Every finished node is stopped and
 *     disconnected via onended, so nothing accumulates.
 *
 * MIX
 *   - All voices -> musicBus -> masterGain (~0.1 linear, roughly -20 dBFS
 *     feel) -> gentle master lowpass -> destination. A send feeds two
 *     damped feedback delay lines (0.37 s / 0.61 s) for a reverb-ish space.
 *   - Mute ramps masterGain to 0 (nodes are NOT torn down).
 *
 * API (call from a user gesture to satisfy autoplay policies)
 *   FGMusic.init()      lazily create the AudioContext + graph (gesture req.)
 *   FGMusic.start()     begin playback (also calls init(); resumes context)
 *   FGMusic.stop()      fade out, stop scheduler + wind, suspend context
 *   FGMusic.setMuted(b) ramp master to 0 / restore, without teardown
 *   FGMusic.isMuted()   current mute flag
 *   FGMusic.isStarted() whether the scheduler is running
 *   FGMusic.isSuspended() whether the AudioContext is blocked by the autoplay
 *                         policy (suspended; needs a user gesture to resume)
 * ==========================================================================*/
(function () {
  'use strict';

  if (typeof window === 'undefined') {
    return; // never executes in Node; keeps the file load-safe everywhere
  }

  /* ----------------------------- constants ------------------------------ */

  var BPM = 60;
  var BEAT = 60 / BPM;               // 1.0 s per beat
  var CHORD_BEATS = 12;              // chord changes every 12 beats
  var CHORD_DUR = CHORD_BEATS * BEAT;// 12 s per chord
  var LOOKAHEAD = 2.5;               // schedule events up to 2.5 s ahead
  var TICK_MS = 500;                 // scheduler wake-up interval
  var MAX_VOICES = 24;               // simultaneous-voice cap
  var MASTER_LEVEL = 0.1;            // ~ -20 dBFS feel
  var MUTE_RAMP = 0.4;               // seconds for mute/unmute ramp
  var STRING_ATK = 3.0;              // bowed-string attack (s)
  var STRING_REL = 4.0;              // bowed-string release (s)
  var STRING_DUR = CHORD_DUR + STRING_REL; // overlap into next chord
  var PIANO_DECAY = 2.8;             // piano exponential decay (s)

  /* D minor: i - VI - III - VII. MIDI note numbers (60 = C4). */
  var PROGRESSION = [
    [50, 57, 62, 65],  // Dm  (D3 A3 D4 F4)
    [46, 53, 58, 62],  // Bb  (Bb2 F3 Bb3 D4)
    [45, 53, 60, 65],  // F   (A2 F3 C4 F4)
    [48, 55, 60, 64]   // C   (C3 G3 C4 E4)
  ];

  /* Piano accent pools: chord tones + gentle colors, one octave up. */
  var PIANO_POOLS = [
    [69, 72, 74, 77],  // over Dm:  A4 C5 D5 F5
    [65, 70, 72, 74],  // over Bb:  F4 Bb4 C5 D5
    [65, 69, 72, 76],  // over F:   F4 A4 C5 E5
    [64, 67, 72, 76]   // over C:   E4 G4 C5 E5
  ];

  /* ------------------------------- state -------------------------------- */

  var ctx = null;            // AudioContext (created lazily in init())
  var musicBus = null;       // where all voices connect
  var masterGain = null;     // mute/volume point
  var windSource = null;     // noise BufferSource for the wind bed
  var windNodes = null;      // [source, lfo, filter, gain] for cleanup
  var timerId = null;        // setInterval id
  var started = false;
  var muted = false;
  var nextChordTime = 0;     // AudioContext time of next chord start
  var chordIndex = 0;        // position in the progression
  var voices = [];           // {end: seconds} of scheduled voices

  /* ------------------------------ helpers ------------------------------- */

  function mtof(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function now() {
    return ctx.currentTime;
  }

  /* Remove finished voices from the tracking list (bounds memory/CPU). */
  function prune(t) {
    for (var i = voices.length - 1; i >= 0; i--) {
      if (voices[i].end <= t) {
        voices.splice(i, 1);
      }
    }
  }

  /* Reserve a voice slot for `dur` seconds; false if the cap is reached. */
  function alloc(dur) {
    prune(now());
    if (voices.length >= MAX_VOICES) {
      return false;
    }
    voices.push({ end: now() + dur });
    return true;
  }

  /* --------------------------- graph construction ----------------------- */

  function buildGraph() {
    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : MASTER_LEVEL;

    var masterLP = ctx.createBiquadFilter();
    masterLP.type = 'lowpass';
    masterLP.frequency.value = 9000; // gentle top-end roll-off
    masterLP.connect(ctx.destination);
    masterGain.connect(masterLP);

    musicBus = ctx.createGain();
    musicBus.gain.value = 1;
    musicBus.connect(masterGain);

    /* Reverb-ish space: two damped feedback delay lines fed by one send. */
    var send = ctx.createGain();
    send.gain.value = 0.5;
    musicBus.connect(send);

    var delayTimes = [0.37, 0.61];
    var feedbacks = [0.42, 0.38];
    for (var i = 0; i < delayTimes.length; i++) {
      var d = ctx.createDelay(2);
      d.delayTime.value = delayTimes[i];

      var fb = ctx.createGain();
      fb.gain.value = feedbacks[i];

      var damp = ctx.createBiquadFilter(); // darkens each repeat
      damp.type = 'lowpass';
      damp.frequency.value = 2200;

      var wet = ctx.createGain();
      wet.gain.value = 0.5;

      send.connect(d);
      d.connect(fb);
      fb.connect(damp);
      damp.connect(d);      // feedback loop
      d.connect(wet);
      wet.connect(masterGain); // wet path respects mute
    }
  }

  /* ------------------------------- voices ------------------------------- */

  /* One bowed-string note: two detuned saws -> lowpass -> slow envelope,
   * with a gentle vibrato LFO that fades in after the attack. */
  function playStringNote(midi, t, dur) {
    var freq = mtof(midi);

    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 850 + (midi % 5) * 40; // slight variety per note
    lp.Q.value = 0.6;

    var g = ctx.createGain();
    g.gain.value = 0;

    var o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = freq;
    o1.detune.value = -5;

    var o2 = ctx.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.value = freq;
    o2.detune.value = 6;

    var lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 4.2 + Math.random();
    var lfoGain = ctx.createGain();
    lfoGain.gain.value = 0;
    lfo.connect(lfoGain);
    lfoGain.connect(o1.detune);
    lfoGain.connect(o2.detune);

    o1.connect(lp);
    o2.connect(lp);
    lp.connect(g);
    g.connect(musicBus);

    /* Envelope: slow attack, hold, long release overlapping next chord. */
    var peak = 0.055;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + STRING_ATK);
    g.gain.setValueAtTime(peak, t + dur - STRING_REL);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);

    /* Vibrato swells in after the attack. */
    lfoGain.gain.setValueAtTime(0, t);
    lfoGain.gain.linearRampToValueAtTime(3.5, t + STRING_ATK);

    o1.start(t);
    o2.start(t);
    lfo.start(t);
    o1.stop(t + dur + 0.05);
    o2.stop(t + dur + 0.05);
    lfo.stop(t + dur + 0.05);

    var nodes = [o1, o2, lfo, lfoGain, lp, g];
    o1.onended = function () {
      for (var i = 0; i < nodes.length; i++) {
        try { nodes[i].disconnect(); } catch (e) { /* already gone */ }
      }
    };
  }

  /* One sparse piano accent: fast attack, exponential decay. */
  function playPianoNote(midi, t) {
    var freq = mtof(midi);

    var o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq;

    var shimmer = ctx.createOscillator(); // quiet octave-up sine
    shimmer.type = 'sine';
    shimmer.frequency.value = freq * 2;
    var shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.22;

    var g = ctx.createGain();
    var peak = 0.09;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + PIANO_DECAY);

    o.connect(g);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(g);
    g.connect(musicBus);

    var dur = PIANO_DECAY + 0.2;
    o.start(t);
    shimmer.start(t);
    o.stop(t + dur);
    shimmer.stop(t + dur);

    var nodes = [o, shimmer, shimmerGain, g];
    o.onended = function () {
      for (var i = 0; i < nodes.length; i++) {
        try { nodes[i].disconnect(); } catch (e) { /* already gone */ }
      }
    };
  }

  /* Wind/air bed: looping filtered noise with a very slow bandpass sweep. */
  function startWind() {
    if (windSource) {
      return;
    }

    var seconds = 4;
    var length = Math.floor(seconds * ctx.sampleRate);
    var buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    var src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 500;
    bp.Q.value = 0.8;

    var lfo = ctx.createOscillator(); // ~37 s sweep period
    lfo.type = 'sine';
    lfo.frequency.value = 1 / 37;
    var lfoGain = ctx.createGain();
    lfoGain.gain.value = 260;
    lfo.connect(lfoGain);
    lfoGain.connect(bp.frequency);

    var g = ctx.createGain();
    g.gain.setValueAtTime(0, now());
    g.gain.linearRampToValueAtTime(0.014, now() + 6); // fade the bed in

    src.connect(bp);
    bp.connect(g);
    g.connect(musicBus);

    src.start();
    lfo.start();

    windSource = src;
    windNodes = [src, lfo, lfoGain, bp, g];
    voices.push({ end: Infinity }); // reserve one slot while the bed plays
  }

  function stopWind() {
    if (!windSource) {
      return;
    }
    var t = now();
    try {
      windNodes[4].gain.cancelScheduledValues(t);
      windNodes[4].gain.setValueAtTime(windNodes[4].gain.value, t);
      windNodes[4].gain.linearRampToValueAtTime(0, t + 0.5);
    } catch (e) { /* ignore */ }
    try { windSource.stop(t + 0.6); } catch (e) { /* ignore */ }
    try { windNodes[1].stop(t + 0.6); } catch (e) { /* ignore */ }
    var nodes = windNodes;
    windSource = null;
    windNodes = null;
    setTimeout(function () {
      for (var i = 0; i < nodes.length; i++) {
        try { nodes[i].disconnect(); } catch (e) { /* ignore */ }
      }
      /* free the reserved voice slot */
      for (var j = voices.length - 1; j >= 0; j--) {
        if (voices[j].end === Infinity) {
          voices.splice(j, 1);
        }
      }
    }, 700);
  }

  /* ----------------------------- scheduler ------------------------------ */

  function scheduleChord(t, idx) {
    var chord = PROGRESSION[idx % PROGRESSION.length];
    var pool = PIANO_POOLS[idx % PIANO_POOLS.length];
    var i;

    /* Sustained string voicing (thin gracefully if the cap is hit). */
    var played = 0;
    for (i = 0; i < chord.length; i++) {
      if (alloc(STRING_DUR)) {
        playStringNote(chord[i], t, STRING_DUR);
        played++;
      }
    }
    if (played === 0) {
      return; // fully capped: skip piano accents for this chord
    }

    /* Sparse piano accents on the beat grid inside this chord. */
    var lastBeat = -8; // allow an early accent
    for (var b = 0; b < CHORD_BEATS; b++) {
      var bt = t + b * BEAT;
      if (bt < now()) {
        continue; // safety: never schedule into the past
      }
      var chance = (b - lastBeat >= 2) ? 0.22 : 0;
      if (Math.random() < chance) {
        if (alloc(PIANO_DECAY + 0.4)) {
          var note = pool[Math.floor(Math.random() * pool.length)];
          playPianoNote(note, bt);
        }
        lastBeat = b;
      }
    }
  }

  function tick() {
    if (!started || !ctx) {
      return;
    }
    var t = now();
    prune(t);

    /* Resync after a stall (tab sleep etc.): snap forward instead of
     * dumping a burst of past-dated chords. */
    if (nextChordTime < t - 1) {
      nextChordTime = t + 0.2;
    }

    while (nextChordTime < t + LOOKAHEAD) {
      scheduleChord(nextChordTime, chordIndex);
      chordIndex++;
      nextChordTime += CHORD_DUR; // exact audio-clock stepping: no drift
    }
  }

  /* -------------------------------- API --------------------------------- */

  function init() {
    if (ctx) {
      return true;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      return false;
    }
    try {
      ctx = new AC();
    } catch (e) {
      ctx = null;
      return false;
    }
    buildGraph();
    return true;
  }

  function start() {
    if (!init()) {
      return false;
    }
    if (ctx.state === 'suspended' && ctx.resume) {
      ctx.resume();
    }
    if (started) {
      return true;
    }
    started = true;

    /* Restore level (a previous stop() may have ramped it down). */
    var t = now();
    masterGain.gain.cancelScheduledValues(t);
    masterGain.gain.setValueAtTime(muted ? 0 : MASTER_LEVEL, t);

    nextChordTime = t + 0.15;
    chordIndex = 0;
    startWind();
    timerId = setInterval(tick, TICK_MS);
    tick(); // schedule the first chord immediately
    return true;
  }

  function stop() {
    if (!ctx || !started) {
      return;
    }
    started = false;
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }

    var t = now();
    masterGain.gain.cancelScheduledValues(t);
    masterGain.gain.setValueAtTime(masterGain.gain.value, t);
    masterGain.gain.linearRampToValueAtTime(0.0001, t + 0.8);
    stopWind();

    /* Suspend after the fade so a stopped module costs ~nothing; the graph
     * is kept so start() can resume instantly. */
    var c = ctx;
    setTimeout(function () {
      if (c && c.state === 'running' && c.suspend) {
        c.suspend();
      }
    }, 900);
  }

  function setMuted(m) {
    muted = !!m;
    if (!ctx || !masterGain) {
      return;
    }
    var t = now();
    masterGain.gain.cancelScheduledValues(t);
    masterGain.gain.setValueAtTime(masterGain.gain.value, t);
    masterGain.gain.linearRampToValueAtTime(muted ? 0 : MASTER_LEVEL, t + MUTE_RAMP);
  }

  function isMuted() {
    return muted;
  }

  function isStarted() {
    return started;
  }

  /* True while the AudioContext exists but is NOT running — after a page
   * refresh the browser autoplay policy keeps it suspended until the first
   * user gesture (user report 2026-12-30: music stopped after refresh). */
  function isSuspended() {
    return !!ctx && ctx.state !== 'running';
  }

  window.FGMusic = {
    init: init,
    start: start,
    stop: stop,
    setMuted: setMuted,
    isMuted: isMuted,
    isStarted: isStarted,
    isSuspended: isSuspended
  };
})();