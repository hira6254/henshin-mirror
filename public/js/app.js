/**
 * Main application coordinator for Henshin Mirror.
 * Manages state, session generation IDs (preventing stale async results),
 * live throttled MediaPipe inference, photo mode, PNG export, and mobile-first UI.
 */
import {
  DEFAULT_EYE_STRENGTH,
  HAIR_COLORS,
  HAIR_CURVE_MAP,
  HAIRSTYLES,
  HAIRSTYLE_MAP,
  IRIS_COLORS,
  IRIS_PALETTE_MAP,
} from './config.js?v=2';
import { CameraController, isEmbeddedContext, isSecureCameraContext } from './camera.js?v=2';
import { HairEngine } from './hair-engine.js?v=2';
import { PhotoController } from './photo.js?v=2';
import { CompositeRenderer } from './renderer.js?v=2';
import { VisionEngine } from './vision.js?v=2';

const DOM = {
  video: document.getElementById('camera-video'),
  canvas: document.getElementById('mirror-canvas'),
  statusPill: document.getElementById('status-pill'),
  overlay: document.getElementById('mirror-overlay'),
  overlayIcon: document.getElementById('overlay-icon'),
  overlayTitle: document.getElementById('overlay-title'),
  overlayDesc: document.getElementById('overlay-desc'),
  overlayBtnCamera: document.getElementById('overlay-btn-camera'),
  overlayBtnPhoto: document.getElementById('overlay-btn-photo'),
  btnCameraToggle: document.getElementById('btn-camera-toggle'),
  btnPhotoPick: document.getElementById('btn-photo-pick'),
  photoInput: document.getElementById('photo-input'),
  btnReset: document.getElementById('btn-reset'),
  btnSave: document.getElementById('btn-save'),
  mirrorPhotoBar: document.getElementById('mirror-photo-bar'),
  chkMirrorPhoto: document.getElementById('chk-mirror-photo'),
  gridHairStyle: document.getElementById('grid-hair-style'),
  gridHairColor: document.getElementById('grid-hair-color'),
  gridEyeColor: document.getElementById('grid-eye-color'),
  eyeStrength: document.getElementById('eye-strength'),
  eyeStrengthVal: document.getElementById('eye-strength-val'),
  dotRightEye: document.getElementById('dot-right-eye'),
  dotLeftEye: document.getElementById('dot-left-eye'),
  badgeHairStyle: document.getElementById('badge-hair-style'),
  badgeHairColor: document.getElementById('badge-hair-color'),
  badgeEyeColor: document.getElementById('badge-eye-color'),
};

const state = {
  sourceMode: 'idle', // 'idle' | 'camera' | 'photo' | 'error'
  sessionId: 0,
  hairStyle: 'none',
  hairColor: 'original',
  eyeTarget: 'both', // 'both' | 'right' | 'left'
  eyeFinish: 'natural', // 'natural' | 'vivid'
  eyes: {
    right: { color: 'original', strength: DEFAULT_EYE_STRENGTH },
    left: { color: 'original', strength: DEFAULT_EYE_STRENGTH },
  },
  isMirroredPhoto: false,
  activeTab: 'hair-style',
  lastDetection: null,
  lastErrorCode: null,
  guideTarget: null,
  guideUntilMs: 0,
  isAnalyzingLive: false,
  liveLoopId: null,
  lastInferMs: 0,
  liveFrameCounter: 0,
  modelLoading: false,
};

const visionEngine = new VisionEngine();
const hairEngine = new HairEngine();
const renderer = new CompositeRenderer(hairEngine);
const camera = new CameraController(DOM.video);
const photo = new PhotoController();

function getHairLabel(id) {
  return HAIRSTYLES.find((h) => h.id === id)?.label || id;
}

function getHairColorLabel(id) {
  return HAIR_COLORS.find((c) => c.id === id)?.label || id;
}

function getIrisColorLabel(id) {
  return IRIS_COLORS.find((c) => c.id === id)?.label || id;
}

function getIrisSwatch(id) {
  return IRIS_COLORS.find((c) => c.id === id)?.swatch || '#4b382c';
}

function setStatusPill(text, tone = '') {
  if (!text) {
    DOM.statusPill.textContent = '';
    DOM.statusPill.className = 'status-pill hidden';
    return;
  }
  DOM.statusPill.textContent = text;
  DOM.statusPill.className = `status-pill ${tone}`.trim();
}

