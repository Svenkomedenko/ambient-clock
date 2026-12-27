/*
 * Pomodoro timer logic and its chime (ES5, no page elements).
 * One round is a focus phase followed by a break.
 */
(function (global) {
  'use strict';

  /*
   * opt.plan()  -> { focus: minutes, rest: minutes, rounds: n }, read when a phase starts
   * opt.save(state) stores the timer, so leaving the app does not lose it
   * opt.ended(next) runs when time is up; next is 'focus', 'rest' or 'idle'
   */
  function Timer(opt) {
    this.opt = opt;
    this.clear();
  }

  Timer.prototype.clear = function () {
    this.phase = 'idle';
    this.round = 0;
    this.length = 0;    /* of this phase, in ms */
    this.endsAt = 0;
    this.pausedLeft = 0;
    this.paused = false;
  };

  Timer.prototype.store = function () {
    this.opt.save(this.phase === 'idle' ? null : {
      phase: this.phase, round: this.round, length: this.length,
      endsAt: this.endsAt, pausedLeft: this.pausedLeft, paused: this.paused
    });
  };

  /* Phases end on a whole second, so the count changes together with the clock. */
  function wholeSecond(ms) { return Math.floor(ms / 1000) * 1000; }

  Timer.prototype.begin = function (phase, round, at) {
    this.phase = phase;
    this.round = round;
    this.length = this.opt.plan()[phase] * 60000;
    this.endsAt = wholeSecond(at + this.length);
    this.paused = false;
  };

  Timer.prototype.start = function (now) {
    this.begin('focus', 1, now);
    this.store();
  };

  Timer.prototype.stop = function () {
    this.clear();
    this.store();
  };

  Timer.prototype.next = function (at) {
    if (this.phase === 'focus') {
      this.begin('rest', this.round, at);
    } else if (this.round < this.opt.plan().rounds) {
      this.begin('focus', this.round + 1, at);
    } else {
      this.clear();
    }
  };

  Timer.prototype.skip = function (now) {
    if (this.phase === 'idle') { return; }
    this.next(now);
    this.store();
  };

  Timer.prototype.togglePause = function (now) {
    if (this.phase === 'idle') { return; }
    if (this.paused) {
      this.endsAt = wholeSecond(now + this.pausedLeft);
    } else {
      this.pausedLeft = Math.max(1000, this.endsAt - now);
    }
    this.paused = !this.paused;
    this.store();
  };

  /* Call every second. Catches up if the TV had suspended the app. */
  Timer.prototype.update = function (now) {
    var changed = false;
    while (this.phase !== 'idle' && !this.paused && now >= this.endsAt) {
      this.next(this.endsAt);
      changed = true;
    }
    if (changed) {
      this.store();
      this.opt.ended(this.phase);
    }
  };

  Timer.prototype.secondsLeft = function (now) {
    var ms = this.paused ? this.pausedLeft : this.endsAt - now;
    return this.phase === 'idle' ? 0 : Math.max(0, Math.ceil(ms / 1000));
  };

  /* Continue a stored timer, unless its phase ended while the app was closed. */
  Timer.prototype.restore = function (s, now) {
    var ok = s && (s.phase === 'focus' || s.phase === 'rest') && s.round >= 1 && s.length > 0 &&
      (s.paused === true ? s.pausedLeft > 0 && s.pausedLeft <= s.length + 1000 :
        s.endsAt > now && s.endsAt - now <= s.length + 1000);
    if (!ok) { return; }
    this.phase = s.phase;
    this.round = s.round;
    this.length = s.length;
    this.endsAt = s.endsAt;
    this.pausedLeft = s.pausedLeft;
    this.paused = s.paused === true;
  };

  /* ---------- chime: soft bell notes made with Web Audio, no sound file ---------- */

  var context = null;

  /* Call from a key press: browsers only allow sound after one. */
  function prepareChime() {
    var Context = global.AudioContext || global.webkitAudioContext;
    try {
      context = context || new Context();
      if (context.state === 'suspended' && context.resume) { context.resume(); }
    } catch (e) {
      context = null;
    }
  }

  function bell(frequency, at) {
    [[1, 0.22, 2.4], [2, 0.09, 1.5], [3.01, 0.035, 0.8]].forEach(function (partial) {
      var tone = context.createOscillator();
      var gain = context.createGain();
      tone.frequency.value = frequency * partial[0];
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(partial[1], at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + partial[2]);
      tone.connect(gain);
      gain.connect(context.destination);
      tone.start(at);
      tone.stop(at + partial[2] + 0.05);
    });
  }

  /* Rising notes call back to work, falling ones announce a break. */
  function chime(next) {
    var notes = { focus: [523.25, 659.25, 783.99], rest: [783.99, 659.25, 523.25],
      idle: [523.25, 659.25, 783.99, 1046.5] }[next];
    /* A context that never got its key press would play old notes later: replace it. */
    if (context && context.state === 'suspended') {
      context.close();
      context = null;
    }
    prepareChime();
    if (!context) { return; }
    notes.forEach(function (frequency, i) {
      bell(frequency, context.currentTime + 0.05 + i * 0.28);
    });
  }

  global.Pomodoro = { Timer: Timer, prepareChime: prepareChime, chime: chime };
}(window));
