// BoxPassword 소개 페이지 움직임 — ArgusQuery 랜딩과 같은 방식:
// 불러올 때 한 번(CSS) · 들어올 때 한 번(IntersectionObserver) · 스크롤에 묶인 값(rAF 루프 하나, scroll 리스너 없음).
// 반복은 화면에 보일 때만 도는 데모 셋(클립보드 카운트다운, OTP 코드, 생성기)뿐이다.
// html.bp-js 가 없거나 움직임 줄이기면 최종 상태를 그대로 보여 준다.
(function () {
  'use strict';
  var d = document, root = d.documentElement;
  var $ = function (s, r) { return (r || d).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || d).querySelectorAll(s)); };
  var clamp = function (v, a, b) { a = a == null ? 0 : a; b = b == null ? 1 : b; return Math.max(a, Math.min(b, v)); };
  var ease = function (t) { return 1 - Math.pow(1 - t, 3); };

  // ── 테마 토글(움직임과 무관하게 항상)
  $$('[data-theme-toggle]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = root.dataset.theme === 'dark' ? 'light' : 'dark';
      root.dataset.theme = t;
      try { localStorage.setItem('bp-site-theme', t); } catch (e) {}
    });
  });
  // ── 상단 바 경계선
  var nav = $('.bp-nav');
  // ── 히어로 버튼: 이 OS 의 이름(세 이름이 한 칸을 같이 써서 폭이 변하지 않는다)
  (function () {
    var p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent;
    var touch = navigator.maxTouchPoints > 1;
    var os = /win/i.test(p) ? 'win' : (/mac/i.test(p) && !touch ? 'mac' : '');
    $$('[data-dl] [data-os]').forEach(function (s) { s.classList.toggle('on', s.dataset.os === os); });
  })();

  var motion = root.classList.contains('bp-js') && 'IntersectionObserver' in window &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── 화면에 보일 때만 도는 반복 데모
  function whileVisible(el, ms, fn) {
    if (!el) return;
    var vis = !('IntersectionObserver' in window);
    if (!vis) new IntersectionObserver(function (es) { vis = es[0].isIntersecting; }).observe(el);
    fn(true);
    if (!motion) return;
    setInterval(function () { if (vis) fn(false); }, ms);
  }

  // 클립보드 카운트다운(히어로 카드 + 고정 구간 3걸음): 30초에서 0까지, 다시 30초
  var clipLeft = 28;
  var heroCard = $('.bp-clip--hero');
  whileVisible(heroCard, 1000, function (first) {
    if (!first) clipLeft = clipLeft <= 1 ? 30 : clipLeft - 1;
    var sec = $('[data-clipsec]'), bar = $('[data-clipbar]');
    if (sec) sec.textContent = clipLeft;
    if (bar) bar.style.setProperty('--left', (clipLeft / 30).toFixed(3));
  });

  // OTP 카드: 남은 초가 줄고 0이 되면 코드가 바뀐다
  var otp = $('.bp-otp'), otpLeft = 18;
  var codes = ['482 913', '107 582', '936 240', '351 768', '829 104'], ci = 0;
  whileVisible(otp, 1000, function (first) {
    if (!first) { otpLeft -= 1; if (otpLeft <= 0) { otpLeft = 30; ci = (ci + 1) % codes.length; $('[data-otpcode]').textContent = codes[ci]; } }
    $('[data-otpsec]').textContent = otpLeft;
    $('[data-otpring]').style.setProperty('--p', Math.round(otpLeft / 30 * 100));
    otp.classList.toggle('low', otpLeft <= 5);
  });

  // 생성기: 무작위 · 패스프레이즈 후보가 번갈아
  var gens = [
    ['vT7#qLm9!xR2@pZw4&Nc', '무작위 · 20자', '매우 강함', 1],
    ['Brave-Lemon-Cabin-Pixel-92', '패스프레이즈 · 4단어', '강함', 0.8],
    ['Kp2$wQ8^zL5mR!t9e3Yb#hN6', '무작위 · 24자', '매우 강함', 1],
    ['Quiet-Harbor-Maple-Orbit-Tide', '패스프레이즈 · 5단어', '매우 강함', 1],
  ], gi = 0;
  whileVisible($('[data-gen]'), 2400, function (first) {
    if (!first) gi = (gi + 1) % gens.length;
    var g = gens[gi];
    $('[data-genpw]').textContent = g[0];
    $('[data-genmode]').textContent = g[1];
    $('[data-genlabel]').textContent = g[2];
    $('[data-genbar]').style.setProperty('--g', g[3]);
  });

  if (!motion) return;

  // ── 들어올 때 한 번
  var io = new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
  }, { threshold: 0.2 });
  $$('.bp-rise, .bp-hh').forEach(function (e) { io.observe(e); });

  // ── 히어로 화면이 포인터를 따라 ±5° 기운다(정밀 포인터만)
  var panel = $('[data-panel]'), scr = $('[data-scr]');
  if (panel && scr && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    panel.addEventListener('pointermove', function (e) {
      var b = panel.getBoundingClientRect();
      var x = (e.clientX - b.left) / b.width - 0.5, y = (e.clientY - b.top) / b.height - 0.5;
      scr.style.setProperty('--ry', (x * 10).toFixed(2) + 'deg');
      scr.style.setProperty('--rx', (-y * 8).toFixed(2) + 'deg');
    });
    panel.addEventListener('pointerleave', function () { scr.style.setProperty('--ry', '0deg'); scr.style.setProperty('--rx', '0deg'); });
  }

  // ── 고정 구간 걸음
  var pin = $('[data-pin]');
  var stps = $$('.bp-stp'), pvs = $$('[data-pv]');
  var step = -1;
  var typed = $('[data-typed]'), rows = { github: $('[data-row="github"]'), gitlab: $('[data-row="gitlab"]') };
  var typeT = 0, ringT = 0, ringLeft = 30;
  function setStep(n) {
    if (n === step) return;
    step = n;
    stps.forEach(function (s, j) { s.classList.toggle('on', j === n); if (j === n) s.setAttribute('aria-current', 'step'); else s.removeAttribute('aria-current'); });
    pvs.forEach(function (p, j) { p.classList.toggle('on', j === n); });
    clearInterval(typeT); clearInterval(ringT);
    if (n === 1 && typed) {           // 「git」을 한 글자씩 — 결과가 걸러진다
      var word = 'git', i = 0;
      typed.textContent = '';
      $$('.bp-cmdk .r').forEach(function (r) { r.style.opacity = ''; });
      typeT = setInterval(function () {
        i += 1;
        typed.textContent = word.slice(0, i);
        $$('.bp-cmdk .r.dim').forEach(function (r) { r.style.opacity = i >= 2 ? '0.18' : ''; });
        if (i >= word.length) clearInterval(typeT);
      }, 260);
    }
    if (n === 2) {                     // 30초 링이 줄어든다
      ringLeft = 30;
      var sec = $('[data-ringsec]'), ring = $('.bp-copied');
      var paint = function () { sec.textContent = ringLeft; ring.style.setProperty('--left', (ringLeft / 30).toFixed(3)); };
      paint();
      ringT = setInterval(function () { ringLeft = ringLeft <= 1 ? 30 : ringLeft - 1; paint(); }, 1000);
    }
  }
  stps.forEach(function (s, j) {
    s.addEventListener('click', function () {
      if (!pin || innerWidth <= 760) return;
      var span = pin.offsetHeight - innerHeight;
      var top = pin.getBoundingClientRect().top + scrollY;
      scrollTo({ top: top + span * (j + 0.5) / stps.length, behavior: 'smooth' });
    });
  });

  // ── 스크롤에 묶인 값: rAF 루프 하나
  var els = {
    rule: $$('[data-rule]'), mk: $$('[data-mk]'), sc: $$('[data-sc]'), bars: $$('[data-bars]'),
    chain: $('[data-chain]'), hist: $('[data-hist]'),
  };
  var edges = els.chain ? $$('.ed', els.chain) : [];
  var bytes = els.chain ? $$('.bytes span', els.chain) : [];
  var histRows = els.hist ? $$('tbody tr, .due', els.hist) : [];
  var histN = $('[data-histn]');
  var prog = function (el, vh, a, b) { a = a == null ? 1 : a; b = b == null ? 0.3 : b; return clamp((vh * a - el.getBoundingClientRect().top) / (vh * (a - b))); };
  var lastY = -1, lastVh = -1;
  edges.forEach(function (e) { e.style.setProperty('--k', 0); });
  bytes.forEach(function (e) { e.style.setProperty('--b', 0); });
  setStep(0);
  stps.forEach(function (s) { s.style.setProperty('--f', 0); });

  (function tick() {
    requestAnimationFrame(tick);
    var y = scrollY, vh = innerHeight;
    if (y === lastY && vh === lastVh) return;
    lastY = y; lastVh = vh;
    if (nav) nav.classList.toggle('is-scrolled', y > 8);
    if (panel) panel.style.setProperty('--sp', clamp(y / vh).toFixed(3));
    els.rule.forEach(function (el) { el.style.setProperty('--rx', ease(prog(el, vh, 0.95, 0.55)).toFixed(3)); });
    els.mk.forEach(function (el, j) { el.style.setProperty('--m', ease(clamp(prog(el, vh, 0.85, 0.5) * 1.4 - j * 0.25)).toFixed(3)); });
    els.sc.forEach(function (el) { el.style.setProperty('--s', ease(prog(el, vh, 1, 0.55)).toFixed(3)); });
    els.bars.forEach(function (el) { el.style.setProperty('--c', ease(prog(el, vh, 1, 0.5)).toFixed(3)); });
    if (els.chain) {                   // 사슬의 선이 위에서부터 차례로 이어지고, 바이트 조각이 뒤따른다
      var p = prog(els.chain, vh, 0.9, 0.25);
      edges.forEach(function (e, j) { e.style.setProperty('--k', ease(clamp(p * 4 - j)).toFixed(3)); });
      bytes.forEach(function (e, j) { e.style.setProperty('--b', ease(clamp(p * 6 - 3 - j * 0.5)).toFixed(3)); });
    }
    if (els.hist) {
      var n = Math.round(prog(els.hist, vh, 0.95, 0.45) * histRows.length);
      histRows.forEach(function (r, j) { r.classList.toggle('on', j < n); });
      if (histN) histN.textContent = Math.min(4, n) + '개 버전';
    }
    if (pin && innerWidth > 760) {
      var r = pin.getBoundingClientRect();
      var q = clamp(-r.top / Math.max(1, r.height - vh));
      var k = stps.length;
      setStep(Math.min(k - 1, Math.floor(q * k)));
      stps.forEach(function (s, j) { s.style.setProperty('--f', clamp(q * k - j).toFixed(3)); });
    }
  })();
})();