function showOverlay({ icon, title, desc, showCameraBtn = true, showPhotoBtn = true }) {
  DOM.overlayIcon.textContent = icon;
  DOM.overlayTitle.innerHTML = title;
  DOM.overlayDesc.textContent = desc;
  DOM.overlayBtnCamera.classList.toggle('hidden', !showCameraBtn);
  DOM.overlayBtnPhoto.classList.toggle('hidden', !showPhotoBtn);
  DOM.overlay.classList.remove('hidden');
}

function hideOverlay() {
  DOM.overlay.classList.add('hidden');
}

function showErrorOverlay(code, rawErr) {
  state.lastErrorCode = code;
  if (code === 'CAMERA_DENIED') {
    const embeddedOrInsecure = rawErr?.embedded || rawErr?.insecure || isEmbeddedContext() || !isSecureCameraContext();
    showOverlay({
      icon: '🔒',
      title: 'カメラが きょか されませんでした',
      desc: embeddedOrInsecure
        ? 'このがめん（プレビュー内やHTTPS以外）ではカメラが使えません。ChromeでトップページをHTTPSでひらくか、「しゃしんをえらぶ」であそんでね！'
        : 'カメラの きょかが オフになっています。Chromeのアドレスバーのカメラマークからきょかするか、「しゃしんをえらぶ」であそんでね！',
      showCameraBtn: true,
      showPhotoBtn: true,
    });
    return;
  }
  if (code === 'CAMERA_UNAVAILABLE') {
    showOverlay({
      icon: '📷',
      title: 'カメラが みつかりません',
      desc: 'カメラがつながっていないか、ほかのアプリがつかっています。「しゃしんをえらぶ」でしゃしんからあそべるよ！',
      showCameraBtn: true,
      showPhotoBtn: true,
    });
    return;
  }
  if (code === 'MODEL_INIT_FAILED') {
    showOverlay({
      icon: '⚠️',
      title: 'まほうの じゅんびに しっぱいしました',
      desc: 'へんしん用のAIデータをよみこめませんでした。ページをひらきなおしてためしてね。',
      showCameraBtn: true,
      showPhotoBtn: true,
    });
    return;
  }
  if (code === 'PHOTO_DECODE_FAILED') {
    showOverlay({
      icon: '🖼️',
      title: 'このしゃしんは ひらけませんでした',
      desc: 'JPEG・PNG・WebPのべつのしゃしんをえらんでみてね。',
      showCameraBtn: true,
      showPhotoBtn: true,
    });
  }
}

function buildOptionButtons() {
  // Hairstyles (8 styles: base + 4 men's + 3 long)
  const styleIcons = {
    none: '🙂',
    mash: '👦',
    center: '✨',
    spiky: '⚡',
    wolf: '🐺',
    ear: '👧',
    shoulder: '👱‍♀️',
    long: '👸',
  };
  DOM.gridHairStyle.innerHTML = '';
  for (const style of HAIRSTYLES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'choice-btn choice-btn-style';
    btn.dataset.hairStyle = style.id;
    btn.setAttribute('aria-label', style.label);
    btn.innerHTML = `
      <span aria-hidden="true">${styleIcons[style.id] || '✨'}</span>
      <span class="choice-label-row">${style.rubyHtml}<span class="choice-check" aria-hidden="true">✓</span></span>
    `;
    btn.addEventListener('click', () => {
      state.hairStyle = style.id;
      renderer.invalidateCache();
      syncUi();
      renderCurrentPhotoIfActive();
    });
    DOM.gridHairStyle.appendChild(btn);
  }

  // Hair colors (8 salon colors)
  DOM.gridHairColor.innerHTML = '';
  for (const color of HAIR_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'choice-btn';
    btn.dataset.hairColor = color.id;
    btn.setAttribute('aria-label', color.label);
    btn.innerHTML = `
      <span class="choice-swatch" aria-hidden="true"></span>
      <span class="choice-label-row">${color.rubyHtml}<span class="choice-check" aria-hidden="true">✓</span></span>
    `;
    btn.querySelector('.choice-swatch').style.background = color.swatch;
    btn.addEventListener('click', () => {
      state.hairColor = color.id;
      renderer.invalidateCache();
      syncUi();
      renderCurrentPhotoIfActive();
    });
    DOM.gridHairColor.appendChild(btn);
  }

  // Iris colors (12 contact lens colors)
  DOM.gridEyeColor.innerHTML = '';
  for (const color of IRIS_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'choice-btn';
    btn.dataset.eyeColor = color.id;
    btn.setAttribute('aria-label', color.label);
    btn.innerHTML = `
      <span class="choice-swatch choice-swatch-iris" aria-hidden="true"></span>
      <span class="choice-label-row">${color.rubyHtml}<span class="choice-check" aria-hidden="true">✓</span></span>
    `;
    btn.querySelector('.choice-swatch').style.background = color.swatch;
    btn.addEventListener('click', () => {
      if (state.eyeTarget === 'right') {
        state.eyes.right.color = color.id;
      } else if (state.eyeTarget === 'left') {
        state.eyes.left.color = color.id;
      } else {
        state.eyes.right.color = color.id;
        state.eyes.left.color = color.id;
      }
      syncUi();
      renderCurrentPhotoIfActive();
    });
    DOM.gridEyeColor.appendChild(btn);
  }
}

