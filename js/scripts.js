(function () {
  "use strict";

  // Console Easter Egg
  (function () {
    const titleStyles = [
      "color: #ffffff",
      "background: #09090b",
      "border: 1px solid rgba(255, 255, 255, 0.16)",
      "padding: 12px 20px",
      "font-size: 18px",
      "font-weight: bold",
      "border-radius: 6px",
      "text-shadow: 0 1px 0 #000",
      "line-height: 1.5",
    ].join(";");

    console.log("%cMade with \u2665\uFE0E by NexiLune", titleStyles);
  })();

  const reducedMotion =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const isTouch =
    "ontouchstart" in window ||
    navigator.maxTouchPoints > 0 ||
    (window.matchMedia && window.matchMedia("(hover: none)").matches);

  let injectShockwave = null;

  function clamp(v, lo, hi) {
    return Math.min(Math.max(v, lo), hi);
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function createSoundEngine() {
    const SCALE = [293.66, 349.23, 440.0, 523.25, 659.25, 783.99, 880.0];
    const HOVER_NOTES = [659.25, 783.99, 880.0];
    const HOVER_PANS = [-0.22, 0, 0.22];

    let muted = false;
    try {
      muted = localStorage.getItem("nexilune_muted") === "1";
    } catch (_) {}

    let ctx = null;
    let masterGain = null;
    let compressor = null;
    let dryBus = null;
    let wetBus = null;
    let noiseBuf = null;

    let unlocked = false;
    let eventsPlayed = 0;
    let lastEvent = "";
    let holdLockCount = 0;
    let spinPeakGain = 0;
    let spinTickCount = 0;
    let spinActiveGain = 0;
    let spinSmooth = 0;
    let noteStep = 0;
    let lastHoverAt = 0;

    let holdState = null;

    let spinSub = null;

    const record = (name) => {
      eventsPlayed++;
      lastEvent = name;
    };

    const ensureContext = () => {
      if (ctx) {
        try {
          if (ctx.state === "suspended") {
            const p = ctx.resume();
            if (p && p.then) {
              p.then(() => {
                unlocked = ctx && ctx.state === "running";
              }).catch(() => {});
            }
          }
          unlocked = ctx.state === "running";
        } catch (_) {}
        return ctx;
      }

      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;

      try {
        ctx = new AC();
        const t = ctx.currentTime;
        masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(muted ? 0.0001 : 0.78, t);

        compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-14, t);
        compressor.knee.setValueAtTime(18, t);
        compressor.ratio.setValueAtTime(4, t);
        compressor.attack.setValueAtTime(0.005, t);
        compressor.release.setValueAtTime(0.14, t);
        compressor.connect(masterGain);
        masterGain.connect(ctx.destination);

        dryBus = ctx.createGain();
        dryBus.gain.setValueAtTime(0.86, t);
        dryBus.connect(compressor);

        wetBus = ctx.createGain();
        wetBus.gain.setValueAtTime(0.28, t);
        const convolver = ctx.createConvolver();
        const irLen = Math.floor(ctx.sampleRate * 1.55);
        const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
          const data = irBuf.getChannelData(ch);
          let lp = 0;
          for (let i = 0; i < irLen; i++) {
            const env =
              Math.pow(1 - i / irLen, 2.6) * Math.exp(-2.8 * (i / irLen));
            lp = lp * 0.72 + (Math.random() * 2 - 1) * 0.28;
            data[i] = lp * env;
          }
        }
        convolver.buffer = irBuf;
        wetBus.connect(convolver);
        convolver.connect(compressor);

        const nLen = Math.floor(ctx.sampleRate * 1.5);
        noiseBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
        const nData = noiseBuf.getChannelData(0);
        for (let i = 0; i < nLen; i++) {
          nData[i] = Math.random() * 2 - 1;
        }

        if (ctx.state === "suspended") {
          const p = ctx.resume();
          if (p && p.then) {
            p.then(() => {
              unlocked = ctx && ctx.state === "running";
            }).catch(() => {});
          }
        }
        unlocked = ctx.state === "running";
      } catch (_) {
        return null;
      }
      return ctx;
    };

    const makePanner = (nx, customPan) => {
      const panVal =
        customPan != null
          ? clamp(customPan, -0.7, 0.7)
          : clamp(((nx == null ? 0.5 : nx) * 2 - 1) * 0.65, -0.7, 0.7);
      let node;
      if (ctx.createStereoPanner) {
        node = ctx.createStereoPanner();
        node.pan.setValueAtTime(panVal, ctx.currentTime);
      } else {
        node = ctx.createGain();
      }
      node.connect(dryBus);
      node.connect(wetBus);
      return node;
    };

    const playTone = (freq, peakGain, attack, decay, dest, startTime, type) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, startTime);
      g.gain.setValueAtTime(0.0001, startTime);
      g.gain.linearRampToValueAtTime(
        Math.max(0.0002, peakGain),
        startTime + attack
      );
      g.gain.exponentialRampToValueAtTime(0.0001, startTime + attack + decay);
      osc.connect(g);
      g.connect(dest);
      osc.start(startTime);
      osc.stop(startTime + attack + decay + 0.03);
    };

    const stopHold = () => {
      if (!ctx || !holdState) return;
      const hs = holdState;
      holdState = null;
      try {
        const t = ctx.currentTime;
        hs.gains.forEach((g) => g.gain.setTargetAtTime(0.0001, t, 0.025));
        setTimeout(() => {
          try {
            hs.oscs.forEach((o) => {
              o.stop();
              o.disconnect();
            });
            hs.gains.forEach((g) => g.disconnect());
            hs.flt.disconnect();
            hs.dryTap.disconnect();
            hs.wetTap.disconnect();
            hs.pan.disconnect();
          } catch (_) {}
        }, 140);
      } catch (_) {}
    };

    const startHold = (nx) => {
      const c = ensureContext();
      if (!c) return;
      stopHold();
      if (muted) return;
      try {
        const t = c.currentTime;
        const flt = c.createBiquadFilter();
        flt.type = "lowpass";
        flt.frequency.setValueAtTime(900, t);
        flt.Q.setValueAtTime(0.7, t);

        const panVal = clamp(((nx == null ? 0.5 : nx) * 2 - 1) * 0.65, -0.7, 0.7);
        const pan = c.createStereoPanner ? c.createStereoPanner() : c.createGain();
        if (pan.pan) pan.pan.setValueAtTime(panVal, t);

        const dryTap = c.createGain();
        dryTap.gain.setValueAtTime(0.35, t);
        const wetTap = c.createGain();
        wetTap.gain.setValueAtTime(1.0, t);

        flt.connect(pan);
        pan.connect(dryTap);
        pan.connect(wetTap);
        dryTap.connect(dryBus);
        wetTap.connect(wetBus);

        const freqs = [146.83, 147.4, 220.0, 329.63, 659.25];
        const oscs = [];
        const gains = [];
        freqs.forEach((f) => {
          const osc = c.createOscillator();
          osc.type = "sine";
          osc.frequency.setValueAtTime(f, t);
          const g = c.createGain();
          g.gain.setValueAtTime(0.0001, t);
          osc.connect(g);
          g.connect(flt);
          osc.start(t);
          oscs.push(osc);
          gains.push(g);
        });

        holdState = { oscs, gains, flt, pan, dryTap, wetTap };
      } catch (_) {}
    };

    const updateHold = (charge, nx) => {
      if (!ctx || !holdState || muted) return;
      try {
        const t = ctx.currentTime;
        const tau = 0.045;
        if (charge > 0.02) {
          const ch = clamp(charge, 0, 1);
          const v1 = smoothstep(0.02, 0.72, ch);
          const v2 = smoothstep(0.12, 0.85, ch);
          const v3 = smoothstep(0.4, 1.0, ch);
          const targets = [
            0.0001 + 0.042 * v1,
            0.0001 + 0.026 * v1,
            0.0001 + 0.048 * v2,
            0.0001 + 0.032 * v3,
            0.0001 + 0.016 * v3,
          ];
          holdState.gains.forEach((g, idx) => g.gain.setTargetAtTime(targets[idx], t, tau));
          holdState.flt.frequency.setTargetAtTime(900 + 1500 * ch, t, tau);
          if (holdState.pan && holdState.pan.pan) {
            holdState.pan.pan.setTargetAtTime(
              clamp(((nx == null ? 0.5 : nx) * 2 - 1) * 0.65, -0.7, 0.7),
              t,
              tau
            );
          }
        }
      } catch (_) {}
    };

    const playChargeLock = (nx) => {
      const c = ensureContext();
      if (!c || muted) return;
      try {
        const t = c.currentTime;
        const pan = makePanner(nx);
        playTone(880, 0.095, 0.006, 0.24, pan, t, "sine");
        playTone(1318.5, 0.075, 0.006, 0.24, pan, t, "sine");
        holdLockCount++;
        record("chargeLock");
      } catch (_) {}
    };

    const playRelease = (nx, charge, combo, onMoon) => {
      const c = ensureContext();
      if (!c || muted) return;
      try {
        const ch = clamp(charge || 0, 0, 1);
        const t = c.currentTime;
        const pan = makePanner(nx);

        // Deep sub-bass sine drop
        const subOsc = c.createOscillator();
        const subLp = c.createBiquadFilter();
        const subGain = c.createGain();
        subOsc.type = "sine";
        const fStart = 132 + (108 - 132) * ch;
        const fEnd = 48 + (32 - 48) * ch;
        const subDur = 0.12 + ch * 0.44;
        subOsc.frequency.setValueAtTime(fStart, t);
        subOsc.frequency.exponentialRampToValueAtTime(fEnd, t + subDur);
        subLp.type = "lowpass";
        subLp.frequency.setValueAtTime(380, t);
        subGain.gain.setValueAtTime(0.0001, t);
        subGain.gain.linearRampToValueAtTime(0.15 + ch * 0.16, t + 0.008);
        subGain.gain.exponentialRampToValueAtTime(0.0001, t + subDur + 0.03);
        subOsc.connect(subLp);
        subLp.connect(subGain);
        subGain.connect(pan);
        subOsc.start(t);
        subOsc.stop(t + subDur + 0.05);

        // Pentatonic glass droplet
        const freq = SCALE[((combo || 0) + noteStep++) % SCALE.length];
        if (ch < 0.15) {
          playTone(freq, 0.085, 0.005, 0.34, pan, t, "sine");
          playTone(freq * 2, 0.038, 0.004, 0.22, pan, t, "sine");

          const nSrc = c.createBufferSource();
          const nBp = c.createBiquadFilter();
          const nGain = c.createGain();
          nSrc.buffer = noiseBuf;
          nBp.type = "bandpass";
          nBp.frequency.setValueAtTime(2400, t);
          nBp.Q.setValueAtTime(2.0, t);
          nGain.gain.setValueAtTime(0.0001, t);
          nGain.gain.linearRampToValueAtTime(0.038, t + 0.003);
          nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
          nSrc.connect(nBp);
          nBp.connect(nGain);
          nGain.connect(pan);
          nSrc.start(t);
          nSrc.stop(t + 0.04);
        } else {
          playTone(freq, 0.095 + ch * 0.03, 0.008, 0.48 + ch * 0.3, pan, t, "sine");
          playTone(
            freq * 1.5,
            0.068 + ch * 0.025,
            0.008,
            0.46 + ch * 0.28,
            pan,
            t + 0.04,
            "sine"
          );
          playTone(
            freq * 2.25,
            0.048 + ch * 0.02,
            0.01,
            0.44 + ch * 0.25,
            pan,
            t + 0.08,
            "sine"
          );

          const wSrc = c.createBufferSource();
          const wBp = c.createBiquadFilter();
          const wGain = c.createGain();
          const wDur = 0.28 + ch * 0.26;
          wSrc.buffer = noiseBuf;
          wBp.type = "bandpass";
          wBp.frequency.setValueAtTime(1900, t);
          wBp.frequency.exponentialRampToValueAtTime(380, t + wDur);
          wBp.Q.setValueAtTime(1.4, t);
          wGain.gain.setValueAtTime(0.0001, t);
          wGain.gain.linearRampToValueAtTime(0.045 + ch * 0.055, t + 0.018);
          wGain.gain.exponentialRampToValueAtTime(0.0001, t + wDur);
          wSrc.connect(wBp);
          wBp.connect(wGain);
          wGain.connect(pan);
          wSrc.start(t);
          wSrc.stop(t + wDur + 0.03);
        }

        if (onMoon) {
          playTone(freq * 0.5, 0.07, 0.008, 0.38 + ch * 0.25, pan, t, "triangle");
        }
        record("release");
      } catch (_) {}
    };

    const updateSpin = (angSpeed, _panNormX, dt) => {
      if (!ctx || ctx.state !== "running" || muted) {
        spinSmooth = 0;
        spinActiveGain = 0;
        if (ctx && spinSub) {
          try {
            const cTime = ctx.currentTime;
            spinSub.gainSub.gain.setTargetAtTime(0.0001, cTime, 0.08);
            spinSub.gainWarm.gain.setTargetAtTime(0.0001, cTime, 0.08);
          } catch (_) {}
        }
        return;
      }

      const stepDt = dt || 0.016;
      const tRaw = clamp((angSpeed - 0.14) / 4.2, 0, 1);
      const rate = tRaw > spinSmooth ? 6.5 : 2.8;
      spinSmooth += (tRaw - spinSmooth) * (1 - Math.exp(-rate * stepDt));
      if (spinSmooth < 0.002 && tRaw === 0) spinSmooth = 0;

      const curve = Math.pow(spinSmooth, 1.35);
      spinActiveGain = curve > 0.001 ? 0.018 * curve : 0;
      if (spinActiveGain > spinPeakGain) spinPeakGain = spinActiveGain;

      // Steady low gravity warmth (~73.42 Hz D2 + faint D3 octave warmth), zero pitch bend
      if (spinActiveGain > 0 && !spinSub) {
        try {
          const cTime = ctx.currentTime;
          const flt = ctx.createBiquadFilter();
          flt.type = "lowpass";
          flt.frequency.setValueAtTime(180, cTime);
          flt.Q.setValueAtTime(0.65, cTime);

          const dryTap = ctx.createGain();
          dryTap.gain.setValueAtTime(0.92, cTime);
          const wetTap = ctx.createGain();
          wetTap.gain.setValueAtTime(0.12, cTime);

          flt.connect(dryTap);
          flt.connect(wetTap);
          dryTap.connect(dryBus);
          wetTap.connect(wetBus);

          const oscSub = ctx.createOscillator();
          oscSub.type = "sine";
          oscSub.frequency.setValueAtTime(73.42, cTime);
          const gainSub = ctx.createGain();
          gainSub.gain.setValueAtTime(0.0001, cTime);
          oscSub.connect(gainSub);
          gainSub.connect(flt);
          oscSub.start(cTime);

          const oscWarm = ctx.createOscillator();
          oscWarm.type = "sine";
          oscWarm.frequency.setValueAtTime(146.83, cTime);
          const gainWarm = ctx.createGain();
          gainWarm.gain.setValueAtTime(0.0001, cTime);
          oscWarm.connect(gainWarm);
          gainWarm.connect(flt);
          oscWarm.start(cTime);

          spinSub = { oscSub, oscWarm, gainSub, gainWarm, flt, dryTap, wetTap };
        } catch (_) {}
      }

      if (spinSub) {
        try {
          const cTime = ctx.currentTime;
          const targetSub = curve > 0.001 ? 0.0001 + 0.018 * curve : 0.0001;
          const targetWarm = curve > 0.001 ? 0.0001 + 0.0032 * curve : 0.0001;
          const tau = tRaw > 0 ? 0.08 : 0.16;
          spinSub.gainSub.gain.setTargetAtTime(targetSub, cTime, tau);
          spinSub.gainWarm.gain.setTargetAtTime(targetWarm, cTime, tau);
        } catch (_) {}
      }
    };

    const playHover = (pillIndex) => {
      if (!ctx || ctx.state !== "running" || muted) return;
      const now = performance.now();
      if (now - lastHoverAt < 55) return;
      lastHoverAt = now;
      try {
        const t = ctx.currentTime;
        const idx = (pillIndex || 0) % 3;
        const pan = makePanner(0.5, HOVER_PANS[idx]);
        playTone(HOVER_NOTES[idx], 0.032, 0.003, 0.023, pan, t, "sine");

        const tickSrc = ctx.createBufferSource();
        const hp = ctx.createBiquadFilter();
        const tg = ctx.createGain();
        tickSrc.buffer = noiseBuf;
        hp.type = "highpass";
        hp.frequency.setValueAtTime(3200, t);
        tg.gain.setValueAtTime(0.0001, t);
        tg.gain.linearRampToValueAtTime(0.022, t + 0.002);
        tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.016);
        tickSrc.connect(hp);
        hp.connect(tg);
        tg.connect(pan);
        tickSrc.start(t);
        tickSrc.stop(t + 0.025);
        record("hover");
      } catch (_) {}
    };

    const playClickUi = () => {
      const c = ensureContext();
      if (!c || muted) return;
      try {
        const t = c.currentTime;
        const pan = makePanner(0.5, 0);
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(420, t);
        osc.frequency.exponentialRampToValueAtTime(240, t + 0.032);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.055, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);
        osc.connect(g);
        g.connect(pan);
        osc.start(t);
        osc.stop(t + 0.045);
        record("clickUi");
      } catch (_) {}
    };

    const playCopy = () => {
      const c = ensureContext();
      if (!c || muted) return;
      try {
        const t = c.currentTime;
        const pan = makePanner(0.5, 0);
        playTone(880, 0.105, 0.006, 0.38, pan, t, "sine");
        playTone(1318.5, 0.105, 0.006, 0.52, pan, t + 0.068, "sine");
        record("copy");
      } catch (_) {}
    };

    const playToggleOn = () => {
      const c = ensureContext();
      if (!c || muted) return;
      try {
        const t = c.currentTime;
        const pan = makePanner(0.5, -0.35);
        playTone(659.25, 0.07, 0.006, 0.26, pan, t, "sine");
        playTone(987.77, 0.06, 0.006, 0.26, pan, t + 0.035, "sine");
        record("toggleOn");
      } catch (_) {}
    };

    const silence = () => {
      stopHold();
      spinSmooth = 0;
      spinActiveGain = 0;
      if (ctx && spinSub) {
        try {
          const cTime = ctx.currentTime;
          spinSub.gainSub.gain.setTargetAtTime(0.0001, cTime, 0.04);
          spinSub.gainWarm.gain.setTargetAtTime(0.0001, cTime, 0.04);
        } catch (_) {}
      }
    };

    const setMuted = (m) => {
      muted = !!m;
      try {
        localStorage.setItem("nexilune_muted", muted ? "1" : "0");
      } catch (_) {}
      if (ctx && masterGain) {
        try {
          masterGain.gain.setTargetAtTime(
            muted ? 0.0001 : 0.78,
            ctx.currentTime,
            0.02
          );
        } catch (_) {}
      }
      if (muted) silence();
    };

    return {
      isMuted: () => muted,
      setMuted,
      startHold,
      updateHold,
      stopHold,
      playChargeLock,
      playRelease,
      updateSpin,
      playHover,
      playClickUi,
      playCopy,
      playToggleOn,
      silence,
      getStats: () => ({
        unlocked: unlocked || !!(ctx && ctx.state === "running"),
        muted,
        eventsPlayed,
        lastEvent,
        holdLockCount,
        spinActiveGain: +spinActiveGain.toFixed(5),
        spinPeakGain,
        spinTickCount,
      }),
    };
  }

  const sound = createSoundEngine();

  function initSoundToggle() {
    const btn = document.getElementById("soundToggle");
    if (!btn) return;
    const sync = () => {
      const m = sound.isMuted();
      btn.dataset.muted = m ? "true" : "false";
      btn.setAttribute("aria-pressed", m ? "true" : "false");
      btn.setAttribute("aria-label", m ? "Unmute sound" : "Mute sound");
    };
    sync();
    btn.addEventListener("click", () => {
      const next = !sound.isMuted();
      sound.setMuted(next);
      sync();
      if (!next) sound.playToggleOn();
    });
  }

  function initEthCopy() {
    const btn = document.querySelector(".eth-copy");
    if (!btn) return;
    const live = btn.querySelector(".eth-live");
    let timer = null;

    const showCopied = () => {
      btn.dataset.copied = "true";
      if (live) live.textContent = "Ethereum address copied";
      sound.playCopy();
      clearTimeout(timer);
      timer = setTimeout(() => {
        delete btn.dataset.copied;
        if (live) live.textContent = "";
      }, 2000);
    };

    const fallbackCopy = (text) => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.setAttribute("aria-hidden", "true");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      ta.style.top = "0";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        showCopied();
      } catch (_) {}
      document.body.removeChild(ta);
    };

    btn.addEventListener("click", () => {
      const address = btn.getAttribute("data-address");
      if (!address) return;
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard
          .writeText(address)
          .then(showCopied)
          .catch(() => fallbackCopy(address));
      } else {
        fallbackCopy(address);
      }
    });
  }

  function initNavDock() {
    const dock = document.querySelector("[data-nav-dock]");
    if (!dock) return;
    const glide = dock.querySelector(".nav-glide");
    const items = dock.querySelectorAll("[data-nav-item]");
    if (!glide || !items.length) return;

    let activeItem = null;

    const moveGlide = (item) => {
      const parent = glide.offsetParent || dock;
      const parentRect = parent.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      const cs = getComputedStyle(glide);
      const baseLeft = parseFloat(cs.left) || 0;
      const baseTop = parseFloat(cs.top) || 0;
      const x = itemRect.left - parentRect.left - parent.clientLeft - baseLeft;
      const y = itemRect.top - parentRect.top - parent.clientTop - baseTop;
      const w = itemRect.width;
      const h = itemRect.height;
      if (w <= 0 || h <= 0) return;
      const wasInactive = !activeItem;
      if (wasInactive) glide.style.transition = "none";
      glide.style.width = w + "px";
      glide.style.height = h + "px";
      glide.style.transform = "translate3d(" + x + "px," + y + "px,0)";
      if (wasInactive) {
        void glide.offsetWidth;
        glide.style.transition = "";
      }
      glide.style.opacity = "1";
      activeItem = item;
    };

    const hideGlide = () => {
      activeItem = null;
      glide.style.opacity = "0";
    };

    items.forEach((item) => {
      item.addEventListener("pointerenter", (e) => {
        if (e.pointerType === "touch") return;
        moveGlide(item);
      });
      item.addEventListener("focus", () => {
        moveGlide(item);
      });
    });

    if (!isTouch && !reducedMotion) {
      dock.addEventListener("pointermove", (e) => {
        const r = dock.getBoundingClientRect();
        dock.style.setProperty("--dx", e.clientX - r.left + "px");
        dock.style.setProperty("--dy", e.clientY - r.top + "px");
      });
    }

    dock.addEventListener("pointerleave", hideGlide);
    dock.addEventListener("focusout", (e) => {
      if (!e.relatedTarget || !dock.contains(e.relatedTarget)) {
        hideGlide();
      }
    });

    window.addEventListener("resize", () => {
      if (activeItem) moveGlide(activeItem);
    });
  }

  function initQuietChrome() {
    const coords = document.getElementById("coords");
    const rimPills = document.querySelectorAll("[data-rim]");

    if (!isTouch && !reducedMotion) {
      rimPills.forEach((pill, idx) => {
        pill.addEventListener("pointerenter", () => sound.playHover(idx));
      });

      if (coords) {
        window.addEventListener("pointermove", (e) => {
          const px = String(Math.round(e.clientX)).padStart(4, "0");
          const py = String(Math.round(e.clientY)).padStart(4, "0");
          coords.textContent = `X ${px}  Y ${py}`;
        });
      }
    }

    rimPills.forEach((pill) => {
      if (!pill.classList.contains("eth-copy")) {
        pill.addEventListener("click", () => sound.playClickUi());
      }
    });
  }

  function initWebGLParticleMoon() {
    const canvas = document.getElementById("space-gl");
    const anchor = document.getElementById("moonAnchor");
    if (!canvas || !anchor) return;

    const gl = canvas.getContext("webgl", {
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    if (!gl) return;

    const bgVertSrc = `
      attribute vec2 a_pos;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `;

    const bgFragSrc = `
      precision highp float;
      uniform vec2 u_res;
      uniform float u_aspect;
      uniform vec2 u_center;
      uniform float u_ndcRadius;
      uniform float u_intro;
      uniform float u_introScale;
      uniform float u_time;
      uniform vec3 u_lightDir;
      uniform vec2 u_pointer;
      uniform float u_ptrActive;
      uniform vec4 u_rips[16];
      uniform int u_ripCount;
      uniform vec4 u_hold;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          v += a * vnoise(p);
          p = m * p * 2.03 + vec2(13.1, 7.7);
          a *= 0.5;
        }
        return v;
      }

      vec2 ripWarp(vec4 rip, vec2 pAspect) {
        if (rip.w <= 0.001) return vec2(0.0);
        vec2 toRip = pAspect - vec2((rip.x * 2.0 - 1.0) * u_aspect, rip.y * 2.0 - 1.0);
        float ripDist = length(toRip);
        float delta = ripDist - rip.z;
        return -normalize(toRip + vec2(0.0001)) * exp(-pow(delta / 0.10, 2.0)) * min(rip.w, 1.8) * 0.17;
      }

      float ripLight(vec4 rip, vec2 pAspect, float mistCrest) {
        if (rip.w <= 0.001) return 0.0;
        vec2 toRip = pAspect - vec2((rip.x * 2.0 - 1.0) * u_aspect, rip.y * 2.0 - 1.0);
        float ripDist = length(toRip);
        float delta = ripDist - rip.z;
        float spark = exp(-ripDist * ripDist * 26.0) * exp(-rip.z * 4.5) * 0.32;
        float crest = exp(-pow(delta / 0.028, 2.0)) * (0.68 + 0.32 * mistCrest) * 0.185;
        float echo = exp(-pow((delta + 0.095) / 0.048, 2.0)) * (0.55 + 0.45 * mistCrest) * 0.082;
        float trail = exp(-pow((delta + 0.065) / 0.17, 2.0)) * (0.40 + 0.60 * mistCrest) * 0.048;
        return (spark + crest + echo + trail) * rip.w;
      }

      void main() {
        vec2 ndc = (gl_FragCoord.xy / u_res) * 2.0 - 1.0;
        vec2 pAspect = vec2(ndc.x * u_aspect, ndc.y);
        vec2 d = vec2((ndc.x - u_center.x) * u_aspect, ndc.y - u_center.y) / max(u_ndcRadius * u_introScale, 0.001);
        // Perspective silhouette of unit sphere from camera D = 4.0 is ~1.033
        vec2 ds = d / 1.033;
        float r = length(ds);

        vec2 light2d = normalize(u_lightDir.xy + vec2(0.0001));
        vec2 dir2d = normalize(ds + vec2(0.0001));
        float crescentBias = clamp(dot(dir2d, light2d) * 0.5 + 0.5, 0.0, 1.0);
        float crescentFocus = pow(crescentBias, 1.35);

        // Obsidian shadow core & world-space solar Fresnel limb rim-light
        float inside = 1.0 - smoothstep(0.985, 1.015, r);
        float nz = sqrt(max(0.0, 1.0 - min(r * r, 1.0)));
        vec3 surfN = vec3(ds, nz);
        float ndotl = max(dot(surfN, u_lightDir), 0.0);

        float fresnel = pow(1.0 - nz, 3.8);
        float rimIn = fresnel * (0.08 + 0.36 * crescentFocus) * smoothstep(0.54, 0.995, r) * inside;
        float coreScatter = pow(ndotl, 2.0) * 0.032 * inside;
        float earthshine = 0.014 * inside * (0.55 + 0.45 * (1.0 - r * 0.5));

        // Wide ambient lunar light falloff + crisp silver crescent corona
        float wideHalo = exp(-max(r - 0.94, 0.0) * 2.5) * (0.048 + 0.095 * crescentFocus) * smoothstep(0.90, 1.12, r);
        float corona = exp(-max(r - 1.0, 0.0) * 11.5) * (0.032 + 0.24 * crescentFocus) * smoothstep(0.96, 1.005, r);

        // Full-horizon slow-drifting domain-warped titanium mist with pointer, hold & ripple swirl (strictly R <= G <= B)
        vec2 ptrAspect = vec2((u_pointer.x * 2.0 - 1.0) * u_aspect, u_pointer.y * 2.0 - 1.0);
        vec2 toPtr = pAspect - ptrAspect;
        float distPtr2 = dot(toPtr, toPtr);
        float ptrInf = exp(-distPtr2 * 2.6) * u_ptrActive;

        float tDrift = u_time * 0.045;
        vec2 pNoise = pAspect * 0.82;
        vec2 pWarped = pNoise - toPtr * ptrInf * 0.16;
        float holdCore = 0.0;
        float holdVis = u_hold.z;
        float hc = u_hold.w;
        if (holdVis > 0.001) {
          vec2 holdAspect = vec2((u_hold.x * 2.0 - 1.0) * u_aspect, u_hold.y * 2.0 - 1.0);
          vec2 toHold = pAspect - holdAspect;
          float holdDist2 = dot(toHold, toHold);
          float holdDist = sqrt(holdDist2);
          float pullFalloff = mix(14.0, 5.2, hc);
          pWarped += normalize(toHold + vec2(0.0001)) * exp(-holdDist2 * pullFalloff) * holdVis * (0.09 + 0.24 * hc);
          float coreTight = mix(58.0, 26.0, hc);
          float coreGlow = exp(-holdDist2 * coreTight) * (0.14 + 0.34 * hc);
          float ringRad = mix(0.24, 0.065, hc);
          float ringW = mix(0.036, 0.014, hc);
          float chargeRing = exp(-pow((holdDist - ringRad) / ringW, 2.0)) * smoothstep(0.05, 0.25, hc) * (0.06 + 0.14 * hc);
          holdCore = (coreGlow + chargeRing) * holdVis * (1.0 - inside * 0.55);
        }
        for (int i = 0; i < 16; i++) {
          if (i >= u_ripCount) break;
          pWarped += ripWarp(u_rips[i], pAspect);
        }
        vec2 q = vec2(
          fbm(pWarped + vec2(tDrift, -tDrift * 0.6)),
          fbm(pWarped + vec2(-tDrift * 0.7, tDrift * 0.9) + vec2(5.2, 1.3))
        );
        float mistNoise = fbm(pWarped * 1.25 + q * 0.85 + vec2(tDrift * 0.35, 0.0));
        float mistCrest = smoothstep(0.46, 0.86, mistNoise);

        vec2 moonAspect = vec2(u_center.x * u_aspect, u_center.y);
        float horizonBand = exp(-pow(pAspect.y - moonAspect.y * 0.6, 2.0) * 1.15);
        float radialMoon = exp(-dot(pAspect - moonAspect, pAspect - moonAspect) * 0.42);
        float mist = mistCrest * (0.28 + 0.44 * horizonBand + 0.22 * radialMoon) * (1.0 - inside * 0.86);
        float wideAmbient = radialMoon * 0.006 * u_intro * (1.0 - inside * 0.85);

        // Mist-revealing pointer sheen in cool titanium (background only, never on lunar disc)
        float ptrReveal = exp(-distPtr2 * 3.4) * 0.052 * u_ptrActive * u_intro * (0.25 + 0.75 * mistCrest) * (1.0 - inside);

        // Double-harmonic liquid mercury ripple waves + soft-knee overlap + localized rim glint
        float rawRip = 0.0;
        for (int i = 0; i < 16; i++) {
          if (i >= u_ripCount) break;
          rawRip += ripLight(u_rips[i], pAspect, mistCrest);
        }
        float softRip = rawRip / (1.0 + rawRip * 0.62);
        float ripLightSum = softRip * (1.0 - inside * 0.78);
        float limbMask = fresnel * smoothstep(0.58, 1.0, r) * inside;
        float ripRimGlint = min(softRip, 0.45) * (limbMask * 0.85 + corona * 1.35);

        vec3 baseVoid = vec3(0.007, 0.008, 0.011);
        vec3 obsidianCore = vec3(0.004, 0.005, 0.008);
        vec3 mistTint = vec3(0.058, 0.069, 0.089);
        float vig = 1.0 - smoothstep(0.45, 1.45, length(ndc)) * 0.45;

        vec3 bgCol = mix(baseVoid, obsidianCore, inside * 0.88);
        bgCol = (bgCol + mistTint * mist * u_intro + vec3(0.45, 0.52, 0.64) * wideAmbient) * vig;
        bgCol += vec3(0.722, 0.776, 0.863) * ptrReveal;

        vec3 titanium = vec3(0.722, 0.776, 0.863);
        vec3 white = vec3(1.0, 1.0, 1.0);
        vec3 glowCol = mix(titanium, white, clamp(rimIn * 2.2 + crescentFocus * 0.35, 0.0, 1.0));

        float totalLum = (earthshine + coreScatter + rimIn + corona + wideHalo) * u_intro;
        vec3 col = bgCol + glowCol * totalLum + titanium * ripLightSum + mix(titanium, white, 0.45) * ripRimGlint + vec3(0.863, 0.894, 0.941) * holdCore;

        // 24fps filmic dithering grain
        float frame24 = floor(u_time * 24.0);
        float grain = (hash(gl_FragCoord.xy + vec2(frame24 * 17.31, frame24 * 9.17)) - 0.5) * 0.0065;
        gl_FragColor = vec4(clamp(col + grain, 0.0, 1.0), 1.0);
      }
    `;

    const ptVertSrc = `
      precision highp float;
      attribute vec3 a_pos;
      attribute float a_size;
      attribute float a_alpha;
      attribute float a_tone;
      attribute float a_bokeh;
      uniform vec2 u_center;
      uniform float u_aspect;
      uniform float u_ndcRadius;
      uniform float u_introScale;
      uniform float u_introAlpha;
      uniform float u_dpr;
      varying float v_alpha;
      varying float v_tone;
      varying float v_bokeh;

      void main() {
        float camD = 4.0;
        float dist = camD - a_pos.z;
        float persp = camD / max(dist, 0.6);
        vec2 offset = vec2(a_pos.x * persp / u_aspect, a_pos.y * persp) * u_ndcRadius * u_introScale;
        gl_Position = vec4(u_center + offset, clamp(-a_pos.z * 0.25, -0.99, 0.99), 1.0);
        gl_PointSize = clamp(a_size * persp * u_dpr, 1.2, 13.0);
        v_alpha = a_alpha * u_introAlpha;
        v_tone = a_tone;
        v_bokeh = a_bokeh;
      }
    `;

    const ptFragSrc = `
      precision highp float;
      varying float v_alpha;
      varying float v_tone;
      varying float v_bokeh;

      void main() {
        vec2 d = gl_PointCoord - vec2(0.5);
        float r2 = dot(d, d);
        if (r2 > 0.25) discard;
        float r = sqrt(r2) * 2.0;
        float core = exp(-r * r * mix(6.8, 2.8, v_bokeh));
        float halo = pow(1.0 - r, mix(2.2, 1.4, v_bokeh)) * mix(0.42, 0.56, v_bokeh);
        float intensity = clamp(core + halo, 0.0, 1.0);
        vec3 titanium = vec3(0.722, 0.776, 0.863);
        vec3 crispWhite = vec3(1.0, 1.0, 1.0);
        vec3 col = mix(titanium, crispWhite, clamp(v_tone, 0.0, 1.0));
        gl_FragColor = vec4(col, intensity * v_alpha);
      }
    `;

    const lineVertSrc = `
      precision highp float;
      attribute vec3 a_pos;
      attribute float a_alpha;
      uniform vec2 u_center;
      uniform float u_aspect;
      uniform float u_ndcRadius;
      uniform float u_introScale;
      uniform float u_introAlpha;
      varying float v_alpha;
      varying float v_depth;

      void main() {
        float camD = 4.0;
        float dist = camD - a_pos.z;
        float persp = camD / max(dist, 0.6);
        vec2 offset = vec2(a_pos.x * persp / u_aspect, a_pos.y * persp) * u_ndcRadius * u_introScale;
        gl_Position = vec4(u_center + offset, clamp(-a_pos.z * 0.25, -0.99, 0.99), 1.0);
        v_alpha = a_alpha * u_introAlpha;
        v_depth = clamp((a_pos.z + 1.5) / 3.0, 0.0, 1.0);
      }
    `;

    const lineFragSrc = `
      precision highp float;
      varying float v_alpha;
      varying float v_depth;

      void main() {
        vec3 backTi = vec3(0.722, 0.776, 0.863);
        vec3 frontTi = vec3(0.863, 0.894, 0.941);
        vec3 col = mix(backTi, frontTi, v_depth);
        gl_FragColor = vec4(col, v_alpha);
      }
    `;

    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    function link(vsSrc, fsSrc) {
      const vs = compile(gl.VERTEX_SHADER, vsSrc);
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      const p = gl.createProgram();
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        console.error(gl.getProgramInfoLog(p));
        return null;
      }
      return p;
    }

    const bgProg = link(bgVertSrc, bgFragSrc);
    const ptProg = link(ptVertSrc, ptFragSrc);
    const lineProg = link(lineVertSrc, lineFragSrc);
    if (!bgProg || !ptProg || !lineProg) return;

    const isMobile = window.innerWidth < 768;
    const STAR_COUNT = isMobile ? 240 : 520;
    const SPHERE_COUNT = isMobile ? 1700 : 3800;
    const RING_COUNT = isMobile ? 520 : 1250;
    const DUST_COUNT = isMobile ? 28 : 54;
    const MOON_COUNT = SPHERE_COUNT + RING_COUNT + DUST_COUNT;
    const TOTAL = STAR_COUNT + MOON_COUNT;
    const BURST_COUNT = 520;
    const CAM_D = 4.0;

    // Stars [0..STAR_COUNT-1], Sphere [..+SPHERE_COUNT-1], Rings [..+RING_COUNT-1], Dust [..TOTAL-1]
    const basePos = new Float32Array(TOTAL * 3);
    const starNormX = new Float32Array(STAR_COUNT);
    const offPos = new Float32Array(TOTAL * 3);
    const offVel = new Float32Array(TOTAL * 3);
    const sphereNormals = new Float32Array(SPHERE_COUNT * 3);
    const mariaMod = new Float32Array(SPHERE_COUNT);
    const sizeRand = new Float32Array(SPHERE_COUNT);
    const baseAlpha = new Float32Array(TOTAL);
    const sizes = new Float32Array(TOTAL);
    const kind = new Uint8Array(TOTAL); // 0=star, 1=sphere, 2=ring, 3=dust

    // Liquid-silver micro-starburst particle pool (zero GC)
    const bPosX = new Float32Array(BURST_COUNT);
    const bPosY = new Float32Array(BURST_COUNT);
    const bVelX = new Float32Array(BURST_COUNT);
    const bVelY = new Float32Array(BURST_COUNT);
    const bAge = new Float32Array(BURST_COUNT);
    const bLife = new Float32Array(BURST_COUNT);
    const bSize = new Float32Array(BURST_COUNT);
    const bTone = new Float32Array(BURST_COUNT);
    const bBokeh = new Float32Array(BURST_COUNT);
    const bCurl = new Float32Array(BURST_COUNT);
    const bPhase = new Float32Array(BURST_COUNT);
    let burstCursor = 0;

    // Orbital ring particle parameters for differential Keplerian velocity
    const ringRad = new Float32Array(RING_COUNT);
    const ringAng0 = new Float32Array(RING_COUNT);
    const ringY0 = new Float32Array(RING_COUNT);
    const ringSpeed = new Float32Array(RING_COUNT);
    const ringIdx = new Uint8Array(RING_COUNT);

    // Faint foreground orbital dust (sparse soft-bokeh inertial shell)
    const dustRad = new Float32Array(DUST_COUNT);
    const dustAng0 = new Float32Array(DUST_COUNT);
    const dustLat = new Float32Array(DUST_COUNT);
    const dustSpeed = new Float32Array(DUST_COUNT);
    const dustPhase = new Float32Array(DUST_COUNT);

    // Stride 7 floats (28 bytes): x, y, z, size, alpha, tone, bokeh
    const ptData = new Float32Array((TOTAL + BURST_COUNT) * 7);

    // Fixed world-space crescent light direction (upper & upper-right crown)
    const lx = 0.44,
      ly = 0.64,
      lz = 0.63;
    const lNorm = Math.hypot(lx, ly, lz);
    const sx = lx / lNorm,
      sy = ly / lNorm,
      sz = lz / lNorm;

    const sphereR = 1.0;
    const ringConfigs = [
      { rad: sphereR * 1.28, tiltX: 0.36, tiltZ: -0.40, alpha: 0.26 },
      { rad: sphereR * 1.48, tiltX: -0.42, tiltZ: 0.22, alpha: 0.12 },
    ];
    const ringTilts = ringConfigs.map((rc) => ({
      cxR: Math.cos(rc.tiltX),
      sxR: Math.sin(rc.tiltX),
      czR: Math.cos(rc.tiltZ),
      szR: Math.sin(rc.tiltZ),
    }));

    let seed = 9187;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    for (let i = 0; i < TOTAL; i++) {
      const i3 = i * 3;
      let bx = 0,
        by = 0,
        bz = 0;

      if (i < STAR_COUNT) {
        kind[i] = 0;
        starNormX[i] = (rand() - 0.5) * 2.24;
        bx = starNormX[i] * 1.6;
        by = (rand() - 0.5) * 2.3;
        bz = (rand() - 0.5) * 1.6;
        baseAlpha[i] = 0.18 + rand() * 0.34;
        sizes[i] = 1.2 + rand() * 1.55;
      } else if (i < STAR_COUNT + SPHERE_COUNT) {
        const si = i - STAR_COUNT;
        const si3 = si * 3;
        kind[i] = 1;
        const y = 1 - (si / (SPHERE_COUNT - 1)) * 2;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * si;
        const x = Math.cos(theta) * r;
        const z = Math.sin(theta) * r;

        sphereNormals[si3] = x;
        sphereNormals[si3 + 1] = y;
        sphereNormals[si3 + 2] = z;

        const maria =
          Math.sin(x * 3.9 + y * 2.2) * Math.cos(z * 3.6 - x * 1.3) +
          0.32 * Math.sin(y * 6.8 - z * 5.2);
        mariaMod[si] = maria > 0.25 ? 0.72 : maria < -0.32 ? 1.08 : 0.96;
        sizeRand[si] = rand() > 0.89 ? 1.35 : rand() * 0.4;

        const radScale = sphereR * (0.986 + 0.026 * rand());
        bx = x * radScale;
        by = y * radScale;
        bz = z * radScale;

        const dot = x * sx + y * sy + z * sz;
        const lit = Math.max(0, dot);
        const rim = Math.pow(1 - Math.abs(z), 2.3) * 0.24;
        const backOcc = 0.02 + 0.98 * smoothstep(-0.36, 0.06, bz);
        baseAlpha[i] =
          Math.min(
            1.0,
            (0.11 + 0.94 * Math.pow(lit, 0.72) + rim * 1.45) * mariaMod[si]
          ) * backOcc;
        sizes[i] = 1.9 + lit * 2.5 + sizeRand[si];
      } else if (i < STAR_COUNT + SPHERE_COUNT + RING_COUNT) {
        const ri = i - STAR_COUNT - SPHERE_COUNT;
        kind[i] = 2;
        const which = ri < RING_COUNT * 0.65 ? 0 : 1;
        const rc = ringConfigs[which];
        const rt = ringTilts[which];
        const a = rand() * Math.PI * 2;
        const spread = which === 0 ? 0.22 : 0.28;
        const rr = rc.rad + (rand() - 0.5) * spread;
        const ry0 = (rand() - 0.5) * (which === 0 ? 0.042 : 0.062);

        ringRad[ri] = rr;
        ringAng0[ri] = a;
        ringY0[ri] = ry0;
        ringIdx[ri] = which;
        // Differential Keplerian orbital velocity (inner faster, outer slower)
        ringSpeed[ri] = 0.10 * Math.pow(1.28 / rr, 1.5) * (0.93 + 0.14 * rand());

        const rx0 = Math.cos(a) * rr;
        const rz0 = Math.sin(a) * rr;
        const ty = ry0 * rt.cxR - rz0 * rt.sxR;
        const tz = ry0 * rt.sxR + rz0 * rt.cxR;
        bx = rx0 * rt.czR - ty * rt.szR;
        by = rx0 * rt.szR + ty * rt.czR;
        bz = tz;

        baseAlpha[i] =
          (which === 0 ? 0.26 : 0.16) + rand() * (which === 0 ? 0.52 : 0.36);
        sizes[i] = 1.35 + rand() * 1.75;
      } else {
        const di = i - STAR_COUNT - SPHERE_COUNT - RING_COUNT;
        kind[i] = 3;
        const rr = 1.68 + rand() * 0.78;
        const ang = rand() * Math.PI * 2;
        const lat = (rand() - 0.5) * 1.15;

        dustRad[di] = rr;
        dustAng0[di] = ang;
        dustLat[di] = lat;
        dustSpeed[di] = 0.022 + rand() * 0.028;
        dustPhase[di] = rand() * Math.PI * 2;

        const cLat = Math.cos(lat);
        bx = Math.cos(ang) * rr * cLat;
        by = Math.sin(lat) * rr;
        bz = Math.sin(ang) * rr * cLat;

        baseAlpha[i] = 0.055 + rand() * 0.095;
        sizes[i] = 3.2 + rand() * 3.0;
      }

      basePos[i3] = bx;
      basePos[i3 + 1] = by;
      basePos[i3 + 2] = bz;
    }

    const bgBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const ptBuf = gl.createBuffer();
    const lineBuf = gl.createBuffer();
    const RING_SEGS = 128;
    const lineData = new Float32Array(RING_SEGS * 2 * 2 * 4);

    const bgLoc = {
      pos: gl.getAttribLocation(bgProg, "a_pos"),
      res: gl.getUniformLocation(bgProg, "u_res"),
      aspect: gl.getUniformLocation(bgProg, "u_aspect"),
      center: gl.getUniformLocation(bgProg, "u_center"),
      ndcRadius: gl.getUniformLocation(bgProg, "u_ndcRadius"),
      intro: gl.getUniformLocation(bgProg, "u_intro"),
      introScale: gl.getUniformLocation(bgProg, "u_introScale"),
      time: gl.getUniformLocation(bgProg, "u_time"),
      lightDir: gl.getUniformLocation(bgProg, "u_lightDir"),
      pointer: gl.getUniformLocation(bgProg, "u_pointer"),
      ptrActive: gl.getUniformLocation(bgProg, "u_ptrActive"),
      rips:
        gl.getUniformLocation(bgProg, "u_rips") ||
        gl.getUniformLocation(bgProg, "u_rips[0]"),
      ripCount: gl.getUniformLocation(bgProg, "u_ripCount"),
      hold: gl.getUniformLocation(bgProg, "u_hold"),
    };
    const MAX_WAVES = 16;
    const ripUniformData = new Float32Array(MAX_WAVES * 4);

    const ptLoc = {
      pos: gl.getAttribLocation(ptProg, "a_pos"),
      size: gl.getAttribLocation(ptProg, "a_size"),
      alpha: gl.getAttribLocation(ptProg, "a_alpha"),
      tone: gl.getAttribLocation(ptProg, "a_tone"),
      bokeh: gl.getAttribLocation(ptProg, "a_bokeh"),
      center: gl.getUniformLocation(ptProg, "u_center"),
      aspect: gl.getUniformLocation(ptProg, "u_aspect"),
      ndcRadius: gl.getUniformLocation(ptProg, "u_ndcRadius"),
      introScale: gl.getUniformLocation(ptProg, "u_introScale"),
      introAlpha: gl.getUniformLocation(ptProg, "u_introAlpha"),
      dpr: gl.getUniformLocation(ptProg, "u_dpr"),
    };

    const lnLoc = {
      pos: gl.getAttribLocation(lineProg, "a_pos"),
      alpha: gl.getAttribLocation(lineProg, "a_alpha"),
      center: gl.getUniformLocation(lineProg, "u_center"),
      aspect: gl.getUniformLocation(lineProg, "u_aspect"),
      ndcRadius: gl.getUniformLocation(lineProg, "u_ndcRadius"),
      introScale: gl.getUniformLocation(lineProg, "u_introScale"),
      introAlpha: gl.getUniformLocation(lineProg, "u_introAlpha"),
    };

    let dpr = 1;
    let aspect = 16 / 9;
    let centerNdcX = 0.4;
    let centerNdcY = 0;
    let ndcRadius = 0.3;

    let pointerNormX = 0.65;
    let pointerNormY = 0.52;
    let smoothPtrX = 0.65;
    let smoothPtrY = 0.52;
    let prevSmoothPtrX = 0.65;
    let prevSmoothPtrY = 0.52;
    let ptrVelX = 0;
    let ptrVelY = 0;
    let smoothPtrActive = 0;
    let pointerActive = false;

    // Accumulated simulation & intro time (zero wall-clock jump on tab resume)
    let simTime = reducedMotion ? 2.0 : 0;
    let introTime = reducedMotion ? 1.0 : 0;
    let lastRotY = 0;
    let lastRotX = 0;

    // Decoupled drag-to-spin rotational inertia state
    let isPointerDown = false;
    let activePointerId = null;
    let isDragging = false;
    let downX = 0;
    let downY = 0;
    let lastDragX = 0;
    let lastDragY = 0;
    let lastDragTime = 0;
    let tqx = 0,
      tqy = 0,
      tqz = 0,
      tqw = 1;
    let sqx = 0,
      sqy = 0,
      sqz = 0,
      sqw = 1;
    let prevSqx = 0,
      prevSqy = 0,
      prevSqz = 0,
      prevSqw = 1;
    // Lagged quaternion for foreground orbital dust inertial 3D parallax
    let dqx = 0,
      dqy = 0,
      dqz = 0,
      dqw = 1;

    function applyWorldDeltaToTarget(dAngX, dAngY) {
      const ang = Math.hypot(dAngX, dAngY);
      if (ang < 1e-7) return;
      const inv = 1 / ang;
      const half = ang * 0.5;
      const s = Math.sin(half);
      const dx = dAngX * inv * s;
      const dy = dAngY * inv * s;
      const dw = Math.cos(half);
      const nx = dw * tqx + dx * tqw + dy * tqz;
      const ny = dw * tqy - dx * tqz + dy * tqw;
      const nz = dw * tqz + dx * tqy - dy * tqx;
      const nw = dw * tqw - dx * tqx - dy * tqy;
      const len = Math.hypot(nx, ny, nz, nw) || 1;
      tqx = nx / len;
      tqy = ny / len;
      tqz = nz / len;
      tqw = nw / len;
    }
    let dragVelY = 0;
    let dragVelX = 0;
    const DRAG_THRESHOLD = 5;

    const MAX_HOLD_SEC = 1.5;
    const shockwaves = [];
    let holdActive = false;
    let holdX = 0.5;
    let holdY = 0.5;
    let holdTime = 0;
    let holdCharge = 0;
    let holdStrength = 0;
    let holdLockFired = false;
    let lastClickTime = 0;
    let clickCombo = 0;

    window.__moonState = () => ({
      simTime,
      rotY: lastRotY,
      rotX: lastRotX,
      quat: [sqx, sqy, sqz, sqw],
      dustCount: DUST_COUNT,
      dustQuat: [dqx, dqy, dqz, dqw],
      isDragging,
      dragVelY,
      dragVelX,
      holdTime,
      holdCharge,
      activeWaves: shockwaves.map((s) => ({
        rad: s.rad,
        maxRad: s.maxRad,
        strength: s.strength,
        charge: s.charge,
        env: s.env,
      })),
      sound: sound.getStats(),
    });

    injectShockwave = (nx, ny, strength, charge = 0) => {
      if (reducedMotion) return;
      const ch = clamp(charge || 0, 0, 1);
      const st = strength || 1.0;
      const baseMaxRad = Math.max(2.35, Math.hypot(aspect, 1.0) * 1.38);
      let activeWaveCount = 0;
      let oldestActive = null;
      for (let i = 0; i < shockwaves.length; i++) {
        if (!shockwaves[i].retire) {
          activeWaveCount++;
          if (!oldestActive) oldestActive = shockwaves[i];
        }
      }
      if (activeWaveCount >= MAX_WAVES - 2 && oldestActive) {
        oldestActive.retire = true;
      }
      if (shockwaves.length >= MAX_WAVES) {
        let minIdx = 0;
        for (let i = 1; i < shockwaves.length; i++) {
          if (shockwaves[i].env < shockwaves[minIdx].env) minIdx = i;
        }
        shockwaves.splice(minIdx, 1);
      }
      shockwaves.push({
        x: nx,
        y: ny,
        ndcX: nx * 2 - 1,
        ndcY: ny * 2 - 1,
        age: 0,
        duration: 2.15 + ch * 0.55,
        maxRad: baseMaxRad * (1.0 + ch * 0.35),
        rad: 0.015,
        env: 0,
        strength: st,
        charge: ch,
        fadeOut: 1,
        retire: false,
      });

      const count = Math.round(
        28 + ch * 44 + Math.min(12, Math.max(0, st - 1.0 - ch * 1.15) * 32)
      );
      const spanScale = Math.max(1.0, Math.hypot(aspect, 1.0) / 1.85);
      const spdMul = (0.88 + st * 0.12) * (1.0 + ch * 0.36);
      const ox = (nx * 2 - 1) * aspect;
      const oy = ny * 2 - 1;
      for (let i = 0; i < count; i++) {
        const idx = burstCursor;
        burstCursor = (burstCursor + 1) % BURST_COUNT;
        const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
        const isSpark = i % 5 < 3;
        const spd = isSpark
          ? (0.62 + Math.random() * 1.18) * spanScale * spdMul
          : (0.24 + Math.random() * 0.56) * spanScale * spdMul;

        bPosX[idx] = ox;
        bPosY[idx] = oy;
        bVelX[idx] = Math.cos(ang) * spd;
        bVelY[idx] = Math.sin(ang) * spd;
        bAge[idx] = 0;
        bLife[idx] =
          (isSpark
            ? 1.05 + Math.random() * 0.65
            : 1.25 + Math.random() * 0.7) +
          ch * 0.45;
        bSize[idx] =
          (isSpark
            ? 1.8 + Math.random() * 2.0
            : 2.6 + Math.random() * 2.8) *
          (1.0 + ch * 0.28);
        bTone[idx] = isSpark
          ? 0.75 + Math.random() * 0.25
          : 0.35 + Math.random() * 0.45;
        bBokeh[idx] = isSpark
          ? 0.04 + Math.random() * 0.14
          : 0.55 + Math.random() * 0.33;
        bCurl[idx] =
          (Math.random() < 0.5 ? -1 : 1) *
          (isSpark
            ? 0.38 + Math.random() * 0.47
            : 0.18 + Math.random() * 0.24);
        bPhase[idx] = Math.random() * Math.PI * 2;
      }
    };

    function measureAnchor() {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const rect = anchor.getBoundingClientRect();
      const size = Math.max(rect.width, 160);
      centerNdcX = ((rect.left + rect.width / 2) / w) * 2 - 1;
      centerNdcY = 1 - ((rect.top + rect.height / 2) / h) * 2;
      // Monumental centered scale filling #moonAnchor without clipping orbital rings
      ndcRadius = size / h / 1.24;
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(window.innerWidth * dpr));
      const h = Math.max(1, Math.round(window.innerHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      aspect = w / h;
      const starSpanX = Math.max(aspect, 1.15) * 1.12;
      for (let i = 0; i < STAR_COUNT; i++) {
        basePos[i * 3] = starNormX[i] * starSpanX;
      }
      measureAnchor();
    }

    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(measureAnchor).observe(anchor);
    }

    function isOverInteractive(target) {
      return !!(
        target &&
        target.closest &&
        target.closest("a, button, [data-nav-dock]")
      );
    }

    function updateHoverCursor(clientX, clientY, target) {
      if (isTouch || reducedMotion) return;
      if (isDragging) {
        document.body.style.cursor = "grabbing";
        return;
      }
      if (isOverInteractive(target)) {
        document.body.style.cursor = "";
        return;
      }
      const nx = (clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = (1 - clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
      const lxLocal = ((nx - centerNdcX) * aspect) / Math.max(ndcRadius, 0.01);
      const lyLocal = (ny - centerNdcY) / Math.max(ndcRadius, 0.01);
      document.body.style.cursor =
        Math.hypot(lxLocal, lyLocal) < 1.55 ? "grab" : "";
    }

    window.addEventListener("pointermove", (e) => {
      pointerNormX = e.clientX / Math.max(window.innerWidth, 1);
      pointerNormY = 1 - e.clientY / Math.max(window.innerHeight, 1);
      pointerActive = true;

      if (isPointerDown && !reducedMotion) {
        if (activePointerId !== null && e.pointerId !== activePointerId) return;
        if (!isDragging) {
          if (Math.hypot(e.clientX - downX, e.clientY - downY) >= DRAG_THRESHOLD) {
            isDragging = true;
            holdActive = false;
            holdLockFired = false;
            holdTime = 0;
            holdCharge = 0;
            sound.stopHold();
            document.body.style.cursor = "grabbing";
            lastDragX = e.clientX;
            lastDragY = e.clientY;
            lastDragTime = performance.now();
          }
          return;
        }

        const now = performance.now();
        const dx = e.clientX - lastDragX;
        const dy = e.clientY - lastDragY;
        const dtMove = Math.max((now - lastDragTime) * 0.001, 0.006);
        const moonPx = Math.max(ndcRadius * window.innerHeight, 200);
        const radPerPx = (e.pointerType === "touch" ? 2.65 : 2.15) / moonPx;
        const dAngY = clamp(dx * radPerPx, -0.35, 0.35);
        const dAngX = clamp(dy * radPerPx, -0.35, 0.35);

        applyWorldDeltaToTarget(dAngX, dAngY);
        lastRotY += dAngY;
        lastRotX += dAngX;

        if (dtMove < 0.12) {
          const instVelY = clamp(dAngY / dtMove, -5.5, 5.5);
          const instVelX = clamp(dAngX / dtMove, -5.5, 5.5);
          dragVelY = dragVelY * 0.65 + instVelY * 0.35;
          dragVelX = dragVelX * 0.65 + instVelX * 0.35;
        }

        lastDragX = e.clientX;
        lastDragY = e.clientY;
        lastDragTime = now;
      } else {
        updateHoverCursor(e.clientX, e.clientY, e.target);
      }
    });

    window.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (isOverInteractive(e.target)) return;
      if (reducedMotion) return;
      if (activePointerId !== null) return;

      activePointerId = e.pointerId;
      isPointerDown = true;
      isDragging = false;
      downX = e.clientX;
      downY = e.clientY;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      lastDragTime = performance.now();
      dragVelX *= 0.2;
      dragVelY *= 0.2;
      tqx = sqx;
      tqy = sqy;
      tqz = sqz;
      tqw = sqw;
      holdActive = true;
      holdLockFired = false;
      holdTime = 0;
      holdCharge = 0;
      holdX = e.clientX / Math.max(window.innerWidth, 1);
      holdY = 1 - e.clientY / Math.max(window.innerHeight, 1);
      sound.startHold(holdX);
    });

    const endDrag = (e, emitRipple) => {
      if (!isPointerDown) return;
      const wasDragging = isDragging;
      const releaseCharge = holdCharge;
      isPointerDown = false;
      activePointerId = null;
      isDragging = false;
      holdActive = false;
      holdLockFired = false;
      holdTime = 0;
      sound.stopHold();
      if (!emitRipple || wasDragging) {
        holdCharge = 0;
      }
      if (wasDragging && performance.now() - lastDragTime > 80) {
        dragVelY *= 0.2;
        dragVelX *= 0.2;
      }
      if (emitRipple && !wasDragging && e) {
        const nx = e.clientX / Math.max(window.innerWidth, 1);
        const ny = 1 - e.clientY / Math.max(window.innerHeight, 1);
        const ch = clamp(releaseCharge, 0, 1);
        if (simTime - lastClickTime < 0.48 && ch < 0.15) {
          clickCombo = Math.min(clickCombo + 1, 5);
        } else {
          clickCombo = 0;
        }
        lastClickTime = simTime;
        const power = Math.min(2.25, 1.0 + ch * 1.15 + clickCombo * 0.09);
        injectShockwave(nx, ny, power, ch);

        const lxLocal =
          ((nx * 2 - 1 - centerNdcX) * aspect) / Math.max(ndcRadius, 0.01);
        const lyLocal = (ny * 2 - 1 - centerNdcY) / Math.max(ndcRadius, 0.01);
        const onMoon = Math.hypot(lxLocal, lyLocal) < 1.25;
        if (onMoon) {
          dragVelY += clamp(lxLocal * (0.22 + ch * 0.24), -0.46, 0.46);
        }
        sound.playRelease(nx, ch, clickCombo, onMoon);
      }
      if (e) {
        updateHoverCursor(e.clientX, e.clientY, e.target);
      } else {
        document.body.style.cursor = "";
      }
    };

    window.addEventListener("pointerup", (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endDrag(e, true);
    });
    window.addEventListener("pointercancel", (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endDrag(e, false);
    });
    window.addEventListener("blur", () => endDrag(null, false));
    window.addEventListener(
      "touchmove",
      (e) => {
        if (!isOverInteractive(e.target)) {
          e.preventDefault();
        }
      },
      { passive: false }
    );
    window.addEventListener("contextmenu", (e) => {
      if (isTouch && !isOverInteractive(e.target)) {
        e.preventDefault();
      }
    });

    window.addEventListener("resize", () => {
      resize();
      if (reducedMotion) renderFrame(0.016);
    });

    let rafId = 0;
    let lastNow = performance.now();

    function renderFrame(dt) {
      const elapsed = simTime;
      const ptrFollow = 1 - Math.exp(-3.5 * dt);

      // Silky cubic-out fade + 0.94 -> 1.0 settle over 1.0s with zero jump
      const introRaw = reducedMotion ? 1 : Math.min(1, introTime / 1.0);
      const intro = 1 - Math.pow(1 - introRaw, 3);
      const introScale = 0.94 + 0.06 * intro;

      smoothPtrX += (pointerNormX - smoothPtrX) * ptrFollow;
      smoothPtrY += (pointerNormY - smoothPtrY) * ptrFollow;

      if (reducedMotion || !pointerActive) {
        smoothPtrActive += (0 - smoothPtrActive) * (1 - Math.exp(-6 * dt));
        ptrVelX = 0;
        ptrVelY = 0;
      } else {
        smoothPtrActive += (1 - smoothPtrActive) * (1 - Math.exp(-6 * dt));
        const invDt = 1 / Math.max(dt, 0.004);
        const rawPtrVelX = clamp((smoothPtrX - prevSmoothPtrX) * invDt, -3.5, 3.5);
        const rawPtrVelY = clamp((smoothPtrY - prevSmoothPtrY) * invDt, -3.5, 3.5);
        const vFollow = 1 - Math.exp(-8 * dt);
        ptrVelX += (rawPtrVelX - ptrVelX) * vFollow;
        ptrVelY += (rawPtrVelY - ptrVelY) * vFollow;
      }
      prevSmoothPtrX = smoothPtrX;
      prevSmoothPtrY = smoothPtrY;
      const ptrSpeed = reducedMotion
        ? 0
        : Math.min(1.0, Math.hypot(ptrVelX, ptrVelY) * 0.65);

      // Smooth rotational inertia & decoupled target tracking
      let spinSoundSpeed = 0;
      if (!reducedMotion) {
        if (!isDragging) {
          const stepX = dragVelX * dt;
          const stepY = (dragVelY + 0.028) * dt;
          applyWorldDeltaToTarget(stepX, stepY);
          lastRotX += stepX;
          lastRotY += stepY;
          const velDecay = Math.exp(-2.1 * dt);
          dragVelY *= velDecay;
          dragVelX *= velDecay;
        }
        const follow = 1 - Math.exp(-(isDragging ? 22 : 16) * dt);
        const dotQ = sqx * tqx + sqy * tqy + sqz * tqz + sqw * tqw;
        const signQ = dotQ < 0 ? -1 : 1;
        const rx = sqx + (tqx * signQ - sqx) * follow;
        const ry = sqy + (tqy * signQ - sqy) * follow;
        const rz = sqz + (tqz * signQ - sqz) * follow;
        const rw = sqw + (tqw * signQ - sqw) * follow;
        const rLenQ = Math.hypot(rx, ry, rz, rw) || 1;
        sqx = rx / rLenQ;
        sqy = ry / rLenQ;
        sqz = rz / rLenQ;
        sqw = rw / rLenQ;

        const dotPrev = Math.abs(
          sqx * prevSqx + sqy * prevSqy + sqz * prevSqz + sqw * prevSqw
        );
        const frameAng = 2 * Math.acos(Math.min(1, dotPrev));
        const rawAngSpeed = dt > 0.001 ? frameAng / dt : 0;
        // Subtract constant idle auto-rotation (~0.028 rad/s) so resting Moon stays silent
        spinSoundSpeed = Math.max(0, rawAngSpeed - 0.08);
        prevSqx = sqx;
        prevSqy = sqy;
        prevSqz = sqz;
        prevSqw = sqw;

        const dustFollow = 1 - Math.exp(-(isDragging ? 6.2 : 3.8) * dt);
        const dotD = dqx * sqx + dqy * sqy + dqz * sqz + dqw * sqw;
        const signD = dotD < 0 ? -1 : 1;
        const drx = dqx + (sqx * signD - dqx) * dustFollow;
        const dry = dqy + (sqy * signD - dqy) * dustFollow;
        const drz = dqz + (sqz * signD - dqz) * dustFollow;
        const drw = dqw + (sqw * signD - dqw) * dustFollow;
        const dLenQ = Math.hypot(drx, dry, drz, drw) || 1;
        dqx = drx / dLenQ;
        dqy = dry / dLenQ;
        dqz = drz / dLenQ;
        dqw = drw / dLenQ;
      }

      const ptrNdcX = smoothPtrX * 2 - 1;
      const ptrNdcY = smoothPtrY * 2 - 1;

      const moonAspectX = centerNdcX * aspect;
      const moonAspectY = centerNdcY;
      if (holdActive && !isDragging && !reducedMotion) {
        holdTime = Math.min(MAX_HOLD_SEC, holdTime + dt);
        const rawCharge = clamp((holdTime - 0.06) / (MAX_HOLD_SEC - 0.06), 0, 1);
        holdCharge = 1 - Math.pow(1 - rawCharge, 1.55);
        holdStrength += (1 - holdStrength) * (1 - Math.exp(-12 * dt));
        sound.updateHold(holdCharge, holdX);
        if (holdCharge >= 0.999 && !holdLockFired) {
          holdLockFired = true;
          sound.playChargeLock(holdX);
        }
      } else {
        holdStrength *= Math.exp(-14 * dt);
        if (holdStrength < 0.002) {
          holdStrength = 0;
          holdCharge = 0;
        }
      }
      sound.updateSpin(spinSoundSpeed, smoothPtrX, dt);
      for (let s = shockwaves.length - 1; s >= 0; s--) {
        const sw = shockwaves[s];
        sw.age += dt;
        const p = sw.age / sw.duration;
        if (sw.retire) {
          sw.fadeOut *= Math.exp(-11 * dt);
        }
        if (p >= 1 || sw.fadeOut < 0.012) {
          shockwaves.splice(s, 1);
          continue;
        }
        const ease = 1 - Math.pow(1 - p, 2.25);
        sw.rad = 0.015 + ease * sw.maxRad;
        sw.env =
          smoothstep(0.0, 0.05, p) *
          Math.pow(1 - p, 1.32) *
          sw.strength *
          sw.fadeOut;
        sw.ndcX = sw.x * 2 - 1;
        sw.ndcY = sw.y * 2 - 1;
      }

      const m00 = 1 - 2 * (sqy * sqy + sqz * sqz);
      const m01 = 2 * (sqx * sqy - sqz * sqw);
      const m02 = 2 * (sqx * sqz + sqy * sqw);
      const m10 = 2 * (sqx * sqy + sqz * sqw);
      const m11 = 1 - 2 * (sqx * sqx + sqz * sqz);
      const m12 = 2 * (sqy * sqz - sqx * sqw);
      const m20 = 2 * (sqx * sqz - sqy * sqw);
      const m21 = 2 * (sqy * sqz + sqx * sqw);
      const m22 = 1 - 2 * (sqx * sqx + sqy * sqy);

      const d00 = 1 - 2 * (dqy * dqy + dqz * dqz);
      const d01 = 2 * (dqx * dqy - dqz * dqw);
      const d02 = 2 * (dqx * dqz + dqy * dqw);
      const d10 = 2 * (dqx * dqy + dqz * dqw);
      const d11 = 1 - 2 * (dqx * dqx + dqz * dqz);
      const d12 = 2 * (dqy * dqz - dqx * dqw);
      const d20 = 2 * (dqx * dqz - dqy * dqw);
      const d21 = 2 * (dqy * dqz + dqx * dqw);
      const d22 = 1 - 2 * (dqx * dqx + dqy * dqy);

      const starShiftX = (smoothPtrX - 0.5) * 0.10;
      const starShiftY = (smoothPtrY - 0.5) * 0.075;
      const SPRING_K = 26.0;
      const SPRING_DAMP = 9.2;
      const springDamp = Math.exp(-SPRING_DAMP * dt);

      for (let i = 0; i < TOTAL; i++) {
        const i3 = i * 3;
        const bx0 = basePos[i3];
        const by0 = basePos[i3 + 1];
        const bz0 = basePos[i3 + 2];

        let tx, ty, tz;
        let snx = 0,
          sny = 0,
          snz = 0;
        let curAlpha = baseAlpha[i];
        let curSize = sizes[i];
        let curTone = 0.35;
        let curBokeh = 0.0;
        let swellHighlight = 0;
        let visOcc = 1.0;

        if (kind[i] === 0) {
          const parallax = 0.55 + bz0 * 0.35;
          tx =
            bx0 +
            Math.sin(elapsed * 0.08 + i) * 0.028 -
            starShiftX * parallax;
          ty =
            by0 +
            Math.cos(elapsed * 0.07 + i * 0.7) * 0.028 -
            starShiftY * parallax;
          tz = bz0;
          const twinkle = reducedMotion
            ? 1.0
            : 0.85 + 0.15 * Math.sin(elapsed * 0.85 + i * 1.7);
          curAlpha = baseAlpha[i] * twinkle;
          curTone = 0.25 + (bz0 + 0.8) * 0.22;
          curBokeh = Math.abs(bz0) * 0.35;

          if (!reducedMotion) {
            offVel[i3] = (offVel[i3] - offPos[i3] * SPRING_K * dt) * springDamp;
            offVel[i3 + 1] =
              (offVel[i3 + 1] - offPos[i3 + 1] * SPRING_K * dt) * springDamp;
            offVel[i3 + 2] =
              (offVel[i3 + 2] - offPos[i3 + 2] * SPRING_K * dt) * springDamp;

            const perspS = CAM_D / Math.max(CAM_D - tz, 0.6);
            const sxNdc = (((tx + offPos[i3]) * perspS) / aspect) * 0.95;
            const syNdc = (ty + offPos[i3 + 1]) * perspS * 0.95;

            if (pointerActive) {
              const sdx = (sxNdc - ptrNdcX) * aspect;
              const sdy = syNdc - ptrNdcY;
              const sd2 = sdx * sdx + sdy * sdy;
              if (sd2 < 0.42 * 0.42) {
                const envS = Math.exp(-sd2 / (0.42 * 0.42 * 0.45));
                if (ptrSpeed > 0.01) {
                  offVel[i3] += ptrVelX * envS * 0.65 * dt;
                  offVel[i3 + 1] += ptrVelY * envS * 0.65 * dt;
                }
                if (sd2 > 0.0004) {
                  const sd = Math.sqrt(sd2);
                  const part = envS * 0.14 * dt;
                  offVel[i3] += (sdx / sd) * part;
                  offVel[i3 + 1] += (sdy / sd) * part;
                }
                swellHighlight = envS * (0.22 + 0.16 * ptrSpeed);
              }
            }

            if (holdActive && !isDragging && holdCharge > 0.04) {
              const hNdcX = holdX * 2 - 1;
              const hNdcY = holdY * 2 - 1;
              const hdx = (hNdcX - sxNdc) * aspect;
              const hdy = hNdcY - syNdc;
              const hd2 = hdx * hdx + hdy * hdy;
              const hRad = 0.55 + 0.45 * holdCharge;
              if (hd2 < hRad * hRad && hd2 > 0.0004) {
                const hd = Math.sqrt(hd2);
                const envH = Math.exp(-hd2 / (hRad * hRad * 0.42));
                const pull = envH * holdCharge * 1.45 * dt;
                offVel[i3] += (hdx / hd) * pull;
                offVel[i3 + 1] += (hdy / hd) * pull;
                swellHighlight = Math.max(
                  swellHighlight,
                  envH * holdCharge * 0.38
                );
              }
            }

            for (let s = 0; s < shockwaves.length; s++) {
              const sw = shockwaves[s];
              if (sw.env < 0.015) continue;
              const sdx = (sxNdc - sw.ndcX) * aspect;
              const sdy = syNdc - sw.ndcY;
              const dist = Math.hypot(sdx, sdy);
              if (Math.abs(dist - sw.rad) > 0.45) continue;
              const band = Math.exp(-Math.pow((dist - sw.rad) / 0.13, 2.0));
              if (band > 0.03 && dist > 0.001) {
                const push = band * sw.env * 2.2 * dt;
                offVel[i3] += (sdx / dist) * push;
                offVel[i3 + 1] += (sdy / dist) * push;
                swellHighlight = Math.max(
                  swellHighlight,
                  Math.min(0.85, band * sw.env * 0.55)
                );
              }
            }

            let ox = offPos[i3] + offVel[i3] * dt;
            let oy = offPos[i3 + 1] + offVel[i3 + 1] * dt;
            let oz = offPos[i3 + 2] + offVel[i3 + 2] * dt;
            const olen = Math.hypot(ox, oy, oz);
            if (olen > 0.16) {
              const inv = 0.16 / olen;
              ox *= inv;
              oy *= inv;
              oz *= inv;
            }
            offPos[i3] = ox;
            offPos[i3 + 1] = oy;
            offPos[i3 + 2] = oz;
          }
        } else {
          if (kind[i] === 1) {
            const si = i - STAR_COUNT;
            const si3 = si * 3;
            const nx0 = sphereNormals[si3];
            const ny0 = sphereNormals[si3 + 1];
            const nz0 = sphereNormals[si3 + 2];

            const x1 = bx0 * m00 + by0 * m01 + bz0 * m02;
            const y2 = bx0 * m10 + by0 * m11 + bz0 * m12;
            const z2 = bx0 * m20 + by0 * m21 + bz0 * m22;

            const nx1 = nx0 * m00 + ny0 * m01 + nz0 * m02;
            const ny2 = nx0 * m10 + ny0 * m11 + nz0 * m12;
            const nz2 = nx0 * m20 + ny0 * m21 + nz0 * m22;
            snx = nx1;
            sny = ny2;
            snz = nz2;

            // Gentle 3D harmonic tangent wave shimmer across lunar surface
            let w1 = 0,
              w2 = 0;
            if (!reducedMotion) {
              w1 = Math.sin(nx0 * 4.4 + ny0 * 3.1 + elapsed * 1.15);
              w2 = Math.cos(nz0 * 4.7 - ny0 * 2.7 + elapsed * 0.92);
              const rawX = w1 * 0.7 + w2 * 0.3;
              const rawY = w2 * 0.7 - w1 * 0.3;
              const rawZ = (w1 - w2) * 0.5;
              const nProj = rawX * nx1 + rawY * ny2 + rawZ * nz2;
              tx = x1 + (rawX - nProj * nx1) * 0.014;
              ty = y2 + (rawY - nProj * ny2) * 0.014;
              tz = z2 + (rawZ - nProj * nz2) * 0.014;
            } else {
              tx = x1;
              ty = y2;
              tz = z2;
            }

            const dot = nx1 * sx + ny2 * sy + nz2 * sz;
            const lit = Math.max(0, dot);
            const rim = Math.pow(1 - Math.abs(nz2), 2.3) * 0.24;
            const backOcc = 0.02 + 0.98 * smoothstep(-0.36, 0.06, tz);
            visOcc = backOcc;
            const shimmer = reducedMotion ? 1.0 : 0.93 + 0.07 * (w1 * w2);

            curAlpha =
              Math.min(
                1.0,
                (0.11 + 0.94 * Math.pow(lit, 0.72) + rim * 1.45) *
                  mariaMod[si] *
                  shimmer
              ) * backOcc;
            curSize = 1.9 + lit * 2.5 + sizeRand[si];
            curTone = Math.min(1.0, 0.18 + lit * 0.82 + rim * 0.35);
            curBokeh = 0.04;
          } else if (kind[i] === 2) {
            const ri = i - STAR_COUNT - SPHERE_COUNT;
            const rt = ringTilts[ringIdx[ri]];
            const ang =
              ringAng0[ri] + (reducedMotion ? 0 : ringSpeed[ri] * elapsed);
            const rr = ringRad[ri];
            const ry0 = ringY0[ri];

            const rx0 = Math.cos(ang) * rr;
            const rz0 = Math.sin(ang) * rr;
            const rty = ry0 * rt.cxR - rz0 * rt.sxR;
            const rtz = ry0 * rt.sxR + rz0 * rt.cxR;
            const rbx = rx0 * rt.czR - rty * rt.szR;
            const rby = rx0 * rt.szR + rty * rt.czR;

            tx = rbx * m00 + rby * m01 + rtz * m02;
            ty = rbx * m10 + rby * m11 + rtz * m12;
            tz = rbx * m20 + rby * m21 + rtz * m22;

            // Smooth occlusion behind projected lunar disc
            const persp = CAM_D / Math.max(CAM_D - tz, 0.6);
            const projR = Math.hypot(tx * persp, ty * persp);
            const discMask = 1.0 - smoothstep(0.92, 1.06, projR);
            const depthMask = smoothstep(0.02, -0.22, tz);
            const ringOcc = 1.0 - discMask * depthMask * 0.93;
            visOcc = ringOcc;

            const frontBoost = 0.55 + 0.55 * smoothstep(-1.45, 1.45, tz);
            curAlpha = Math.min(1.0, baseAlpha[i] * frontBoost * ringOcc);

            const dof = Math.min(1.0, Math.abs(tz - 0.1) / 1.35);
            curBokeh = 0.16 + dof * 0.72;
            curSize = sizes[i] * (1.0 + dof * 0.55);
            curTone = 0.24 + 0.52 * smoothstep(-0.6, 1.2, tz);
          } else {
            const di = i - STAR_COUNT - SPHERE_COUNT - RING_COUNT;
            const ang =
              dustAng0[di] + (reducedMotion ? 0 : dustSpeed[di] * elapsed);
            const rr = dustRad[di];
            const lat = dustLat[di];
            const cLat = Math.cos(lat);
            const ph = dustPhase[di];
            const bob = reducedMotion
              ? 0
              : Math.sin(elapsed * 0.42 + ph) * 0.045;

            const dbx = Math.cos(ang) * rr * cLat;
            const dby = Math.sin(lat) * rr + bob;
            const dbz = Math.sin(ang) * rr * cLat;

            tx = dbx * d00 + dby * d01 + dbz * d02;
            ty = dbx * d10 + dby * d11 + dbz * d12;
            tz = dbx * d20 + dby * d21 + dbz * d22;

            // Back-of-Moon occlusion & foreground depth emphasis
            const persp = CAM_D / Math.max(CAM_D - tz, 0.6);
            const projR = Math.hypot(tx * persp, ty * persp);
            const discMask = 1.0 - smoothstep(0.90, 1.08, projR);
            const depthMask = smoothstep(0.05, -0.25, tz);
            const dustOcc = 1.0 - discMask * depthMask * 0.96;

            // Keep central title and dock calm so typography stays crisp
            const centerCalm = 0.48 + 0.52 * smoothstep(0.18, 0.92, projR);
            const frontVis = 0.14 + 0.86 * smoothstep(-0.35, 1.35, tz);
            const breath = reducedMotion
              ? 1.0
              : 0.78 + 0.22 * Math.sin(elapsed * 0.55 + ph);

            visOcc = dustOcc;
            curAlpha = Math.min(
              0.22,
              baseAlpha[i] * frontVis * dustOcc * centerCalm * breath
            );
            curBokeh = 0.76 + 0.22 * smoothstep(-0.4, 2.2, tz);
            curSize = sizes[i] * (0.85 + 0.55 * smoothstep(-0.5, 2.2, tz));
            curTone = 0.36 + 0.46 * smoothstep(-0.3, 1.8, tz);
          }

          if (!reducedMotion) {
            offVel[i3] = (offVel[i3] - offPos[i3] * SPRING_K * dt) * springDamp;
            offVel[i3 + 1] =
              (offVel[i3 + 1] - offPos[i3 + 1] * SPRING_K * dt) * springDamp;
            offVel[i3 + 2] =
              (offVel[i3 + 2] - offPos[i3 + 2] * SPRING_K * dt) * springDamp;

            const wx = tx + offPos[i3];
            const wy = ty + offPos[i3 + 1];

            if (shockwaves.length) {
              const wz = tz + offPos[i3 + 2];
              const perspM = CAM_D / Math.max(CAM_D - wz, 0.6);
              const mxNdc =
                centerNdcX + ((wx * perspM) / aspect) * ndcRadius * introScale;
              const myNdc =
                centerNdcY + wy * perspM * ndcRadius * introScale;

              for (let s = 0; s < shockwaves.length; s++) {
                const sw = shockwaves[s];
                if (sw.env < 0.015) continue;
                const dx = (mxNdc - sw.ndcX) * aspect;
                const dy = myNdc - sw.ndcY;
                const dist = Math.hypot(dx, dy);
                if (Math.abs(dist - sw.rad) > 0.45) continue;
                const band = Math.exp(-Math.pow((dist - sw.rad) / 0.16, 2.0));
                if (band > 0.02) {
                  const moonEnv = Math.min(sw.env, 1.75);
                  if (kind[i] === 1) {
                    const breath = band * moonEnv * 3.6 * dt;
                    offVel[i3] += snx * breath;
                    offVel[i3 + 1] += sny * breath;
                    offVel[i3 + 2] += snz * breath;
                    swellHighlight = Math.max(
                      swellHighlight,
                      Math.min(0.72, band * moonEnv * 0.48 * visOcc)
                    );
                  } else if (kind[i] === 2) {
                    const rLen = Math.hypot(wx, wy, wz) || 1;
                    const flutter = band * moonEnv * 2.6 * dt;
                    offVel[i3] += (wx / rLen) * flutter;
                    offVel[i3 + 1] += (wy / rLen) * flutter;
                    offVel[i3 + 2] += (wz / rLen) * flutter;
                    swellHighlight = Math.max(
                      swellHighlight,
                      Math.min(0.76, band * moonEnv * 0.52 * visOcc)
                    );
                  } else {
                    const rLen = Math.hypot(wx, wy, wz) || 1;
                    const flutter = band * moonEnv * 1.8 * dt;
                    offVel[i3] += (wx / rLen) * flutter;
                    offVel[i3 + 1] += (wy / rLen) * flutter;
                    offVel[i3 + 2] += (wz / rLen) * flutter;
                    swellHighlight = Math.max(
                      swellHighlight,
                      Math.min(0.24, band * moonEnv * 0.16 * visOcc)
                    );
                  }
                }
              }
            }

            let ox = offPos[i3] + offVel[i3] * dt;
            let oy = offPos[i3 + 1] + offVel[i3 + 1] * dt;
            let oz = offPos[i3 + 2] + offVel[i3 + 2] * dt;
            const olen = Math.hypot(ox, oy, oz);
            if (olen > 0.18) {
              const inv = 0.18 / olen;
              ox *= inv;
              oy *= inv;
              oz *= inv;
            }
            offPos[i3] = ox;
            offPos[i3 + 1] = oy;
            offPos[i3 + 2] = oz;
          }
        }

        const i7 = i * 7;
        ptData[i7] = tx + offPos[i3];
        ptData[i7 + 1] = ty + offPos[i3 + 1];
        ptData[i7 + 2] = tz + offPos[i3 + 2];
        const sizeBoost = kind[i] === 0 ? 0.2 : 0.1;
        ptData[i7 + 3] = curSize * (1 + swellHighlight * sizeBoost);
        ptData[i7 + 4] = Math.min(1.0, curAlpha + swellHighlight);
        ptData[i7 + 5] = Math.min(1.0, curTone + swellHighlight * 0.5);
        ptData[i7 + 6] = curBokeh;
      }

      // Update liquid-silver micro-starburst particle pool
      const bDamp = Math.exp(-1.25 * dt);
      for (let k = 0; k < BURST_COUNT; k++) {
        const i7 = (TOTAL + k) * 7;
        if (!reducedMotion && bLife[k] > 0 && bAge[k] < bLife[k]) {
          bAge[k] += dt;
          const ang = bCurl[k] * dt;
          const c = Math.cos(ang);
          const s = Math.sin(ang);
          const vx0 = bVelX[k];
          const vy0 = bVelY[k];
          let vx = vx0 * c - vy0 * s;
          let vy = vx0 * s + vy0 * c;

          const gx = moonAspectX - bPosX[k];
          const gy = moonAspectY - bPosY[k];
          const gDist = Math.max(Math.hypot(gx, gy), 0.2);
          const gPull = 0.28 * dt;
          vx = (vx + (gx / gDist) * gPull) * bDamp;
          vy = (vy + (gy / gDist) * gPull) * bDamp;

          bVelX[k] = vx;
          bVelY[k] = vy;
          bPosX[k] += vx * dt;
          bPosY[k] += vy * dt;

          const t = bAge[k] / bLife[k];
          const fade = smoothstep(0.0, 0.04, t) * Math.pow(1 - t, 1.45);
          const glint = 0.82 + 0.18 * Math.sin(elapsed * 14 + bPhase[k]);
          ptData[i7] = bPosX[k];
          ptData[i7 + 1] = bPosY[k];
          ptData[i7 + 2] = 0.0;
          ptData[i7 + 3] = bSize[k] * (0.75 + 0.35 * (1 - t));
          ptData[i7 + 4] = fade * glint;
          ptData[i7 + 5] = bTone[k];
          ptData[i7 + 6] = bBokeh[k];
        } else {
          ptData[i7] = 99.0;
          ptData[i7 + 1] = 99.0;
          ptData[i7 + 2] = 0.0;
          ptData[i7 + 3] = 1.0;
          ptData[i7 + 4] = 0.0;
          ptData[i7 + 5] = 0.5;
          ptData[i7 + 6] = 0.0;
        }
      }

      // Draw 0: Obsidian-Titanium volumetric atmosphere locked to #moonAnchor
      gl.disable(gl.BLEND);
      gl.useProgram(bgProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
      gl.enableVertexAttribArray(bgLoc.pos);
      gl.vertexAttribPointer(bgLoc.pos, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(bgLoc.res, canvas.width, canvas.height);
      gl.uniform1f(bgLoc.aspect, aspect);
      gl.uniform2f(bgLoc.center, centerNdcX, centerNdcY);
      gl.uniform1f(bgLoc.ndcRadius, ndcRadius);
      gl.uniform1f(bgLoc.intro, intro);
      gl.uniform1f(bgLoc.introScale, introScale);
      gl.uniform1f(bgLoc.time, elapsed);
      gl.uniform3f(bgLoc.lightDir, sx, sy, sz);
      gl.uniform2f(bgLoc.pointer, smoothPtrX, smoothPtrY);
      gl.uniform1f(bgLoc.ptrActive, reducedMotion ? 0 : smoothPtrActive);
      const activeCount = reducedMotion
        ? 0
        : Math.min(shockwaves.length, MAX_WAVES);
      if (bgLoc.ripCount) {
        gl.uniform1i(bgLoc.ripCount, activeCount);
      }
      if (activeCount > 0 && bgLoc.rips) {
        for (let k = 0; k < activeCount; k++) {
          const sw = shockwaves[k];
          const k4 = k * 4;
          ripUniformData[k4] = sw.x;
          ripUniformData[k4 + 1] = sw.y;
          ripUniformData[k4 + 2] = sw.rad;
          ripUniformData[k4 + 3] = sw.env;
        }
        gl.uniform4fv(bgLoc.rips, ripUniformData);
      }
      gl.uniform4f(
        bgLoc.hold,
        holdX,
        holdY,
        reducedMotion ? 0 : holdStrength,
        reducedMotion ? 0 : holdCharge
      );
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);

      // Draw 1: Two depth-shaded luminous titanium orbital arcs around #moonAnchor
      let lv = 0;
      const pushSeg = (p0, p1) => {
        lineData[lv++] = p0[0];
        lineData[lv++] = p0[1];
        lineData[lv++] = p0[2];
        lineData[lv++] = p0[3];
        lineData[lv++] = p1[0];
        lineData[lv++] = p1[1];
        lineData[lv++] = p1[2];
        lineData[lv++] = p1[3];
      };

      const ringPt = (ang, rc, rt) => {
        const rx0 = Math.cos(ang) * rc.rad;
        const rz0 = Math.sin(ang) * rc.rad;
        const ty = -rz0 * rt.sxR;
        const tz = rz0 * rt.cxR;
        const rx1 = rx0 * rt.czR - ty * rt.szR;
        const ry1 = rx0 * rt.szR + ty * rt.czR;
        const xw = rx1 * m00 + ry1 * m01 + tz * m02;
        const yw = rx1 * m10 + ry1 * m11 + tz * m12;
        const zw2 = rx1 * m20 + ry1 * m21 + tz * m22;

        const persp = CAM_D / Math.max(CAM_D - zw2, 0.6);
        const projR = Math.hypot(xw * persp, yw * persp);
        const discMask = 1.0 - smoothstep(0.92, 1.06, projR);
        const depthMask = smoothstep(0.02, -0.22, zw2);
        const occ = 1.0 - discMask * depthMask * 0.94;
        const depthShade = 0.42 + 0.78 * smoothstep(-rc.rad, rc.rad, zw2);
        return [xw, yw, zw2, rc.alpha * depthShade * occ];
      };

      for (let rIdx = 0; rIdx < ringConfigs.length; rIdx++) {
        const rc = ringConfigs[rIdx];
        const rt = ringTilts[rIdx];
        for (let k = 0; k < RING_SEGS; k++) {
          const a0 = (k / RING_SEGS) * Math.PI * 2;
          const a1 = ((k + 1) / RING_SEGS) * Math.PI * 2;
          pushSeg(ringPt(a0, rc, rt), ringPt(a1, rc, rt));
        }
      }

      gl.useProgram(lineProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, lineData.subarray(0, lv), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(lnLoc.pos);
      gl.vertexAttribPointer(lnLoc.pos, 3, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(lnLoc.alpha);
      gl.vertexAttribPointer(lnLoc.alpha, 1, gl.FLOAT, false, 16, 12);
      gl.uniform2f(lnLoc.center, centerNdcX, centerNdcY);
      gl.uniform1f(lnLoc.aspect, aspect);
      gl.uniform1f(lnLoc.ndcRadius, ndcRadius);
      gl.uniform1f(lnLoc.introScale, introScale);
      gl.uniform1f(lnLoc.introAlpha, intro);
      gl.drawArrays(gl.LINES, 0, lv / 4);

      // Draw 2: Deep-field ambient stars + #moonAnchor-locked lunar sphere & ring particles
      gl.useProgram(ptProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf);
      gl.bufferData(gl.ARRAY_BUFFER, ptData, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(ptLoc.pos);
      gl.vertexAttribPointer(ptLoc.pos, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(ptLoc.size);
      gl.vertexAttribPointer(ptLoc.size, 1, gl.FLOAT, false, 28, 12);
      gl.enableVertexAttribArray(ptLoc.alpha);
      gl.vertexAttribPointer(ptLoc.alpha, 1, gl.FLOAT, false, 28, 16);
      gl.enableVertexAttribArray(ptLoc.tone);
      gl.vertexAttribPointer(ptLoc.tone, 1, gl.FLOAT, false, 28, 20);
      gl.enableVertexAttribArray(ptLoc.bokeh);
      gl.vertexAttribPointer(ptLoc.bokeh, 1, gl.FLOAT, false, 28, 24);
      gl.uniform1f(ptLoc.aspect, aspect);
      gl.uniform1f(ptLoc.dpr, dpr);

      // Stars across full viewport
      gl.uniform2f(ptLoc.center, 0.0, 0.0);
      gl.uniform1f(ptLoc.ndcRadius, 0.95);
      gl.uniform1f(ptLoc.introScale, 1.0);
      gl.uniform1f(ptLoc.introAlpha, intro);
      gl.drawArrays(gl.POINTS, 0, STAR_COUNT);

      // Lunar sphere & rings locked to #moonAnchor
      gl.uniform2f(ptLoc.center, centerNdcX, centerNdcY);
      gl.uniform1f(ptLoc.ndcRadius, ndcRadius);
      gl.uniform1f(ptLoc.introScale, introScale);
      gl.uniform1f(ptLoc.introAlpha, intro);
      gl.drawArrays(gl.POINTS, STAR_COUNT, MOON_COUNT);

      // Liquid-silver micro-starburst particles in full-screen aspect-NDC
      gl.uniform2f(ptLoc.center, 0.0, 0.0);
      gl.uniform1f(ptLoc.ndcRadius, 1.0);
      gl.uniform1f(ptLoc.introScale, 1.0);
      gl.uniform1f(ptLoc.introAlpha, 1.0);
      gl.drawArrays(gl.POINTS, STAR_COUNT + MOON_COUNT, BURST_COUNT);
    }

    function loop(now) {
      const rawDt = (now - lastNow) * 0.001;
      lastNow = now;
      const dt = rawDt > 0.25 ? 0.016 : clamp(rawDt, 0.001, 0.033);
      if (!document.hidden) {
        simTime += dt;
        introTime = Math.min(1.0, introTime + dt);
        renderFrame(dt);
      }
      rafId = requestAnimationFrame(loop);
    }

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        holdActive = false;
        holdLockFired = false;
        holdTime = 0;
        holdCharge = 0;
        holdStrength = 0;
        sound.silence();
        endDrag(null, false);
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        lastNow = performance.now();
        smoothPtrX = pointerNormX;
        smoothPtrY = pointerNormY;
        prevSmoothPtrX = smoothPtrX;
        prevSmoothPtrY = smoothPtrY;
        ptrVelX = 0;
        ptrVelY = 0;
        if (!reducedMotion && !rafId) {
          rafId = requestAnimationFrame(loop);
        }
      }
    });

    resize();
    if (reducedMotion) {
      renderFrame(0.016);
    } else {
      lastNow = performance.now();
      rafId = requestAnimationFrame(loop);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    initEthCopy();
    initNavDock();
    initQuietChrome();
    initSoundToggle();
    initWebGLParticleMoon();
  });
})();
