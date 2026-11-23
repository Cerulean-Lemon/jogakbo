// 조각보 사진 시퀀스
//
// 스크롤 위치를 0~1 사이의 진행도(progress)로 바꾸고,
// 그 값에 따라 각 사진 조각의 transform / opacity를 매 프레임 계산한다.
//
// 진행도 구간
//   처음 INTRO 만큼   첫 사진(photo-04) 위에 제목 → 스크롤하면 첫 문장으로 바뀜
//                     카메라가 사진 속 인물 쪽으로 입체적으로 다가감
//   나머지            사진이 한 장씩 조각보처럼 모이며 넘어감 (사진 수만큼 똑같이 나눔)
//                     각 구간: 0~70% 조각이 모임 → 나머지는 그 사진에 머물며 천천히 다가감
//                     사진마다 붙은 문장(.caption)이 한 단어씩 밝아짐
//
// 다 맞춰진 사진은 '입체 사진'(아래 WebGL 부분)으로 바뀌어,
// 휴대폰을 기울이거나 마우스를 움직이면 가까운 곳과 먼 곳이 따로 움직인다

const INTRO = { desktop: 0.14, mobile: 0.2 };

const desktopQuery = window.matchMedia('(min-width: 900px)');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const story = document.querySelector('.story');
const stage = story.querySelector('.stage');
const title = story.querySelector('.title');
const hint = story.querySelector('.scroll-hint');
const firstImg = story.querySelector('.layer--first');
const pieceLayers = [...story.querySelectorAll('.layer--pieces')];
const captions = [...story.querySelectorAll('.caption')];
const indexList = story.querySelector('.cut-index');

// 사진 순서대로 (첫 사진 + 조각으로 모이는 사진들)
const photoLayers = [firstImg, ...pieceLayers];

// 사진마다 잘리는 기준점 (휴대폰처럼 세로로 긴 화면용)
photoLayers.forEach((el) => el.style.setProperty('--focus', el.dataset.focus || '50% 50%'));

// 문장을 단어로 나눠 둠
const captionWords = new Map(captions.map((c) => [c, splitWords(c)]));

// 진행 표시를 사진 수만큼 만듦
indexList.innerHTML = '<li></li>'.repeat(photoLayers.length);
const dots = [...indexList.children];


// ---------- 계산 도우미 ----------

const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));

// v가 a~b 구간을 지나는 동안 0 → 1
const range = (v, a, b) => clamp((v - a) / (b - a));

const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// 문장을 단어마다 <span class="word">로 감쌈 (<br>, <em> 같은 태그는 그대로 둠)
function splitWords(el) {
  const words = [];
  const walk = (node) => {
    [...node.childNodes].forEach((child) => {
      if (child.nodeType === Node.ELEMENT_NODE) {
        walk(child);
        return;
      }
      if (child.nodeType !== Node.TEXT_NODE) return;
      const frag = document.createDocumentFragment();
      child.textContent.split(/(\s+)/).forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          frag.append(part);
          return;
        }
        const span = document.createElement('span');
        span.className = 'word';
        span.textContent = part;
        frag.append(span);
        words.push(span);
      });
      child.replaceWith(frag);
    });
  };
  walk(el);
  return words;
}

// r(0~1)만큼 앞에서부터 단어를 밝힘
function lightWords(words, r) {
  const n = words.length;
  words.forEach((word, k) => {
    const a = reduceMotion ? 1 : Math.round((0.16 + 0.84 * clamp(r * (n + 1.5) - k)) * 50) / 50;
    if (word.lit !== a) {
      word.lit = a;
      word.style.opacity = a;
    }
  });
}

// "50% 40%" → [0.5, 0.4]
function parsePair(text, fallback = [0.5, 0.5]) {
  if (!text) return fallback;
  const [x, y] = text.split(/\s+/).map((v) => parseFloat(v) / 100);
  return [isNaN(x) ? fallback[0] : x, isNaN(y) ? fallback[1] : y];
}