function syncUi() {
  const hasActiveMedia =
    (state.sourceMode === 'camera' && camera.isActive()) ||
    (state.sourceMode === 'photo' && photo.hasPhoto());

  const hasAnyTransform =
    state.hairStyle !== 'none' ||
    state.hairColor !== 'original' ||
    state.eyes.right.color !== 'original' ||
    state.eyes.left.color !== 'original';

  DOM.btnSave.disabled = !hasActiveMedia;
  DOM.btnReset.disabled = !hasActiveMedia || !hasAnyTransform;

  // Camera toggle button state
  if (state.sourceMode === 'camera' && camera.isActive()) {
    DOM.btnCameraToggle.textContent = '⏹️ カメラをとめる';
    DOM.btnCameraToggle.setAttribute('aria-label', 'カメラをとめる');
    DOM.btnCameraToggle.classList.add('is-stop');
  } else {
    DOM.btnCameraToggle.textContent = '🎥 カメラであそぶ';
    DOM.btnCameraToggle.setAttribute('aria-label', 'カメラであそぶ');
    DOM.btnCameraToggle.classList.remove('is-stop');
  }

  // Parent mirror-photo toggle only relevant in photo mode
  DOM.mirrorPhotoBar.classList.toggle('hidden', state.sourceMode !== 'photo' || !photo.hasPhoto());
  DOM.chkMirrorPhoto.checked = state.isMirroredPhoto;

  // Hairstyle choices
  DOM.gridHairStyle.querySelectorAll('.choice-btn').forEach((btn) => {
    const selected = btn.dataset.hairStyle === state.hairStyle;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-pressed', String(selected));
  });

  // Hair color choices
  DOM.gridHairColor.querySelectorAll('.choice-btn').forEach((btn) => {
    const selected = btn.dataset.hairColor === state.hairColor;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-pressed', String(selected));
  });

  // Eye target buttons
  document.querySelectorAll('.target-btn').forEach((btn) => {
    const active = btn.dataset.eyeTarget === state.eyeTarget;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  // Lens finish buttons (natural vs vivid)
  document.querySelectorAll('.finish-btn').forEach((btn) => {
    const active = btn.dataset.eyeFinish === state.eyeFinish;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  DOM.dotRightEye.style.background = getIrisSwatch(state.eyes.right.color);
  DOM.dotLeftEye.style.background = getIrisSwatch(state.eyes.left.color);

  // Eye color selection mark depends on active eyeTarget
  let activeEyeColorId = null;
  let activeStrength = DEFAULT_EYE_STRENGTH;
  if (state.eyeTarget === 'right') {
    activeEyeColorId = state.eyes.right.color;
    activeStrength = state.eyes.right.strength;
  } else if (state.eyeTarget === 'left') {
    activeEyeColorId = state.eyes.left.color;
    activeStrength = state.eyes.left.strength;
  } else {
    activeEyeColorId =
      state.eyes.right.color === state.eyes.left.color ? state.eyes.right.color : null;
    activeStrength = Math.round(((state.eyes.right.strength + state.eyes.left.strength) * 0.5) * 100) / 100;
  }

  DOM.gridEyeColor.querySelectorAll('.choice-btn').forEach((btn) => {
    const selected = btn.dataset.eyeColor === activeEyeColorId;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-pressed', String(selected));
  });

  const strengthPct = Math.round(activeStrength * 100);
  DOM.eyeStrength.value = String(strengthPct);
  DOM.eyeStrengthVal.textContent = `${strengthPct}%`;

  // Tab badges
  DOM.badgeHairStyle.textContent = getHairLabel(state.hairStyle);
  DOM.badgeHairColor.textContent = getHairColorLabel(state.hairColor);
  if (state.eyes.right.color === state.eyes.left.color) {
    DOM.badgeEyeColor.textContent = getIrisColorLabel(state.eyes.right.color);
  } else {
    DOM.badgeEyeColor.textContent = `右:${getIrisColorLabel(state.eyes.right.color)}/左:${getIrisColorLabel(state.eyes.left.color)}`;
  }

  // Preset highlights
  const isOddPreset = state.eyes.right.color === 'red' && state.eyes.left.color === 'green';
  const isLongBluePreset =
    state.hairStyle === 'long' &&
    state.eyes.right.color === 'blue' &&
    state.eyes.left.color === 'blue';
  document.querySelectorAll('.preset-chip').forEach((chip) => {
    const id = chip.dataset.preset;
    chip.classList.toggle('is-active', id === 'odd-red-green' ? isOddPreset : isLongBluePreset);
  });

  // Tabs & Panels
  document.querySelectorAll('.tab-btn').forEach((tab) => {
    const isActive = tab.dataset.tab === state.activeTab;
    tab.classList.toggle('is-active', isActive);
    tab.setAttribute('aria-selected', String(isActive));
  });
  document.getElementById('panel-hair-style').classList.toggle('hidden', state.activeTab !== 'hair-style');
  document.getElementById('panel-hair-color').classList.toggle('hidden', state.activeTab !== 'hair-color');
  document.getElementById('panel-eye-color').classList.toggle('hidden', state.activeTab !== 'eye-color');
}

function getGuideOptions(nowMs) {
  if (!state.guideTarget || nowMs >= state.guideUntilMs) {
    return { includeGuides: false, guideTarget: null, guideAlpha: 0 };
  }
  const remaining = state.guideUntilMs - nowMs;
  const alpha = remaining < 350 ? remaining / 350 : 1.0;
  return {
    includeGuides: true,
    guideTarget: state.guideTarget,
    guideAlpha: alpha,
  };
}

function renderCurrentPhotoIfActive() {
  if (state.sourceMode !== 'photo' || !photo.hasPhoto()) return;
  const now = performance.now();
  const guide = getGuideOptions(now);
  renderer.renderComposite(
    DOM.canvas,
    photo.currentCanvas,
    photo.width,
    photo.height,
    state.lastDetection,
    state,
    {
      mirrorHorizontal: false,
      isMirroredPhoto: state.isMirroredPhoto,
      includeGuides: guide.includeGuides,
      guideTarget: guide.guideTarget,
      guideAlpha: guide.guideAlpha,
      isLive: false,
    }
  );
  if (guide.includeGuides) {
    requestAnimationFrame(() => renderCurrentPhotoIfActive());
  }
}

async function ensureModelsReady() {
  if (visionEngine.isReady() && hairEngine.assets.size > 0) return;
  state.modelLoading = true;
  setStatusPill('まほうの じゅんびちゅう…', 'is-info');
  try {
    await Promise.all([visionEngine.init(), hairEngine.preload()]);
  } finally {
    state.modelLoading = false;
  }
}

function stopLiveLoop() {
  if (state.liveLoopId !== null) {
    cancelAnimationFrame(state.liveLoopId);
    state.liveLoopId = null;
  }
  state.isAnalyzingLive = false;
}

function stopCameraSession({ showStoppedOverlay = true } = {}) {
  state.sessionId += 1;
  stopLiveLoop();
  camera.stop();
  state.lastDetection = null;
  renderer.invalidateCache();

  if (showStoppedOverlay) {
    state.sourceMode = 'idle';
    setStatusPill('');
    showOverlay({
      icon: '🪞',
      title: 'カメラを とめました',
      desc: 'もういちど「カメラであそぶ」か、「しゃしんをえらぶ」であそべるよ！',
      showCameraBtn: true,
      showPhotoBtn: true,
    });
  }
  syncUi();
}

async function startCameraSession() {
  const mySession = ++state.sessionId;
  stopLiveLoop();
  state.lastDetection = null;
  state.lastErrorCode = null;
  renderer.invalidateCache();

  setStatusPill('カメラを じゅんびしています…', 'is-info');

  try {
    await camera.start();
  } catch (err) {
    if (mySession !== state.sessionId) return;
    state.sourceMode = 'error';
    setStatusPill('');
    showErrorOverlay(err.code || 'CAMERA_UNAVAILABLE', err);
    syncUi();
    return;
  }

  if (mySession !== state.sessionId) {
    camera.stop();
    return;
  }

  state.sourceMode = 'camera';
  hideOverlay();
  syncUi();

  try {
    await ensureModelsReady();
  } catch (err) {
    if (mySession !== state.sessionId) return;
    camera.stop();
    state.sourceMode = 'error';
    setStatusPill('');
    showErrorOverlay(err.code || 'MODEL_INIT_FAILED', err);
    syncUi();
    return;
  }

  if (mySession !== state.sessionId) return;
  setStatusPill('');
  startLiveLoop(mySession);
}

function startLiveLoop(sessionId) {
  stopLiveLoop();

  const tick = () => {
    if (sessionId !== state.sessionId || state.sourceMode !== 'camera' || !camera.isActive()) {
      return;
    }

    const vw = DOM.video.videoWidth;
    const vh = DOM.video.videoHeight;
    const now = performance.now();

    if (vw > 0 && vh > 0 && DOM.video.readyState >= 2) {
      // Trigger non-overlapping live inference (~15-20Hz face tracking, ~5-7Hz hair segmentation)
      if (!state.isAnalyzingLive && now - state.lastInferMs >= 50) {
        state.isAnalyzingLive = true;
        state.lastInferMs = now;
        const idx = state.liveFrameCounter++;
        const needsHairSeg = state.hairStyle !== 'none' || state.hairColor !== 'original';
        const hasMask = Boolean(state.lastDetection?.hairMask);
        const runSeg = idx === 0 || (needsHairSeg && (!hasMask || idx % 3 === 0));

        visionEngine
          .analyzeVideoFrame(DOM.video, vw, vh, { runSegmentation: runSeg })
          .then((res) => {
            if (sessionId !== state.sessionId || state.sourceMode !== 'camera') return;
            if (!res.face || res.face.faceOutOfFrame) {
              state.lastDetection = { face: res.face, hairMask: null };
              renderer.invalidateCache();
              setStatusPill('かおが みつからないよ（しょうめんを むいてね）', 'is-warn');
            } else {
              const prevMask = needsHairSeg ? (state.lastDetection?.hairMask || null) : null;
              state.lastDetection = {
                face: res.face,
                hairMask: res.hairMask || prevMask,
              };
              setStatusPill('');
            }
          })
          .catch((err) => {
            console.warn('Live inference warning:', err);
          })
          .finally(() => {
            state.isAnalyzingLive = false;
          });
      }

      const guide = getGuideOptions(now);
      renderer.renderComposite(DOM.canvas, DOM.video, vw, vh, state.lastDetection, state, {
        mirrorHorizontal: true,
        isMirroredPhoto: false,
        includeGuides: guide.includeGuides,
        guideTarget: guide.guideTarget,
        guideAlpha: guide.guideAlpha,
        isLive: true,
      });
    }

    state.liveLoopId = requestAnimationFrame(tick);
  };

  state.liveLoopId = requestAnimationFrame(tick);
}

async function handlePhotoSelected(file) {
  if (!file) return;
  const mySession = ++state.sessionId;
  stopLiveLoop();
  camera.stop();
  state.lastDetection = null;
  state.lastErrorCode = null;
  renderer.invalidateCache();

  setStatusPill('しゃしんを よみこんでいます…', 'is-info');

  let loaded;
  try {
    loaded = await photo.loadFile(file);
  } catch (err) {
    if (mySession !== state.sessionId) return;
    state.sourceMode = 'error';
    setStatusPill('');
    showErrorOverlay(err.code || 'PHOTO_DECODE_FAILED', err);
    syncUi();
    return;
  }

  if (mySession !== state.sessionId) return;
  state.sourceMode = 'photo';
  hideOverlay();
  // Show upright photo immediately while AI prepares
  renderer.renderComposite(DOM.canvas, loaded.canvas, loaded.width, loaded.height, null, state, {
    mirrorHorizontal: false,
    isMirroredPhoto: state.isMirroredPhoto,
    includeGuides: false,
  });
  syncUi();

  try {
    await ensureModelsReady();
    if (mySession !== state.sessionId) return;
    setStatusPill('かおと かみを さがしています…', 'is-info');
    const result = await visionEngine.analyzeImage(loaded.canvas, loaded.width, loaded.height);
    if (mySession !== state.sessionId) return;
    state.lastDetection = result;

    if (!result.face || result.face.faceOutOfFrame) {
      setStatusPill('かおが みつからないよ（かおが はっきりうつる しゃしんを えらんでね）', 'is-warn');
    } else {
      setStatusPill('');
    }
    renderCurrentPhotoIfActive();
    syncUi();
  } catch (err) {
    if (mySession !== state.sessionId) return;
    state.sourceMode = 'error';
    setStatusPill('');
    showErrorOverlay(err.code || 'MODEL_INIT_FAILED', err);
    syncUi();
  }
}

async function handleSavePng() {
  const isCam = state.sourceMode === 'camera' && camera.isActive();
  const isPhoto = state.sourceMode === 'photo' && photo.hasPhoto();
  if (!isCam && !isPhoto) return;

  const source = isCam ? DOM.video : photo.currentCanvas;
  const width = isCam ? DOM.video.videoWidth : photo.width;
  const height = isCam ? DOM.video.videoHeight : photo.height;
  if (!source || !width || !height) return;

  try {
    const blob = await renderer.exportPngBlob(source, width, height, state.lastDetection, state, {
      mirrorHorizontal: isCam,
      isMirroredPhoto: isPhoto && state.isMirroredPhoto,
    });
    const url = URL.createObjectURL(blob);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = `henshin-mirror-${stamp}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setStatusPill('ほぞんしたよ！', 'is-info');
    setTimeout(() => {
      if (DOM.statusPill.textContent === 'ほぞんしたよ！') {
        setStatusPill('');
      }
    }, 1800);
  } catch (err) {
    console.error('PNG save error:', err);
  }
}

function handleResetEffects() {
  state.hairStyle = 'none';
  state.hairColor = 'original';
  state.eyeFinish = 'natural';
  state.eyes = {
    right: { color: 'original', strength: DEFAULT_EYE_STRENGTH },
    left: { color: 'original', strength: DEFAULT_EYE_STRENGTH },
  };
  state.guideTarget = null;
  state.guideUntilMs = 0;
  renderer.invalidateCache();
  syncUi();
  renderCurrentPhotoIfActive();
}

function wireEvents() {
  DOM.btnCameraToggle.addEventListener('click', () => {
    if (state.sourceMode === 'camera' && camera.isActive()) {
      stopCameraSession({ showStoppedOverlay: true });
    } else {
      startCameraSession();
    }
  });

  DOM.overlayBtnCamera.addEventListener('click', () => startCameraSession());

  const openPhotoPicker = () => {
    DOM.photoInput.value = '';
    DOM.photoInput.click();
  };
  DOM.btnPhotoPick.addEventListener('click', openPhotoPicker);
  DOM.overlayBtnPhoto.addEventListener('click', openPhotoPicker);

  DOM.photoInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handlePhotoSelected(file);
  });

  DOM.chkMirrorPhoto.addEventListener('change', (e) => {
    state.isMirroredPhoto = Boolean(e.target.checked);
    syncUi();
    renderCurrentPhotoIfActive();
  });

  DOM.btnReset.addEventListener('click', handleResetEffects);
  DOM.btnSave.addEventListener('click', handleSavePng);

  // Category tabs
  document.querySelectorAll('.tab-btn').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.activeTab = tab.dataset.tab;
      syncUi();
    });
  });

  // Eye target selector (important: choosing 'both' MUST NOT alter existing eye colors/strengths!)
  document.querySelectorAll('.target-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.eyeTarget;
      state.eyeTarget = target;
      if (target === 'right' || target === 'left') {
        state.guideTarget = target;
        state.guideUntilMs = performance.now() + 1800;
      } else {
        state.guideTarget = null;
        state.guideUntilMs = 0;
      }
      syncUi();
      renderCurrentPhotoIfActive();
    });
  });

  // Lens finish selector ('natural' vs 'vivid')
  document.querySelectorAll('.finish-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.eyeFinish = btn.dataset.eyeFinish || 'natural';
      syncUi();
      renderCurrentPhotoIfActive();
    });
  });

  // Eye strength slider
  DOM.eyeStrength.addEventListener('input', (e) => {
    const val = Math.max(0.25, Math.min(1.0, Number(e.target.value) / 100));
    if (state.eyeTarget === 'right') {
      state.eyes.right.strength = val;
    } else if (state.eyeTarget === 'left') {
      state.eyes.left.strength = val;
    } else {
      state.eyes.right.strength = val;
      state.eyes.left.strength = val;
    }
    syncUi();
    renderCurrentPhotoIfActive();
  });

  // 2 Presets
  document.querySelectorAll('.preset-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const id = chip.dataset.preset;
      if (id === 'odd-red-green') {
        state.eyes.right.color = 'red';
        state.eyes.left.color = 'green';
        if (state.eyes.right.strength < 0.5) state.eyes.right.strength = DEFAULT_EYE_STRENGTH;
        if (state.eyes.left.strength < 0.5) state.eyes.left.strength = DEFAULT_EYE_STRENGTH;
        state.activeTab = 'eye-color';
      } else if (id === 'long-blue') {
        state.hairStyle = 'long';
        state.eyes.right.color = 'blue';
        state.eyes.left.color = 'blue';
        if (state.eyes.right.strength < 0.5) state.eyes.right.strength = DEFAULT_EYE_STRENGTH;
        if (state.eyes.left.strength < 0.5) state.eyes.left.strength = DEFAULT_EYE_STRENGTH;
      }
      renderer.invalidateCache();
      syncUi();
      renderCurrentPhotoIfActive();
    });
  });

  // Release camera tracks & object URLs when leaving page
  window.addEventListener('pagehide', () => {
    stopCameraSession({ showStoppedOverlay: false });
    photo.clear();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.sourceMode === 'camera' && camera.isActive()) {
      stopCameraSession({ showStoppedOverlay: true });
    }
  });
}

// Read-only state inspector for deterministic E2E testing
window.__HENSHIN_DEBUG__ = {
  getState: () => ({
    sourceMode: state.sourceMode,
    sessionId: state.sessionId,
    hairStyle: state.hairStyle,
    hairColor: state.hairColor,
    eyeTarget: state.eyeTarget,
    eyeFinish: state.eyeFinish,
    eyes: JSON.parse(JSON.stringify(state.eyes)),
    isMirroredPhoto: state.isMirroredPhoto,
    lastErrorCode: state.lastErrorCode,
    hasPhoto: photo.hasPhoto(),
    photoSize: { width: photo.width, height: photo.height },
    canvasSize: { width: DOM.canvas.width, height: DOM.canvas.height },
    cameraActive: camera.isActive(),
    cameraTracks: camera.getTrackStates(),
    modelsReady: visionEngine.isReady(),
    delegate: visionEngine.delegate,
    faceSummary: state.lastDetection?.face
      ? {
          faceOutOfFrame: state.lastDetection.face.faceOutOfFrame,
          strongProfile: state.lastDetection.face.strongProfile,
          yawRatio: Number(state.lastDetection.face.yawRatio.toFixed(3)),
          rightEye: {
            cx: Math.round(state.lastDetection.face.rawRightEye.cx),
            cy: Math.round(state.lastDetection.face.rawRightEye.cy),
            r: Number(state.lastDetection.face.rawRightEye.irisRadius.toFixed(1)),
            ear: Number(state.lastDetection.face.rawRightEye.ear.toFixed(3)),
            blink: Number(state.lastDetection.face.rawRightEye.blinkScore.toFixed(3)),
            visible: state.lastDetection.face.rawRightEye.visible,
          },
          leftEye: {
            cx: Math.round(state.lastDetection.face.rawLeftEye.cx),
            cy: Math.round(state.lastDetection.face.rawLeftEye.cy),
            r: Number(state.lastDetection.face.rawLeftEye.irisRadius.toFixed(1)),
            ear: Number(state.lastDetection.face.rawLeftEye.ear.toFixed(3)),
            blink: Number(state.lastDetection.face.rawLeftEye.blinkScore.toFixed(3)),
            visible: state.lastDetection.face.rawLeftEye.visible,
          },
        }
      : null,
  }),
};

buildOptionButtons();
wireEvents();
syncUi();

// Preload same-origin hair PNGs + MediaPipe models quietly (NEVER requesting camera on load)
ensureModelsReady()
  .then(() => {
    setStatusPill('');
  })
  .catch((err) => {
    console.warn('Initial model preload failed:', err);
    state.sourceMode = 'error';
    setStatusPill('');
    showErrorOverlay(err.code || 'MODEL_INIT_FAILED', err);
    syncUi();
  });