// 시드가 같으면 항상 같은 값을 내는 난수 (새로고침해도 조각 모양이 같게)
function seededRandom(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


// ---------- 조각 만들기 ----------

// 사진(0~1 크기의 사각형)을 조각보처럼 크고 작은 사각형으로 나눈다
function makePatches(rnd) {
  const out = [];

  function split(x, y, w, h, depth) {
    const tooSmall = w < 0.2 && h < 0.2;
    if (depth >= 4 || tooSmall || (depth >= 2 && rnd() < 0.3)) {
      out.push({ x, y, w, h });
      return;
    }
    const k = 0.3 + rnd() * 0.4;
    if (w > h * 0.8) {
      split(x, y, w * k, h, depth + 1);
      split(x + w * k, y, w * (1 - k), h, depth + 1);
    } else {
      split(x, y, w, h * k, depth + 1);
      split(x, y + h * k, w, h * (1 - k), depth + 1);
    }
  }

  split(0, 0, 1, 1, 0);
  return out;
}

const pct = (v) => `${(v * 100).toFixed(3)}%`;

function buildPieces(layer) {
  const rnd = seededRandom(Number(layer.dataset.seed) || 1);
  const rects = makePatches(rnd);
  // 조각과 '다 맞춰진 사진'이 같은 이미지를 씀 (CSS의 var(--photo))
  layer.style.setProperty('--photo', `url("${layer.dataset.src}")`);

  const pieces = rects.map((r) => {
    const el = document.createElement('div');
    el.className = 'piece';
    // 같은 사진을 통째로 깔고, 이 조각 부분만 남기고 잘라냄
    el.style.clipPath = `inset(${pct(r.y)} ${pct(1 - r.x - r.w)} ${pct(1 - r.y - r.h)} ${pct(r.x)})`;
    el.style.transformOrigin = `${pct(r.x + r.w / 2)} ${pct(r.y + r.h / 2)}`;
    layer.appendChild(el);

    // fly: 사진 바깥쪽 방향에서 날아와 제자리에 붙음 / soft: 제자리에서 스며들듯 나타남
    const cx = r.x + r.w / 2 - 0.5;
    const cy = r.y + r.h / 2 - 0.5;
    const len = Math.hypot(cx, cy) || 1;
    const dist = 60 + rnd() * 60; // 사진 크기 대비 %

    return {
      el,
      dx: (cx / len) * dist,
      dy: (cy / len) * dist,
      rot: (rnd() - 0.5) * 30,
      delay: rnd() * 0.4,
    };
  });

  return { layer, pieces, fly: layer.dataset.transition === 'fly', state: '' };
}

const assembled = pieceLayers.map(buildPieces);

// t: 이 사진 구간의 진행도
function animatePieces({ pieces, fly }, t) {
  pieces.forEach((piece) => {
    if (fly) {
      const local = range(t, piece.delay, piece.delay + 0.25);
      const rest = 1 - easeOut(local);
      piece.el.style.opacity = range(local, 0, 0.4);
      piece.el.style.transform = reduceMotion
        ? 'none'
        : `translate(${piece.dx * rest}%, ${piece.dy * rest}%) rotate(${piece.rot * rest}deg) scale(${1 + 0.15 * rest})`;
    } else {
      const e = easeOut(range(t, piece.delay, piece.delay + 0.3));
      piece.el.style.opacity = e;
      // 아주 살짝 커졌다가 제자리로 (천이 내려앉는 느낌)
      piece.el.style.transform = reduceMotion ? 'none' : `scale(${1 + 0.03 * (1 - e)})`;
    }
  });
}

// 문장 하나 보여주기. appear: 나타남, read: 단어가 밝아진 정도, leave: 사라짐 (모두 0~1)
function showCaption(cap, appear, read, leave) {
  cap.style.opacity = appear * (1 - leave);
  cap.style.transform = `translateY(${((1 - appear) - leave) * 12}px)`;
  lightWords(captionWords.get(cap), read);
}

// 조각 사진의 상태: off(아직 안 보임·완전히 덮임) / moving(조각이 움직이는 중) / settled(사진 한 장으로)
function setState(item, state) {
  if (item.state === state) return;
  item.state = state;
  item.layer.classList.toggle('is-off', state === 'off');
  item.layer.classList.toggle('is-moving', state === 'moving');
  item.layer.classList.toggle('is-settled', state === 'settled');
}


// ---------- 입체 사진 (깊이 지도 + WebGL) ----------
//
// 지금 맨 아래에 깔린 사진 한 장을 WebGL 캔버스에 다시 그리면서,
// 깊이 지도(흰색 = 가까움, 검은색 = 멂)에 따라 가까운 곳은 많이, 먼 곳은 적게 움직인다.
//   기울이기  휴대폰 기울기 센서 / 컴퓨터 마우스 위치 → 시점이 살짝 옆으로 움직임
//             아무 입력이 없으면 숨 쉬듯 아주 천천히 저절로 흔들림
//   다가가기  스크롤하는 동안 카메라가 사진 속으로 다가감 (가까운 곳이 더 빨리 커져서 입체로 보임)
// WebGL을 못 쓰거나, 움직임 줄이기·데이터 절약 모드면 만들지 않고 일반 사진을 그대로 보여줌

const TILT_AMOUNT = 0.032; // 끝까지 기울였을 때 움직이는 정도 (사진 크기 대비)

const depth = createDepth();

function createDepth() {
  const saveData = navigator.connection && navigator.connection.saveData;
  if (reduceMotion || saveData) return null;

  const canvas = document.createElement('canvas');
  canvas.className = 'layer layer--depth';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
  if (!gl) return null;

  // 화면 점마다: 깊이를 보고 사진의 어느 곳을 보여줄지 정함
  const vertexSource = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
      gl_Position = vec4(aPos, 0.0, 1.0);
    }`;
  const fragmentSource = `
    precision mediump float;
    uniform sampler2D uImage;
    uniform sampler2D uDepth;
    uniform vec2 uScale;   // 화면 → 사진 좌표 (object-fit: cover 처럼 자름)
    uniform vec2 uOffset;
    uniform vec2 uCenter;  // 카메라가 다가가는 지점
    uniform float uZoom;   // 다가간 정도
    uniform vec2 uShift;   // 기울인 정도
    varying vec2 vUv;

    vec2 warp(vec2 uv, float d) {
      float z = 1.0 + uZoom * (0.35 + 0.65 * d); // 가까운 곳(d = 1)일수록 더 커짐
      return uCenter + (uv - uCenter) / z - uShift * (d - 0.45);
    }

    void main() {
      vec2 uv = uOffset + vUv * uScale;
      vec2 s = uv;
      // 움직인 자리의 깊이로 다시 계산하기를 몇 번 반복해 경계를 깔끔하게
      for (int i = 0; i < 4; i++) s = warp(uv, texture2D(uDepth, s).r);
      gl_FragColor = texture2D(uImage, clamp(s, 0.001, 0.999));
    }`;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  }
  const vs = compile(gl.VERTEX_SHADER, vertexSource);
  const fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  // 화면 전체를 덮는 사각형 하나
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const loc = {};
  ['uImage', 'uDepth', 'uScale', 'uOffset', 'uCenter', 'uZoom', 'uShift'].forEach((name) => {
    loc[name] = gl.getUniformLocation(program, name);
  });
  gl.uniform1i(loc.uImage, 0);
  gl.uniform1i(loc.uDepth, 1);

  firstImg.after(canvas);

  // ----- 사진 불러오기: 지금 사진과 다음 사진만 그래픽 메모리에 올려 둠 -----

  const entries = new Map(); // 사진 번호 → { image, depth, aspect, ready }
  let failed = false;

  function fail() {
    if (failed) return;
    failed = true;
    canvas.remove();
    tiltButton.hidden = true;
    requestRender(); // 일반 사진으로 되돌림
  }
  canvas.addEventListener('webglcontextlost', fail);

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function makeTexture(img) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    return texture;
  }

  function ensure(i) {
    const el = photoLayers[i];
    if (!el || !el.dataset.depth || entries.has(i)) return;
    const entry = { ready: false };
    entries.set(i, entry);
    Promise.all([loadImage(el.dataset.src || el.getAttribute('src')), loadImage(el.dataset.depth)])
      .then(([img, depthImg]) => {
        if (failed || entries.get(i) !== entry) return; // 그새 필요 없어짐
        entry.image = makeTexture(img);
        entry.depth = makeTexture(depthImg);
        entry.aspect = img.naturalWidth / img.naturalHeight;
        entry.ready = true;
        requestRender();
      })
      .catch(fail); // 사진을 못 불러오거나 WebGL에 못 올리면 일반 사진으로
  }

  function release(i) {
    const entry = entries.get(i);
    if (entry && entry.ready) {
      gl.deleteTexture(entry.image);
      gl.deleteTexture(entry.depth);
    }
    entries.delete(i);
  }

  // ----- 기울이기 입력 -----

  let target = { x: 0, y: 0 }; // 입력이 가리키는 기울기 (-1 ~ 1)
  const tilt = { x: 0, y: 0 }; // 실제로 그리는 기울기 (부드럽게 따라감)
  let lastInput = -Infinity;

  // 컴퓨터: 마우스 위치
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    target = { x: (e.clientX / innerWidth) * 2 - 1, y: (e.clientY / innerHeight) * 2 - 1 };
    lastInput = performance.now();
  }, { passive: true });

  // 휴대폰: 기울기 센서. 처음 들고 있던 각도를 기준으로 삼고, 기준은 천천히 따라옴
  let rest = null;
  function onOrientation(e) {
    if (e.beta == null || e.gamma == null) return;
    if (!rest) rest = { beta: e.beta, gamma: e.gamma };
    rest.beta += (e.beta - rest.beta) * 0.003;
    rest.gamma += (e.gamma - rest.gamma) * 0.003;
    target = {
      x: clamp((e.gamma - rest.gamma) / 15, -1, 1),
      y: clamp((e.beta - rest.beta) / 15, -1, 1),
    };
    lastInput = performance.now();
  }

  // 아이폰은 버튼을 한 번 눌러 허락받아야 기울기 센서를 쓸 수 있음
  const tiltButton = stage.querySelector('.tilt-toggle');
  const needsPermission = typeof DeviceOrientationEvent !== 'undefined'
    && typeof DeviceOrientationEvent.requestPermission === 'function';
  if (needsPermission) {
    tiltButton.hidden = !window.matchMedia('(pointer: coarse)').matches;
    tiltButton.addEventListener('click', () => {
      DeviceOrientationEvent.requestPermission()
        .then((state) => {
          if (state === 'granted') window.addEventListener('deviceorientation', onOrientation);
        })
        .catch(() => {})
        .finally(() => { tiltButton.hidden = true; });
    });
  } else {
    window.addEventListener('deviceorientation', onOrientation);
  }

  // ----- 그리기 -----

  let base = 0; // 그릴 사진 번호
  let strength = 1; // 입체 효과의 세기 (0 = 일반 사진과 똑같음)
  let zoom = 0;
  let shownAt = null; // 캔버스가 처음 나타난 시각
  let faded = false; // 캔버스가 다 나타나서 아래 사진을 가려도 되는지
  let introDone = false; // 첫 사진의 떠오르는 애니메이션이 끝났는지

  // 첫 사진이 어둠 속에서 떠오르는 동안은 일반 사진을 보여주고, 끝나면 입체 사진으로 바꿈
  const endIntro = () => { introDone = true; };
  firstImg.addEventListener('animationend', endIntro, { once: true });
  setTimeout(endIntro, 2600);
  function markFaded() {
    if (faded) return;
    faded = true;
    requestRender();
  }
  canvas.addEventListener('transitionend', markFaded);

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (w && h && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  let lastTime = 0;
  function draw(time) {
    const dt = lastTime ? Math.min((time - lastTime) / 1000, 0.1) : 0;
    lastTime = time;

    // 입력이 2.5초 넘게 없으면 숨 쉬듯 저절로 흔들림. 입력이 있어도 아주 조금은 섞음
    const sec = time / 1000;
    const drift = { x: Math.sin(sec * 0.45) * 0.6, y: Math.sin(sec * 0.31 + 1) * 0.35 };
    const idle = time - lastInput > 2500;
    const goal = idle ? drift : { x: target.x + drift.x * 0.3, y: target.y + drift.y * 0.3 };
    const follow = 1 - Math.exp(-dt / 0.25);
    tilt.x += (goal.x - tilt.x) * follow;
    tilt.y += (goal.y - tilt.y) * follow;

    const entry = entries.get(base);
    if (!entry || !entry.ready) return;
    if (!shownAt) {
      if (!introDone) return;
      shownAt = time;
      canvas.classList.add('is-ready');
      setTimeout(markFaded, 900); // transitionend가 오지 않는 경우 대비
    }
    resize();

    // 캔버스가 나타나는 1.5초 동안은 일반 사진과 똑같이 그리다가 서서히 입체로
    const appear = easeInOut(clamp((time - shownAt) / 1500));
    const power = strength * appear;

    const el = photoLayers[base];
    const [fx, fy] = parsePair(el.dataset.focus);
    const [cx, cy] = parsePair(el.dataset.dolly || el.dataset.focus);
    const canvasAspect = canvas.width / canvas.height;
    const sx = canvasAspect < entry.aspect ? canvasAspect / entry.aspect : 1;
    const sy = canvasAspect < entry.aspect ? 1 : entry.aspect / canvasAspect;

    gl.uniform2f(loc.uScale, sx, sy);
    gl.uniform2f(loc.uOffset, (1 - sx) * fx, (1 - sy) * fy);
    gl.uniform2f(loc.uCenter, cx, cy);
    // 기울였을 때 사진 가장자리 밖이 보이지 않도록 조금 더 다가가 둠
    gl.uniform1f(loc.uZoom, zoom * appear + 0.05 * power);
    gl.uniform2f(loc.uShift, -tilt.x * TILT_AMOUNT * power, -tilt.y * TILT_AMOUNT * power);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, entry.image);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, entry.depth);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // 사진 시퀀스가 화면에 보이고, 창이 앞에 떠 있을 때만 그림 (배터리 절약)
  let running = false;
  let visible = true;
  function loop(time) {
    if (!running) return;
    draw(time);
    requestAnimationFrame(loop);
  }
  function updateRunning() {
    const on = visible && !document.hidden && !failed;
    if (on === running) return;
    running = on;
    lastTime = 0;
    if (on) requestAnimationFrame(loop);
  }
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updateRunning();
  }).observe(story);
  document.addEventListener('visibilitychange', updateRunning);
  updateRunning();

  return {
    // render()가 매번 알려 줌: 어떤 사진을, 얼마나 입체로, 얼마나 다가가서 그릴지
    update(index, nextStrength, nextZoom) {
      base = index;
      strength = nextStrength;
      zoom = nextZoom;
      ensure(index);
      ensure(index + 1); // 다음 사진은 미리 받아 둠
      [...entries.keys()].forEach((i) => {
        if (i < index - 1 || i > index + 1) release(i);
      });
    },
    // 이 사진을 입체로 보여주고 있어서, 아래의 일반 사진을 숨겨도 되는지
    covers(index) {
      const entry = entries.get(index);
      return !failed && shownAt !== null && faded && !!entry && entry.ready;
    },
  };
}


// ---------- 장면 그리기 ----------

function getProgress() {
  const rect = story.getBoundingClientRect();
  const total = story.offsetHeight - stage.offsetHeight;
  return clamp(-rect.top / total);
}

// p: 그릴 진행도 (기본값은 지금 스크롤 위치)
function render(p = getProgress()) {
  const intro = desktopQuery.matches ? INTRO.desktop : INTRO.mobile;
  const steps = assembled.length; // 사진이 넘어가는 횟수
  const span = (1 - intro) / steps;

  // u[0]: 첫 화면 진행도, u[k]: k번째 사진이 모이는 구간의 진행도
  const u = [range(p, 0, intro)];
  for (let k = 1; k <= steps; k++) u.push(range(p, intro + (k - 1) * span, intro + k * span));

  // 첫 화면: 스크롤을 시작하면 제목이 사라지고 첫 문장으로 바뀜
  const titleOut = range(u[0], 0.1, 0.45);
  title.style.opacity = 1 - titleOut;
  title.style.transform = `translateY(${-titleOut * 24}px)`;
  hint.style.opacity = 1 - range(p, 0, 0.02);

  // 조각 모으기. 다 맞춰진 사진(70% 이상) 중 가장 위의 것보다 아래는 숨김
  const done = assembled.map((_, i) => u[i + 1] >= 0.7);
  const topDone = done.lastIndexOf(true); // -1이면 첫 사진이 맨 위

  // 입체 사진: 다 맞춰져 맨 아래에 깔린 사진(base)을 WebGL로 그림
  const base = topDone + 1; // 0 = 첫 사진
  if (depth) {
    let strength;
    let dolly;
    if (base === 0) {
      strength = 1;
      dolly = range(p, 0, intro + 0.7 * span); // 첫 화면부터 다음 사진에 덮일 때까지 다가감
    } else {
      const settle = intro + (base - 1 + 0.75) * span; // 조각이 다 맞춰진 순간
      const end = base < steps ? intro + (base + 0.7) * span : 1; // 다음 사진에 덮이는 순간
      strength = range(p, settle, settle + 0.15 * span); // 조각 사진과 똑같은 상태에서 서서히 입체로
      dolly = range(p, settle, end);
    }
    const zoomMax = Number(photoLayers[base].dataset.zoom) || 0;
    depth.update(base, strength, zoomMax * easeInOut(dolly));
  }
  const depthCovers = !!depth && depth.covers(base);

  firstImg.style.visibility = topDone === -1 && !depthCovers ? 'visible' : 'hidden';

  assembled.forEach((item, i) => {
    const t = u[i + 1];
    if (t <= 0 || i < topDone) {
      setState(item, 'off');
    } else if (t >= 0.75) {
      setState(item, 'settled');
    } else {
      setState(item, 'moving');
      animatePieces(item, t);
    }
    // 다 맞춰진 사진은 입체 사진이 대신 보여주면 숨김
    item.layer.style.visibility = item.state === 'settled' && depthCovers ? 'hidden' : '';
  });

  // 사진마다 붙는 문장: 그 사진이 다 맞춰지면 나타나 한 단어씩 밝아지고, 다음 사진이 오기 시작하면 사라짐
  const lastPhoto = photoLayers.length - 1;
  captions.forEach((cap, i) => {
    if (i > lastPhoto) return;
    const appear = i === 0 ? range(u[0], 0.45, 0.7) : range(u[i], 0.72, 0.84);
    // 다음 사진이 오기 전에 문장이 다 밝아져 잠시 머물도록
    const read = i === 0 ? range(u[0], 0.45, 0.88) : range(u[i], 0.72, 0.92);
    const leave = i < lastPhoto ? range(u[i + 1], 0, 0.1) : 0;
    showCaption(cap, appear, read, leave);
  });

  // 진행 표시: 지나온 사진까지 채움
  const current = u.slice(1).filter((t) => t >= 0.5).length;
  dots.forEach((dot, i) => dot.classList.toggle('is-active', i <= current));
}


// ---------- 이야기 (Story) ----------

// 큰 글씨 문장: 화면 아래에서 올라와 가운데쯤 오는 동안 한 단어씩 밝아짐
const wordBlocks = new Map(
  [...document.querySelectorAll('[data-words]')].map((el) => [el, splitWords(el)]),
);
const activeBlocks = new Set(); // 지금 화면에 보이는 문장만 계산
const wordObserver = new IntersectionObserver((entries) => {
  entries.forEach((e) => (e.isIntersecting ? activeBlocks.add(e.target) : activeBlocks.delete(e.target)));
  requestRender();
});
wordBlocks.forEach((_, el) => wordObserver.observe(el));

function updateWords() {
  const vh = window.innerHeight;
  activeBlocks.forEach((el) => {
    const rect = el.getBoundingClientRect();
    const center = rect.top + rect.height / 2;
    // 문장 가운데가 화면 아래 95% → 45% 지점을 지나는 동안 0 → 1
    lightWords(wordBlocks.get(el), clamp((vh * 0.95 - center) / (vh * 0.5)));
  });
}

// QR이 조각조각 모이는 장면 (화면이 고정된 채 진행)
const qrScene = document.querySelector('.qr-scene');
const qrPieces = buildPieces(qrScene.querySelector('.layer--pieces'));
const qrText = qrScene.querySelector('.qr-scene__text');
const qrWords = splitWords(qrText);

function updateQrScene() {
  const rect = qrScene.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight) return;
  const t = clamp(-rect.top / (rect.height - window.innerHeight));
  const build = range(t, 0.05, 0.75); // 이 구간 동안 조각이 사방에서 날아와 QR이 됨
  if (build <= 0) {
    setState(qrPieces, 'off');
  } else if (build >= 1) {
    setState(qrPieces, 'settled');
  } else {
    setState(qrPieces, 'moving');
    animatePieces(qrPieces, build);
  }
  // 조각이 모이는 동안 제작 이야기가 한 단어씩 밝아짐
  qrText.style.opacity = range(t, 0.04, 0.12);
  lightWords(qrWords, range(t, 0.1, 0.8));
}

// 옆으로 넘기는 카드: 지금 보는 카드 점 표시, 점을 누르면 그 카드로
const track = document.querySelector('.cards__track');
const cardEls = [...track.children];
const cardHint = document.querySelector('.cards__hint');
const dotWrap = document.querySelector('.cards__dots');
dotWrap.innerHTML = cardEls.map((_, i) => `<button type="button" aria-label="${i + 1}번째 카드 보기"></button>`).join('');
const cardDots = [...dotWrap.children];
cardDots.forEach((dot, i) => dot.addEventListener('click', () => {
  cardEls[i].scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', inline: 'start', block: 'nearest' });
}));
function updateCards() {
  const step = cardEls.length > 1 ? cardEls[1].offsetLeft - cardEls[0].offsetLeft : 1;
  const current = Math.round(track.scrollLeft / step);
  cardDots.forEach((dot, i) => dot.classList.toggle('is-active', i === current));
  if (track.scrollLeft > 10) cardHint.style.opacity = 0; // 한 번 넘겨 보면 안내 문구는 숨김
}
track.addEventListener('scroll', updateCards, { passive: true });
updateCards();

// 이 조각보 건네기: 휴대폰은 공유 창, 아니면 링크 복사
const toast = document.querySelector('.toast');
let toastTimer;
function showToast(message) {
  toast.textContent = message;
  toast.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-on'), 2200);
}
document.querySelectorAll('[data-share]').forEach((button) => button.addEventListener('click', async () => {
  const url = location.href.split('#')[0];
  if (navigator.share) {
    try {
      await navigator.share({ title: document.title, text: '보자기가 감싸 온 가장 귀한 것은, 처음부터 사람이었다.', url });
    } catch (e) { /* 공유 창을 닫은 경우 */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast('링크를 복사했어요');
  } catch (e) {
    showToast(url);
  }
}));

// 페이지를 얼마나 읽었는지 (맨 위 가는 선)
const readBar = document.querySelector('.read-progress');
function updateReadBar() {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  readBar.style.setProperty('--read', max > 0 ? (window.scrollY / max).toFixed(4) : 0);
}

// 스크롤할 때마다 사진 시퀀스(render)와 함께 갱신
function updatePage() {
  updateWords();
  updateQrScene();
  updateReadBar();
}


// ---------- 실행 ----------

// 컴퓨터에서는 화면이 스크롤 위치를 한 박자 늦게, 미끄러지듯 따라감 (묵직한 관성)
// INERTIA: 따라잡는 데 걸리는 시간(초). 클수록 더 묵직함. 휴대폰은 바로 따라감
const INERTIA = 0.6;
let shown = getProgress(); // 지금 화면에 그려진 진행도
let lastTime = 0;
let ticking = false;

function tick(time) {
  const target = getProgress();
  const dt = lastTime ? Math.min((time - lastTime) / 1000, 0.1) : 0;
  lastTime = time;

  if (!desktopQuery.matches || reduceMotion) {
    shown = target;
  } else {
    shown += (target - shown) * (1 - Math.exp(-dt / INERTIA));
    if (Math.abs(target - shown) < 0.00005) shown = target;
  }
  render(shown);
  updatePage();

  if (shown !== target) {
    requestAnimationFrame(tick);
  } else {
    ticking = false;
    lastTime = 0;
  }
}

function requestRender() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(tick);
}

window.addEventListener('scroll', requestRender, { passive: true });
window.addEventListener('resize', requestRender);
desktopQuery.addEventListener('change', requestRender);

render(shown);
updatePage();


// ---------- 상단 바 ----------

const topbar = document.querySelector('.topbar');
const navLinks = [...document.querySelectorAll('.topbar__nav a')];

// 사진 시퀀스를 지나면 상단 바에 배경을 깖
function updateTopbar() {
  topbar.classList.toggle('is-solid', story.getBoundingClientRect().bottom <= topbar.offsetHeight);
}
window.addEventListener('scroll', updateTopbar, { passive: true });
updateTopbar();

// 지금 보고 있는 섹션의 메뉴를 밝게
const sectionObserver = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    navLinks.forEach((a) => a.classList.toggle('is-active', a.hash === `#${entry.target.id}`));
  });
}, { rootMargin: '-45% 0px -45% 0px' });
document.querySelectorAll('.section, .tale').forEach((section) => sectionObserver.observe(section));
sectionObserver.observe(story); // 첫 화면에서는 모든 메뉴를 흐리게


// ---------- 화면에 들어오면 조각이 차례로 나타남 ----------

const revealObserver = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add('is-in');
    revealObserver.unobserve(entry.target);
  });
}, { threshold: 0.15 });
document.querySelectorAll('[data-reveal]').forEach((el) => revealObserver.observe(el));


// ---------- 사진 크게 보기 ----------

const lightbox = document.querySelector('.lightbox');
const lbImg = lightbox.querySelector('.lightbox__img');
const lbTitle = lightbox.querySelector('.lightbox__title');
const lbCount = lightbox.querySelector('.lightbox__count');
const lbItems = [...document.querySelectorAll('[data-lightbox]')];
let lbIndex = 0;

function showPhoto(index) {
  lbIndex = (index + lbItems.length) % lbItems.length;
  const item = lbItems[lbIndex];
  const img = item.querySelector('img');
  lbImg.src = img.currentSrc || img.src;
  lbImg.alt = img.alt;
  lbTitle.textContent = item.dataset.caption;
  lbCount.textContent = `${lbIndex + 1} / ${lbItems.length}`;
  if (!lightbox.open) lightbox.showModal();
}

lbItems.forEach((item, i) => item.addEventListener('click', () => showPhoto(i)));
lightbox.querySelector('.lightbox__prev').addEventListener('click', () => showPhoto(lbIndex - 1));
lightbox.querySelector('.lightbox__next').addEventListener('click', () => showPhoto(lbIndex + 1));
lightbox.querySelector('.lightbox__close').addEventListener('click', () => lightbox.close());

// 사진 바깥 빈 곳을 누르면 닫힘
lightbox.addEventListener('click', (e) => {
  if (e.target === lightbox) lightbox.close();
});

// 키보드 ← →
lightbox.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') showPhoto(lbIndex - 1);
  if (e.key === 'ArrowRight') showPhoto(lbIndex + 1);
});

// 모바일: 옆으로 밀어서 넘기기
let touchX = null;
lightbox.addEventListener('touchstart', (e) => {
  touchX = e.touches[0].clientX;
}, { passive: true });
lightbox.addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 50) showPhoto(lbIndex + (dx < 0 ? 1 : -1));
  touchX = null;
});
