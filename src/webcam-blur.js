import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import {
  isWebcamBackgroundPreset,
  normalizeWebcamBlurMode,
  WEBCAM_BLUR_INIT_TIMEOUT_MS,
} from '../shared/webcam.js';
import { prefetchWebcamBlurAssets } from './blur-prefetch.js';
import { getWebcamVideoProfile, stopWebcamStream } from './webcam.js';
import { renderWebcamBackgroundPreset } from './webcam-backgrounds.js';

export { prefetchWebcamBlurAssets };

const TASKS_VISION_ASSET_BASE =
  typeof __TASKS_VISION_ASSET_BASE__ === 'string' && __TASKS_VISION_ASSET_BASE__
    ? __TASKS_VISION_ASSET_BASE__
    : '/assets/tasks-vision/';
const SELFIE_SEGMENTER_MODEL_FILE = 'selfie_segmenter_landscape.tflite';
const INIT_TIMEOUT_MS = WEBCAM_BLUR_INIT_TIMEOUT_MS;
const BLUR_CANVAS_SCALE = 0.25;
const DUPLICATE_FRAME_RETRY_MS = 16;

export const WEBCAM_BLUR_RADIUS_PX = Object.freeze({
  off: 0,
  light: 7,
  strong: 16,
});

function normalizeAssetBaseUrl(assetBaseUrl = TASKS_VISION_ASSET_BASE) {
  const base =
    typeof assetBaseUrl === 'string' && assetBaseUrl.trim()
      ? assetBaseUrl.trim()
      : TASKS_VISION_ASSET_BASE;
  return base.endsWith('/') ? base : `${base}/`;
}

const BLUR_VERTEX_SHADER_SRC = `#version 300 es
layout(location = 0) in vec2 aPosition;
uniform float uFlipY;
out vec2 vUv;
void main() {
  vec2 uv = aPosition * 0.5 + 0.5;
  vUv = vec2(uv.x, mix(uv.y, 1.0 - uv.y, uFlipY));
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const BLUR_FRAGMENT_SHADER_SRC = `#version 300 es
precision mediump float;
uniform sampler2D uTexture;
uniform vec2 uDirection;
uniform float uSigma;
in vec2 vUv;
out vec4 fragColor;
void main() {
  float invTwoSigmaSq = 0.5 / max(uSigma * uSigma, 0.0625);
  vec4 sum = texture(uTexture, vUv);
  float weightSum = 1.0;
  for (int i = 1; i <= 12; i++) {
    float fi = float(i);
    float w = exp(-fi * fi * invTwoSigmaSq);
    vec2 offset = uDirection * fi;
    sum += (texture(uTexture, vUv + offset) + texture(uTexture, vUv - offset)) * w;
    weightSum += 2.0 * w;
  }
  fragColor = sum / weightSum;
}`;

const COMPOSITE_FRAGMENT_SHADER_SRC = `#version 300 es
precision mediump float;
uniform sampler2D uVideo;
uniform sampler2D uBlurred;
uniform sampler2D uMask;
uniform int uHasMask;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec4 blurred = texture(uBlurred, vUv);
  if (uHasMask == 0) {
    fragColor = vec4(blurred.rgb, 1.0);
    return;
  }
  vec4 sharp = texture(uVideo, vUv);
  float mask = clamp(texture(uMask, vUv).r, 0.0, 1.0);
  fragColor = vec4(mix(blurred.rgb, sharp.rgb, mask), 1.0);
}`;

const FULLSCREEN_QUAD_VERTICES = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('webgl2_shader_create_failed');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog?.(shader) || 'unknown';
    gl.deleteShader(shader);
    throw new Error(`webgl2_shader_compile_failed: ${info}`);
  }
  return shader;
}

function createProgram(gl, vertexSrc, fragmentSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
  let fs = null;
  let program = null;
  try {
    fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
    program = gl.createProgram();
    if (!program) {
      throw new Error('webgl2_program_create_failed');
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog?.(program) || 'unknown';
      gl.deleteProgram(program);
      throw new Error(`webgl2_program_link_failed: ${info}`);
    }
    return program;
  } finally {
    gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
  }
}

function createLinearTexture(gl) {
  const tex = gl.createTexture();
  if (!tex) {
    throw new Error('webgl2_texture_create_failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

const GL_DRAW_FRAMEBUFFER = 0x8ca9;
const webgl2StateTrackers = new WeakMap();

function createWebGL2StateSnapshot() {
  return {
    prevActiveTexture: 0,
    prevFramebuffer: null,
    prevProgram: null,
    prevViewport: new Int32Array(4),
    prevVao: null,
    prevFlipY: false,
    prevBlend: false,
    prevScissor: false,
    prevTex0: null,
    prevTex1: null,
    prevTex2: null,
  };
}

function clearWebGL2StateSnapshot(snapshot) {
  if (!snapshot) return;
  snapshot.prevFramebuffer = null;
  snapshot.prevProgram = null;
  snapshot.prevVao = null;
  snapshot.prevTex0 = null;
  snapshot.prevTex1 = null;
  snapshot.prevTex2 = null;
}

function ensureWebGL2StateTracker(gl) {
  if (!gl || typeof gl !== 'object') return null;
  if (webgl2StateTrackers.has(gl)) {
    return webgl2StateTrackers.get(gl);
  }

  const requiredMethods = [
    'bindFramebuffer',
    'useProgram',
    'viewport',
    'bindVertexArray',
    'activeTexture',
    'bindTexture',
    'pixelStorei',
    'enable',
    'disable',
    'deleteFramebuffer',
    'deleteVertexArray',
    'deleteTexture',
    'getParameter',
    'isEnabled',
  ];
  for (const name of requiredMethods) {
    if (typeof gl[name] !== 'function') {
      webgl2StateTrackers.set(gl, null);
      return null;
    }
  }

  const origBindFramebuffer = gl.bindFramebuffer;
  const origUseProgram = gl.useProgram;
  const origViewport = gl.viewport;
  const origBindVertexArray = gl.bindVertexArray;
  const origActiveTexture = gl.activeTexture;
  const origBindTexture = gl.bindTexture;
  const origPixelStorei = gl.pixelStorei;
  const origEnable = gl.enable;
  const origDisable = gl.disable;
  const origDeleteFramebuffer = gl.deleteFramebuffer;
  const origDeleteVertexArray = gl.deleteVertexArray;
  const origDeleteTexture = gl.deleteTexture;

  const drawFramebufferTarget =
    typeof gl.DRAW_FRAMEBUFFER === 'number' ? gl.DRAW_FRAMEBUFFER : GL_DRAW_FRAMEBUFFER;
  const appliedWrappers = [];
  const installWrapper = (name, wrapper) => {
    const hadOwn = Object.hasOwn(gl, name);
    const prevDescriptor = hadOwn ? Object.getOwnPropertyDescriptor(gl, name) : null;
    gl[name] = wrapper;
    appliedWrappers.push({ name, hadOwn, prevDescriptor });
  };

  try {
    const initialActiveTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
    const initialFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) ?? null;
    const initialProgram = gl.getParameter(gl.CURRENT_PROGRAM) ?? null;
    const rawViewport = gl.getParameter(gl.VIEWPORT);
    const initialViewport = new Int32Array(4);
    if (rawViewport && rawViewport.length >= 4) {
      initialViewport[0] = rawViewport[0];
      initialViewport[1] = rawViewport[1];
      initialViewport[2] = rawViewport[2];
      initialViewport[3] = rawViewport[3];
    }
    const initialVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) ?? null;
    const initialFlipY = Boolean(gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL));
    const initialBlend = Boolean(gl.isEnabled(gl.BLEND));
    const initialScissor = Boolean(gl.isEnabled(gl.SCISSOR_TEST));

    origActiveTexture.call(gl, gl.TEXTURE0);
    const initialTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) ?? null;
    origActiveTexture.call(gl, gl.TEXTURE1);
    const initialTex1 = gl.getParameter(gl.TEXTURE_BINDING_2D) ?? null;
    origActiveTexture.call(gl, gl.TEXTURE2);
    const initialTex2 = gl.getParameter(gl.TEXTURE_BINDING_2D) ?? null;
    if (typeof initialActiveTexture === 'number') {
      origActiveTexture.call(gl, initialActiveTexture);
    }

    const tracker = {
      activeTexture: typeof initialActiveTexture === 'number' ? initialActiveTexture : gl.TEXTURE0,
      framebuffer: initialFramebuffer,
      program: initialProgram,
      viewport: initialViewport,
      vao: initialVao,
      unpackFlipY: initialFlipY,
      blend: initialBlend,
      scissor: initialScissor,
      tex0: initialTex0,
      tex1: initialTex1,
      tex2: initialTex2,
    };

    installWrapper('bindFramebuffer', function trackedBindFramebuffer(target, framebuffer) {
      const result = origBindFramebuffer.call(this, target, framebuffer);
      if (target === gl.FRAMEBUFFER || target === drawFramebufferTarget) {
        tracker.framebuffer = framebuffer ?? null;
      }
      return result;
    });
    installWrapper('useProgram', function trackedUseProgram(program) {
      const result = origUseProgram.call(this, program);
      tracker.program = program ?? null;
      return result;
    });
    installWrapper('viewport', function trackedViewport(x, y, width, height) {
      const result = origViewport.call(this, x, y, width, height);
      tracker.viewport[0] = x;
      tracker.viewport[1] = y;
      tracker.viewport[2] = width;
      tracker.viewport[3] = height;
      return result;
    });
    installWrapper('bindVertexArray', function trackedBindVertexArray(vao) {
      const result = origBindVertexArray.call(this, vao);
      tracker.vao = vao ?? null;
      return result;
    });
    installWrapper('activeTexture', function trackedActiveTexture(textureUnit) {
      const result = origActiveTexture.call(this, textureUnit);
      tracker.activeTexture = textureUnit;
      return result;
    });
    installWrapper('bindTexture', function trackedBindTexture(target, texture) {
      const result = origBindTexture.call(this, target, texture);
      if (target === gl.TEXTURE_2D) {
        const bound = texture ?? null;
        if (tracker.activeTexture === gl.TEXTURE0) {
          tracker.tex0 = bound;
        } else if (tracker.activeTexture === gl.TEXTURE1) {
          tracker.tex1 = bound;
        } else if (tracker.activeTexture === gl.TEXTURE2) {
          tracker.tex2 = bound;
        }
      }
      return result;
    });
    installWrapper('pixelStorei', function trackedPixelStorei(pname, param) {
      const result = origPixelStorei.call(this, pname, param);
      if (pname === gl.UNPACK_FLIP_Y_WEBGL) {
        tracker.unpackFlipY = Boolean(param);
      }
      return result;
    });
    installWrapper('enable', function trackedEnable(cap) {
      const result = origEnable.call(this, cap);
      if (cap === gl.BLEND) {
        tracker.blend = true;
      } else if (cap === gl.SCISSOR_TEST) {
        tracker.scissor = true;
      }
      return result;
    });
    installWrapper('disable', function trackedDisable(cap) {
      const result = origDisable.call(this, cap);
      if (cap === gl.BLEND) {
        tracker.blend = false;
      } else if (cap === gl.SCISSOR_TEST) {
        tracker.scissor = false;
      }
      return result;
    });
    installWrapper('deleteFramebuffer', function trackedDeleteFramebuffer(framebuffer) {
      const result = origDeleteFramebuffer.call(this, framebuffer);
      if (framebuffer && tracker.framebuffer === framebuffer) {
        tracker.framebuffer = null;
      }
      return result;
    });
    installWrapper('deleteVertexArray', function trackedDeleteVertexArray(vao) {
      const result = origDeleteVertexArray.call(this, vao);
      if (vao && tracker.vao === vao) {
        tracker.vao = null;
      }
      return result;
    });
    installWrapper('deleteTexture', function trackedDeleteTexture(texture) {
      const result = origDeleteTexture.call(this, texture);
      if (texture) {
        if (tracker.tex0 === texture) tracker.tex0 = null;
        if (tracker.tex1 === texture) tracker.tex1 = null;
        if (tracker.tex2 === texture) tracker.tex2 = null;
      }
      return result;
    });

    webgl2StateTrackers.set(gl, tracker);
    return tracker;
  } catch {
    for (let i = appliedWrappers.length - 1; i >= 0; i -= 1) {
      const { name, hadOwn, prevDescriptor } = appliedWrappers[i];
      try {
        if (hadOwn && prevDescriptor) {
          Object.defineProperty(gl, name, prevDescriptor);
        } else {
          delete gl[name];
        }
      } catch {
        // Ignore rollback errors on non-configurable contexts.
      }
    }
    webgl2StateTrackers.set(gl, null);
    return null;
  }
}

function saveWebGL2State(gl, target = null) {
  const state = target || createWebGL2StateSnapshot();
  const tracker = webgl2StateTrackers.has(gl)
    ? webgl2StateTrackers.get(gl)
    : ensureWebGL2StateTracker(gl);
  if (tracker) {
    state.prevActiveTexture = tracker.activeTexture;
    state.prevFramebuffer = tracker.framebuffer;
    state.prevProgram = tracker.program;
    state.prevViewport[0] = tracker.viewport[0];
    state.prevViewport[1] = tracker.viewport[1];
    state.prevViewport[2] = tracker.viewport[2];
    state.prevViewport[3] = tracker.viewport[3];
    state.prevVao = tracker.vao;
    state.prevFlipY = tracker.unpackFlipY;
    state.prevBlend = tracker.blend;
    state.prevScissor = tracker.scissor;
    state.prevTex0 = tracker.tex0;
    state.prevTex1 = tracker.tex1;
    state.prevTex2 = tracker.tex2;
    return state;
  }

  state.prevActiveTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
  state.prevFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  state.prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);
  const rawViewport = gl.getParameter(gl.VIEWPORT);
  if (rawViewport && rawViewport.length >= 4) {
    state.prevViewport[0] = rawViewport[0];
    state.prevViewport[1] = rawViewport[1];
    state.prevViewport[2] = rawViewport[2];
    state.prevViewport[3] = rawViewport[3];
  }
  state.prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
  state.prevFlipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
  state.prevBlend = gl.isEnabled(gl.BLEND);
  state.prevScissor = gl.isEnabled(gl.SCISSOR_TEST);

  gl.activeTexture(gl.TEXTURE0);
  state.prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.activeTexture(gl.TEXTURE1);
  state.prevTex1 = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.activeTexture(gl.TEXTURE2);
  state.prevTex2 = gl.getParameter(gl.TEXTURE_BINDING_2D);

  return state;
}

function restoreWebGL2State(gl, state) {
  if (!state) return;
  const tracker = webgl2StateTrackers.get(gl) ?? null;
  if (tracker) {
    if (tracker.framebuffer !== state.prevFramebuffer) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, state.prevFramebuffer);
    }
    if (tracker.program !== state.prevProgram) {
      gl.useProgram(state.prevProgram);
    }
    if (
      state.prevViewport &&
      state.prevViewport.length >= 4 &&
      (tracker.viewport[0] !== state.prevViewport[0] ||
        tracker.viewport[1] !== state.prevViewport[1] ||
        tracker.viewport[2] !== state.prevViewport[2] ||
        tracker.viewport[3] !== state.prevViewport[3])
    ) {
      gl.viewport(
        state.prevViewport[0],
        state.prevViewport[1],
        state.prevViewport[2],
        state.prevViewport[3],
      );
    }
    if (tracker.vao !== state.prevVao) {
      gl.bindVertexArray(state.prevVao);
    }
    if (tracker.tex0 !== state.prevTex0) {
      if (tracker.activeTexture !== gl.TEXTURE0) gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, state.prevTex0);
    }
    if (tracker.tex1 !== state.prevTex1) {
      if (tracker.activeTexture !== gl.TEXTURE1) gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, state.prevTex1);
    }
    if (tracker.tex2 !== state.prevTex2) {
      if (tracker.activeTexture !== gl.TEXTURE2) gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, state.prevTex2);
    }
    if (tracker.activeTexture !== state.prevActiveTexture) {
      gl.activeTexture(state.prevActiveTexture);
    }
    if (tracker.unpackFlipY !== state.prevFlipY) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, state.prevFlipY);
    }
    if (tracker.blend !== state.prevBlend) {
      if (state.prevBlend) gl.enable(gl.BLEND);
      else gl.disable(gl.BLEND);
    }
    if (tracker.scissor !== state.prevScissor) {
      if (state.prevScissor) gl.enable(gl.SCISSOR_TEST);
      else gl.disable(gl.SCISSOR_TEST);
    }
    return;
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, state.prevFramebuffer);
  gl.useProgram(state.prevProgram);
  if (state.prevViewport && state.prevViewport.length >= 4) {
    gl.viewport(
      state.prevViewport[0],
      state.prevViewport[1],
      state.prevViewport[2],
      state.prevViewport[3],
    );
  }
  gl.bindVertexArray(state.prevVao);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.prevTex0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.prevTex1);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, state.prevTex2);
  gl.activeTexture(state.prevActiveTexture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, state.prevFlipY);
  if (state.prevBlend) gl.enable(gl.BLEND);
  else gl.disable(gl.BLEND);
  if (state.prevScissor) gl.enable(gl.SCISSOR_TEST);
  else gl.disable(gl.SCISSOR_TEST);
}

function createWebGL2BlurCompositor(gl, initialWidth, initialHeight) {
  ensureWebGL2StateTracker(gl);
  let blurProgram = null;
  let compositeProgram = null;
  let vao = null;
  let quadVbo = null;
  let videoTex = null;
  let videoTexWidth = 0;
  let videoTexHeight = 0;
  let blurTempTex = null;
  let blurOutTex = null;
  let presetTex = null;
  let uploadedPresetVersion = -1;
  let blurTempFbo = null;
  let blurOutFbo = null;
  let blurWidth = 0;
  let blurHeight = 0;
  let disposed = false;
  const stateSnapshot = createWebGL2StateSnapshot();

  const prevState = saveWebGL2State(gl, stateSnapshot);
  try {
    blurProgram = createProgram(gl, BLUR_VERTEX_SHADER_SRC, BLUR_FRAGMENT_SHADER_SRC);
    compositeProgram = createProgram(gl, BLUR_VERTEX_SHADER_SRC, COMPOSITE_FRAGMENT_SHADER_SRC);

    vao = gl.createVertexArray();
    quadVbo = gl.createBuffer();
    if (!vao || !quadVbo) {
      throw new Error('webgl2_geometry_create_failed');
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, FULLSCREEN_QUAD_VERTICES, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    gl.activeTexture(gl.TEXTURE0);
    videoTex = createLinearTexture(gl);
    blurTempTex = createLinearTexture(gl);
    blurOutTex = createLinearTexture(gl);

    blurTempFbo = gl.createFramebuffer();
    blurOutFbo = gl.createFramebuffer();
    if (!blurTempFbo || !blurOutFbo) {
      throw new Error('webgl2_fbo_create_failed');
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, blurTempFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurTempTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurOutFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurOutTex, 0);

    const allocateBlurTargets = (width, height) => {
      const nextBlurW = Math.max(1, Math.round(width * BLUR_CANVAS_SCALE));
      const nextBlurH = Math.max(1, Math.round(height * BLUR_CANVAS_SCALE));
      if (nextBlurW === blurWidth && nextBlurH === blurHeight) return;
      blurWidth = nextBlurW;
      blurHeight = nextBlurH;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, blurTempTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        blurWidth,
        blurHeight,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      gl.bindTexture(gl.TEXTURE_2D, blurOutTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        blurWidth,
        blurHeight,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
    };

    allocateBlurTargets(initialWidth, initialHeight);

    const blurLoc = {
      flipY: gl.getUniformLocation(blurProgram, 'uFlipY'),
      texture: gl.getUniformLocation(blurProgram, 'uTexture'),
      direction: gl.getUniformLocation(blurProgram, 'uDirection'),
      sigma: gl.getUniformLocation(blurProgram, 'uSigma'),
    };
    const compositeLoc = {
      flipY: gl.getUniformLocation(compositeProgram, 'uFlipY'),
      video: gl.getUniformLocation(compositeProgram, 'uVideo'),
      blurred: gl.getUniformLocation(compositeProgram, 'uBlurred'),
      mask: gl.getUniformLocation(compositeProgram, 'uMask'),
      hasMask: gl.getUniformLocation(compositeProgram, 'uHasMask'),
    };

    return {
      get blurWidth() {
        return blurWidth;
      },
      get blurHeight() {
        return blurHeight;
      },
      resize(width, height) {
        if (disposed || gl.isContextLost?.()) return;
        const state = saveWebGL2State(gl, stateSnapshot);
        try {
          allocateBlurTargets(width, height);
        } finally {
          restoreWebGL2State(gl, state);
        }
      },
      render(
        image,
        maskTexture,
        { width, height, blurPx, presetCanvas = null, presetVersion = -1 },
      ) {
        if (disposed || gl.isContextLost?.()) return;
        const sigma = Math.max(blurPx * BLUR_CANVAS_SCALE, 0.25);
        const state = saveWebGL2State(gl, stateSnapshot);
        try {
          allocateBlurTargets(width, height);

          gl.disable(gl.BLEND);
          gl.disable(gl.SCISSOR_TEST);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.bindVertexArray(vao);

          // Upload source video frame to reusable GPU texture
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, videoTex);
          const sourceWidth = Math.max(
            0,
            Math.floor(Number(image?.videoWidth || image?.naturalWidth || image?.width) || 0),
          );
          const sourceHeight = Math.max(
            0,
            Math.floor(Number(image?.videoHeight || image?.naturalHeight || image?.height) || 0),
          );
          if (
            typeof gl.texSubImage2D === 'function' &&
            sourceWidth > 0 &&
            sourceHeight > 0 &&
            sourceWidth === videoTexWidth &&
            sourceHeight === videoTexHeight
          ) {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
          } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
            videoTexWidth = sourceWidth;
            videoTexHeight = sourceHeight;
          }

          let backgroundTex = blurOutTex;
          if (presetCanvas) {
            if (!presetTex) {
              gl.activeTexture(gl.TEXTURE1);
              presetTex = createLinearTexture(gl);
              uploadedPresetVersion = -1;
            }
            if (presetVersion !== uploadedPresetVersion) {
              gl.activeTexture(gl.TEXTURE1);
              gl.bindTexture(gl.TEXTURE_2D, presetTex);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, presetCanvas);
              uploadedPresetVersion = presetVersion;
            }
            backgroundTex = presetTex;
          } else {
            // Pass 1: Horizontal separable Gaussian blur into quarter-scale temp FBO
            gl.useProgram(blurProgram);
            gl.uniform1f(blurLoc.flipY, 0);
            gl.uniform1i(blurLoc.texture, 0);
            gl.uniform1f(blurLoc.sigma, sigma);
            gl.viewport(0, 0, blurWidth, blurHeight);

            gl.bindFramebuffer(gl.FRAMEBUFFER, blurTempFbo);
            gl.uniform2f(blurLoc.direction, 1 / blurWidth, 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

            // Pass 2: Vertical separable Gaussian blur into quarter-scale output FBO
            gl.bindFramebuffer(gl.FRAMEBUFFER, blurOutFbo);
            gl.bindTexture(gl.TEXTURE_2D, blurTempTex);
            gl.uniform2f(blurLoc.direction, 0, 1 / blurHeight);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          }

          // Pass 3: Composite sharp foreground over background onto default framebuffer
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, width, height);
          gl.useProgram(compositeProgram);
          gl.uniform1f(compositeLoc.flipY, 1);
          gl.uniform1i(compositeLoc.video, 0);
          gl.uniform1i(compositeLoc.blurred, 1);
          gl.uniform1i(compositeLoc.mask, 2);
          gl.uniform1i(compositeLoc.hasMask, maskTexture ? 1 : 0);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, videoTex);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, backgroundTex);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, maskTexture || null);

          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        } finally {
          restoreWebGL2State(gl, state);
        }
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        try {
          if (blurProgram) gl.deleteProgram(blurProgram);
          if (compositeProgram) gl.deleteProgram(compositeProgram);
          if (blurTempFbo) gl.deleteFramebuffer(blurTempFbo);
          if (blurOutFbo) gl.deleteFramebuffer(blurOutFbo);
          if (videoTex) gl.deleteTexture(videoTex);
          if (blurTempTex) gl.deleteTexture(blurTempTex);
          if (blurOutTex) gl.deleteTexture(blurOutTex);
          if (presetTex) gl.deleteTexture(presetTex);
          if (vao) gl.deleteVertexArray(vao);
          if (quadVbo) gl.deleteBuffer(quadVbo);
        } catch {
          // Ignore GL cleanup errors when context is already lost.
        }
        blurProgram = null;
        compositeProgram = null;
        blurTempFbo = null;
        blurOutFbo = null;
        videoTex = null;
        videoTexWidth = 0;
        videoTexHeight = 0;
        blurTempTex = null;
        blurOutTex = null;
        presetTex = null;
        uploadedPresetVersion = -1;
        vao = null;
        quadVbo = null;
        clearWebGL2StateSnapshot(stateSnapshot);
      },
    };
  } catch (err) {
    try {
      if (blurProgram) gl.deleteProgram(blurProgram);
      if (compositeProgram) gl.deleteProgram(compositeProgram);
      if (blurTempFbo) gl.deleteFramebuffer(blurTempFbo);
      if (blurOutFbo) gl.deleteFramebuffer(blurOutFbo);
      if (videoTex) gl.deleteTexture(videoTex);
      if (blurTempTex) gl.deleteTexture(blurTempTex);
      if (blurOutTex) gl.deleteTexture(blurOutTex);
      if (presetTex) gl.deleteTexture(presetTex);
      if (vao) gl.deleteVertexArray(vao);
      if (quadVbo) gl.deleteBuffer(quadVbo);
    } catch {
      // Ignore partial cleanup errors.
    }
    throw err;
  } finally {
    restoreWebGL2State(gl, prevState);
  }
}

const DEFAULT_WARM_SEGMENTER_IDLE_TIMEOUT_MS = 60_000;

const warmCache = {
  generation: 0,
  visionBase: null,
  visionPromise: null,
  assetBaseUrl: null,
  segmenterPromise: null,
  segmenter: null,
  canvas: null,
  doc: null,
  inUse: false,
  lastTimestampMs: -1,
  idleTimerId: null,
  unloadWin: null,
  unloadHandler: null,
  config: {
    idleTimeoutMs: DEFAULT_WARM_SEGMENTER_IDLE_TIMEOUT_MS,
    filesetResolver: FilesetResolver,
    imageSegmenterClass: ImageSegmenter,
    setTimeoutFn: setTimeout,
    clearTimeoutFn: clearTimeout,
  },
};

function clearWarmIdleTimer() {
  if (warmCache.idleTimerId !== null) {
    warmCache.config.clearTimeoutFn(warmCache.idleTimerId);
    warmCache.idleTimerId = null;
  }
}

function detachWarmUnloadListeners() {
  if (warmCache.unloadWin && warmCache.unloadHandler) {
    warmCache.unloadWin.removeEventListener?.('pagehide', warmCache.unloadHandler);
    warmCache.unloadWin.removeEventListener?.('beforeunload', warmCache.unloadHandler);
  }
  warmCache.unloadWin = null;
  warmCache.unloadHandler = null;
}

function attachWarmUnloadListeners(win) {
  if (!win || typeof win.addEventListener !== 'function') return;
  if (warmCache.unloadWin === win && warmCache.unloadHandler) return;
  detachWarmUnloadListeners();
  const onUnload = () => {
    evictWarmSegmenterCache();
  };
  warmCache.unloadWin = win;
  warmCache.unloadHandler = onUnload;
  win.addEventListener('pagehide', onUnload);
  win.addEventListener('beforeunload', onUnload);
}

function closeSegmenterSafely(seg) {
  if (!seg || typeof seg.close !== 'function') return;
  try {
    void Promise.resolve(seg.close()).catch(() => {});
  } catch {
    // Ignore segmenter close errors.
  }
}

export function evictWarmSegmenterCache({ resetConfig = false, clearVision = false } = {}) {
  warmCache.generation += 1;
  clearWarmIdleTimer();
  detachWarmUnloadListeners();
  const toClose = warmCache.segmenter;
  warmCache.segmenter = null;
  warmCache.segmenterPromise = null;
  warmCache.assetBaseUrl = null;
  warmCache.canvas = null;
  warmCache.doc = null;
  warmCache.inUse = false;
  warmCache.lastTimestampMs = -1;
  if (clearVision) {
    warmCache.visionBase = null;
    warmCache.visionPromise = null;
  }
  closeSegmenterSafely(toClose);
  if (resetConfig) {
    warmCache.visionBase = null;
    warmCache.visionPromise = null;
    warmCache.config = {
      idleTimeoutMs: DEFAULT_WARM_SEGMENTER_IDLE_TIMEOUT_MS,
      filesetResolver: FilesetResolver,
      imageSegmenterClass: ImageSegmenter,
      setTimeoutFn: setTimeout,
      clearTimeoutFn: clearTimeout,
    };
  }
}

export function configureWarmSegmenterCache({
  idleTimeoutMs,
  filesetResolver,
  imageSegmenterClass,
  setTimeoutFn,
  clearTimeoutFn,
} = {}) {
  if (typeof idleTimeoutMs === 'number' && Number.isFinite(idleTimeoutMs) && idleTimeoutMs >= 0) {
    warmCache.config.idleTimeoutMs = idleTimeoutMs;
  }
  if (filesetResolver) {
    warmCache.config.filesetResolver = filesetResolver;
  }
  if (imageSegmenterClass) {
    warmCache.config.imageSegmenterClass = imageSegmenterClass;
  }
  if (typeof setTimeoutFn === 'function') {
    warmCache.config.setTimeoutFn = setTimeoutFn;
  }
  if (typeof clearTimeoutFn === 'function') {
    warmCache.config.clearTimeoutFn = clearTimeoutFn;
  }
}

function scheduleWarmIdleEviction() {
  clearWarmIdleTimer();
  if (warmCache.inUse || (!warmCache.segmenter && !warmCache.segmenterPromise)) return;
  const timeoutMs = warmCache.config.idleTimeoutMs;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) return;
  warmCache.idleTimerId = warmCache.config.setTimeoutFn(() => {
    warmCache.idleTimerId = null;
    if (!warmCache.inUse) {
      evictWarmSegmenterCache();
    }
  }, timeoutMs);
}

function getOrLoadCachedVision(wasmBase) {
  if (warmCache.visionPromise && warmCache.visionBase === wasmBase) {
    return warmCache.visionPromise;
  }
  const resolver = warmCache.config.filesetResolver;
  warmCache.visionBase = wasmBase;
  const promise = Promise.resolve()
    .then(() => resolver.forVisionTasks(wasmBase))
    .catch((err) => {
      if (warmCache.visionPromise === promise) {
        warmCache.visionBase = null;
        warmCache.visionPromise = null;
      }
      throw err;
    });
  warmCache.visionPromise = promise;
  return promise;
}

async function createSegmenterWithVision(
  vision,
  { modelAssetPath, canvas = null, imageSegmenterClass = ImageSegmenter },
) {
  const buildOptions = (delegate) => {
    const options = {
      baseOptions: {
        modelAssetPath,
        delegate,
      },
      runningMode: 'VIDEO',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    };
    if (delegate === 'GPU' && canvas) {
      options.canvas = canvas;
    }
    return options;
  };

  try {
    return await imageSegmenterClass.createFromOptions(vision, buildOptions('GPU'));
  } catch {
    return imageSegmenterClass.createFromOptions(vision, buildOptions('CPU'));
  }
}

export async function defaultCreateSegmenter({
  assetBaseUrl = TASKS_VISION_ASSET_BASE,
  canvas = null,
  filesetResolver = FilesetResolver,
  imageSegmenterClass = ImageSegmenter,
} = {}) {
  const normalizedBase = normalizeAssetBaseUrl(assetBaseUrl);
  const wasmBase = normalizedBase.replace(/\/+$/, '') || '/assets/tasks-vision';
  const modelAssetPath = `${normalizedBase}${SELFIE_SEGMENTER_MODEL_FILE}`;
  const vision = await filesetResolver.forVisionTasks(wasmBase);
  return createSegmenterWithVision(vision, { modelAssetPath, canvas, imageSegmenterClass });
}

export function warmWebcamBlurSegmenter({
  assetBaseUrl = TASKS_VISION_ASSET_BASE,
  canvas = null,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  const normalizedBase = normalizeAssetBaseUrl(assetBaseUrl);
  attachWarmUnloadListeners(win);

  if (warmCache.canvas) {
    const existingGl = warmCache.canvas.getContext?.('webgl2');
    if (existingGl?.isContextLost?.()) {
      evictWarmSegmenterCache();
      attachWarmUnloadListeners(win);
    }
  }

  if (warmCache.assetBaseUrl === normalizedBase) {
    if (warmCache.segmenter) {
      return Promise.resolve(warmCache.segmenter);
    }
    if (warmCache.segmenterPromise) {
      return warmCache.segmenterPromise;
    }
  } else if (warmCache.segmenter || warmCache.segmenterPromise) {
    evictWarmSegmenterCache();
    attachWarmUnloadListeners(win);
  }

  let sharedCanvas = canvas;
  if (!sharedCanvas && doc && typeof doc.createElement === 'function') {
    const candidate = doc.createElement('canvas');
    const candidateGl = candidate?.getContext?.('webgl2');
    if (candidateGl) {
      ensureWebGL2StateTracker(candidateGl);
      sharedCanvas = candidate;
    }
  } else if (sharedCanvas) {
    const sharedGl = sharedCanvas.getContext?.('webgl2');
    if (sharedGl) {
      ensureWebGL2StateTracker(sharedGl);
    }
  }

  const myGen = warmCache.generation;
  const wasmBase = normalizedBase.replace(/\/+$/, '') || '/assets/tasks-vision';
  const modelAssetPath = `${normalizedBase}${SELFIE_SEGMENTER_MODEL_FILE}`;
  const promise = getOrLoadCachedVision(wasmBase)
    .then((vision) =>
      createSegmenterWithVision(vision, {
        modelAssetPath,
        canvas: sharedCanvas,
        imageSegmenterClass: warmCache.config.imageSegmenterClass,
      }),
    )
    .then((seg) => {
      if (warmCache.generation !== myGen) {
        closeSegmenterSafely(seg);
        return null;
      }
      warmCache.segmenter = seg;
      if (!warmCache.inUse) {
        scheduleWarmIdleEviction();
      }
      return seg;
    })
    .catch((err) => {
      if (warmCache.generation === myGen && warmCache.segmenterPromise === promise) {
        warmCache.segmenterPromise = null;
        warmCache.assetBaseUrl = null;
        warmCache.canvas = null;
        warmCache.doc = null;
      }
      throw err;
    });

  warmCache.assetBaseUrl = normalizedBase;
  warmCache.segmenterPromise = promise;
  warmCache.canvas = sharedCanvas;
  warmCache.doc = sharedCanvas ? doc : null;
  return promise;
}

function closeSegmentationResult(result) {
  if (!result || typeof result !== 'object') return;
  if (typeof result.close === 'function') {
    try {
      result.close();
    } catch {
      // Ignore mask disposal errors.
    }
    return;
  }
  if (Array.isArray(result.confidenceMasks)) {
    for (const mask of result.confidenceMasks) {
      try {
        mask?.close?.();
      } catch {
        // Ignore mask disposal errors.
      }
    }
  }
  try {
    result.categoryMask?.close?.();
  } catch {
    // Ignore mask disposal errors.
  }
}

function selectPersonConfidenceMask(result) {
  const masks = result?.confidenceMasks;
  if (!Array.isArray(masks) || masks.length === 0) return null;
  // SelfieSegmenter (landscape) outputs either 1 confidence mask (person) or 2 masks
  // ([background, person]); select the person mask in both cases.
  return masks.length > 1 ? (masks[1] ?? null) : (masks[0] ?? null);
}

function waitForVideoReady(video, timeoutMs = 4000, onCancelRegister = null) {
  if (!video) return Promise.resolve();
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener?.('loadeddata', onReady);
      video.removeEventListener?.('playing', onReady);
      video.removeEventListener?.('error', onError);
      if (err) reject(err);
      else resolve();
    };
    const onReady = () => finish(null);
    const onError = () => finish(new Error('webcam_blur_video_error'));
    const timer = setTimeout(() => finish(null), timeoutMs);
    onCancelRegister?.(() => finish(new Error('webcam_blur_cancelled')));
    video.addEventListener?.('loadeddata', onReady, { once: true });
    video.addEventListener?.('playing', onReady, { once: true });
    video.addEventListener?.('error', onError, { once: true });
  });
}

function readVideoCurrentTime(video) {
  return typeof video?.currentTime === 'number' && Number.isFinite(video.currentTime)
    ? video.currentTime
    : null;
}

export function createWebcamBlurProcessor({
  rawStream,
  blurMode = 'light',
  lowBandwidth = false,
  profile = null,
  onError = null,
  createSegmenter = defaultCreateSegmenter,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  nowFn = null,
} = {}) {
  let activeBlurMode = normalizeWebcamBlurMode(blurMode);
  if (activeBlurMode === 'off') activeBlurMode = 'light';
  let activeProfile = profile ? { ...profile } : getWebcamVideoProfile({ lowBandwidth });
  const getNow =
    typeof nowFn === 'function'
      ? nowFn
      : typeof win?.performance?.now === 'function'
        ? () => win.performance.now()
        : typeof performance?.now === 'function'
          ? () => performance.now()
          : () => Date.now();

  const useWarmCache = createSegmenter === defaultCreateSegmenter;
  let segmenter = null;
  let usingWarmSegmenter = false;
  let cancelVideoWait = null;
  let sourceVideo = null;
  let outputCanvas = null;
  let outputCtx = null;
  let webglCompositor = null;
  let blurCanvas = null;
  let blurCtx = null;
  let presetCanvas = null;
  let presetCtx = null;
  let renderedPresetId = null;
  let renderedPresetWidth = 0;
  let renderedPresetHeight = 0;
  let presetVersion = 0;
  let maskCanvas = null;
  let maskCtx = null;
  let maskImageData = null;
  let outputStream = null;
  let timerId = null;
  let vfcId = null;
  let lastFrameStartMs = null;
  let lastSegmentedVideoTime = null;
  let lastSegmentTimestampMs = -1;
  let stopped = false;
  let processingFrame = false;
  let firstFrameResolve = null;
  let firstFrameReject = null;
  let firstFrameSettled = false;
  let webglContextLostHandler = null;
  let webglWinListenerTarget = null;
  let webglCanvasListenerTarget = null;

  function detachCanvasContextLostListener() {
    if (webglCanvasListenerTarget && webglContextLostHandler) {
      webglCanvasListenerTarget.removeEventListener?.('webglcontextlost', webglContextLostHandler);
      webglCanvasListenerTarget = null;
    }
  }

  function attachCanvasContextLostListener(canvas) {
    detachCanvasContextLostListener();
    if (canvas && webglContextLostHandler && typeof canvas.addEventListener === 'function') {
      webglCanvasListenerTarget = canvas;
      canvas.addEventListener('webglcontextlost', webglContextLostHandler);
    }
  }

  function initCanvas2DPipeline({ replaceOutputCanvas = false } = {}) {
    if (replaceOutputCanvas || !outputCanvas) {
      detachCanvasContextLostListener();
      outputCanvas = doc.createElement('canvas');
      attachCanvasContextLostListener(outputCanvas);
    }
    blurCanvas = doc.createElement('canvas');
    maskCanvas = doc.createElement('canvas');
    applyCanvasDimensions();

    outputCtx = outputCanvas.getContext?.('2d');
    blurCtx = blurCanvas.getContext?.('2d');
    maskCtx = maskCanvas.getContext?.('2d');
    return Boolean(
      outputCtx &&
        blurCtx &&
        maskCtx &&
        typeof maskCtx.createImageData === 'function' &&
        typeof maskCtx.putImageData === 'function' &&
        typeof outputCanvas.captureStream === 'function',
    );
  }

  function disposeWebGLCompositor() {
    if (!webglCompositor) return;
    const toDispose = webglCompositor;
    webglCompositor = null;
    toDispose.dispose();
  }

  function hasPersonWebGLTexture(personMask) {
    return Boolean(
      personMask &&
        typeof personMask.hasWebGLTexture === 'function' &&
        personMask.hasWebGLTexture() &&
        typeof personMask.getAsWebGLTexture === 'function',
    );
  }

  function ensurePresetCanvas() {
    if (!isWebcamBackgroundPreset(activeBlurMode)) return null;
    const width = Math.max(1, Math.round(outputCanvas?.width || activeProfile.width || 640));
    const height = Math.max(1, Math.round(outputCanvas?.height || activeProfile.height || 360));
    if (!presetCanvas) {
      if (!doc || typeof doc.createElement !== 'function') return null;
      presetCanvas = doc.createElement('canvas');
      presetCtx = presetCanvas.getContext?.('2d') ?? null;
    }
    if (!presetCtx) return null;
    if (
      renderedPresetId !== activeBlurMode ||
      renderedPresetWidth !== width ||
      renderedPresetHeight !== height
    ) {
      presetCanvas.width = width;
      presetCanvas.height = height;
      if (!renderWebcamBackgroundPreset(presetCtx, activeBlurMode, width, height)) {
        return null;
      }
      renderedPresetId = activeBlurMode;
      renderedPresetWidth = width;
      renderedPresetHeight = height;
      presetVersion += 1;
    }
    return presetCanvas;
  }

  function compositeFrameWebGL(image, maskTexture) {
    if (stopped || !webglCompositor || !outputCanvas || !image) return;
    const width = outputCanvas.width;
    const height = outputCanvas.height;
    const isPreset = isWebcamBackgroundPreset(activeBlurMode);
    let activePresetCanvas = null;
    if (isPreset) {
      activePresetCanvas = ensurePresetCanvas();
      if (!activePresetCanvas) {
        failAndStop('webcam_blur_canvas_unsupported');
        return;
      }
    }
    const blurPx = isPreset
      ? 0
      : WEBCAM_BLUR_RADIUS_PX[activeBlurMode] || WEBCAM_BLUR_RADIUS_PX.light;
    try {
      webglCompositor.render(image, maskTexture, {
        width,
        height,
        blurPx,
        presetCanvas: activePresetCanvas,
        presetVersion,
      });
      resolveFirstFrame();
    } catch (err) {
      failAndStop('blur_composite_failed', err);
    }
  }

  function handleSegmentationResult(result) {
    if (stopped) return;
    const personMask = selectPersonConfidenceMask(result);

    if (webglCompositor) {
      if (!personMask) {
        compositeFrameWebGL(sourceVideo, null);
        return;
      }
      if (hasPersonWebGLTexture(personMask)) {
        const maskTexture = personMask.getAsWebGLTexture();
        compositeFrameWebGL(sourceVideo, maskTexture);
        return;
      }
      // CPU delegate or mock mask lacking getAsWebGLTexture(): fall back to Canvas 2D
      // before outputStream is exposed, or fail closed with full-frame blur if already streaming.
      if (!outputStream) {
        disposeWebGLCompositor();
        if (usingWarmSegmenter && warmCache.canvas === outputCanvas) {
          warmCache.canvas = null;
          warmCache.doc = null;
        }
        if (!initCanvas2DPipeline({ replaceOutputCanvas: true })) {
          failAndStop('webcam_blur_canvas_unsupported');
          return;
        }
      } else {
        compositeFrameWebGL(sourceVideo, null);
        return;
      }
    }

    const alphaMask = rasterizeConfidenceMask(personMask);
    compositeFrame({ image: sourceVideo, segmentationMask: alphaMask });
  }

  function nextSegmentTimestampMs(nowMs = getNow()) {
    const candidate = Math.floor(Number.isFinite(nowMs) ? nowMs : 0);
    const floorMs = usingWarmSegmenter
      ? Math.max(lastSegmentTimestampMs, warmCache.lastTimestampMs)
      : lastSegmentTimestampMs;
    const next = candidate > floorMs ? candidate : floorMs + 1;
    lastSegmentTimestampMs = next;
    if (usingWarmSegmenter) {
      warmCache.lastTimestampMs = next;
    }
    return next;
  }

  function rasterizeConfidenceMask(personMask) {
    if (!personMask || !maskCanvas || !maskCtx) return null;
    const maskWidth = Math.floor(Number(personMask.width) || 0);
    const maskHeight = Math.floor(Number(personMask.height) || 0);
    if (maskWidth <= 0 || maskHeight <= 0) return null;

    const pixelCount = maskWidth * maskHeight;
    let floats = null;
    let bytes = null;
    if (typeof personMask.getAsFloat32Array === 'function') {
      floats = personMask.getAsFloat32Array();
    } else if (typeof personMask.getAsUint8Array === 'function') {
      bytes = personMask.getAsUint8Array();
    }
    if (floats && floats.length < pixelCount) floats = null;
    if (bytes && bytes.length < pixelCount) bytes = null;
    if (!floats && !bytes) return null;

    if (
      !maskImageData ||
      maskCanvas.width !== maskWidth ||
      maskCanvas.height !== maskHeight ||
      maskImageData.width !== maskWidth ||
      maskImageData.height !== maskHeight
    ) {
      maskCanvas.width = maskWidth;
      maskCanvas.height = maskHeight;
      maskImageData = maskCtx.createImageData(maskWidth, maskHeight);
    }

    const data = maskImageData.data;
    if (floats) {
      for (let i = 0; i < pixelCount; i += 1) {
        const value = floats[i];
        data[i * 4 + 3] = value <= 0 ? 0 : value >= 1 ? 255 : (value * 255 + 0.5) | 0;
      }
    } else {
      for (let i = 0; i < pixelCount; i += 1) {
        data[i * 4 + 3] = bytes[i];
      }
    }

    maskCtx.putImageData(maskImageData, 0, 0);
    return maskCanvas;
  }

  async function runSegmentationPass(nowMs = getNow()) {
    const timestampMs = nextSegmentTimestampMs(nowMs);
    let callbackInvoked = false;
    let callbackError = null;
    const onSegmentationResult = (result) => {
      callbackInvoked = true;
      try {
        handleSegmentationResult(result);
      } catch (err) {
        callbackError = err;
      } finally {
        closeSegmentationResult(result);
      }
    };

    const returned = segmenter.segmentForVideo(sourceVideo, timestampMs, onSegmentationResult);
    if (callbackError) {
      throw callbackError;
    }
    if (callbackInvoked) {
      return;
    }

    // Compatibility path for test doubles that ignore the callback parameter and return a result.
    let result = null;
    try {
      result = await returned;
      if (stopped) return;
      handleSegmentationResult(result);
    } finally {
      closeSegmentationResult(result);
    }
  }

  function resolveFirstFrame() {
    if (firstFrameSettled) return;
    firstFrameSettled = true;
    firstFrameResolve?.();
    firstFrameResolve = null;
    firstFrameReject = null;
  }

  function rejectFirstFrame(err) {
    if (firstFrameSettled) return;
    firstFrameSettled = true;
    firstFrameReject?.(err);
    firstFrameResolve = null;
    firstFrameReject = null;
  }

  function failAndStop(reason, err = null) {
    if (stopped) return;
    const error = err instanceof Error ? err : new Error(String(reason || 'blur_failed'));
    rejectFirstFrame(error);
    stop({ invalidateCache: true });
    onError?.(reason || 'blur_failed', error);
  }

  function applyCanvasDimensions() {
    const width = Math.max(1, Math.round(activeProfile.width || 640));
    const height = Math.max(1, Math.round(activeProfile.height || 360));
    if (outputCanvas) {
      outputCanvas.width = width;
      outputCanvas.height = height;
    }
    if (webglCompositor) {
      webglCompositor.resize(width, height);
    }
    if (blurCanvas) {
      blurCanvas.width = Math.max(1, Math.round(width * BLUR_CANVAS_SCALE));
      blurCanvas.height = Math.max(1, Math.round(height * BLUR_CANVAS_SCALE));
    }
    if (isWebcamBackgroundPreset(activeBlurMode) && presetCanvas) {
      ensurePresetCanvas();
    }
  }

  function compositeFrame(results) {
    if (stopped || !outputCtx || !outputCanvas) return;
    const width = outputCanvas.width;
    const height = outputCanvas.height;
    const image = results?.image ?? sourceVideo;
    const mask = results?.segmentationMask ?? null;
    const isPreset = isWebcamBackgroundPreset(activeBlurMode);
    const blurPx = isPreset
      ? 0
      : WEBCAM_BLUR_RADIUS_PX[activeBlurMode] || WEBCAM_BLUR_RADIUS_PX.light;
    const scaledBlurPx = blurPx * BLUR_CANVAS_SCALE;

    if (!image) return;

    try {
      if (isPreset) {
        const activePresetCanvas = ensurePresetCanvas();
        if (!activePresetCanvas) {
          failAndStop('webcam_blur_canvas_unsupported');
          return;
        }
        outputCtx.save();
        outputCtx.clearRect(0, 0, width, height);
        if (mask) {
          // 1. Draw crisp foreground masked by person segmentation mask
          outputCtx.drawImage(mask, 0, 0, width, height);
          outputCtx.globalCompositeOperation = 'source-in';
          outputCtx.drawImage(image, 0, 0, width, height);

          // 2. Draw cached virtual background preset behind foreground
          outputCtx.globalCompositeOperation = 'destination-over';
          outputCtx.drawImage(activePresetCanvas, 0, 0, width, height);
        } else {
          // Safe privacy fallback if a frame omits the mask: show preset only
          outputCtx.drawImage(activePresetCanvas, 0, 0, width, height);
        }
        outputCtx.restore();
        resolveFirstFrame();
        return;
      }

      outputCtx.save();
      outputCtx.clearRect(0, 0, width, height);

      if (blurCtx && blurCanvas) {
        const blurWidth = Math.max(1, blurCanvas.width || Math.round(width * BLUR_CANVAS_SCALE));
        const blurHeight = Math.max(1, blurCanvas.height || Math.round(height * BLUR_CANVAS_SCALE));

        // 1. Draw blurred full frame onto quarter-scale offscreen blur canvas
        blurCtx.save();
        blurCtx.clearRect(0, 0, blurWidth, blurHeight);
        blurCtx.filter = `blur(${scaledBlurPx}px)`;
        blurCtx.drawImage(image, 0, 0, blurWidth, blurHeight);
        blurCtx.filter = 'none';
        blurCtx.restore();

        if (mask) {
          // 2. Draw crisp foreground masked by person segmentation mask
          outputCtx.drawImage(mask, 0, 0, width, height);
          outputCtx.globalCompositeOperation = 'source-in';
          outputCtx.drawImage(image, 0, 0, width, height);

          // 3. Fill background behind foreground with the upscaled blurred frame
          outputCtx.globalCompositeOperation = 'destination-over';
          outputCtx.drawImage(blurCanvas, 0, 0, width, height);
        } else {
          // Safe privacy fallback if a frame omits the mask: upscale quarter-scale blurred frame
          outputCtx.drawImage(blurCanvas, 0, 0, width, height);
        }
      } else {
        // Defensive fallback if offscreen blur canvas is unavailable
        outputCtx.filter = `blur(${blurPx}px)`;
        outputCtx.drawImage(image, 0, 0, width, height);
        outputCtx.filter = 'none';
      }

      outputCtx.restore();
      resolveFirstFrame();
    } catch (err) {
      failAndStop('blur_composite_failed', err);
    }
  }

  function clearScheduledCallbacks() {
    if (timerId !== null) {
      clearTimeoutFn(timerId);
      timerId = null;
    }
    if (vfcId !== null) {
      const handle = vfcId;
      vfcId = null;
      if (typeof sourceVideo?.cancelVideoFrameCallback === 'function') {
        try {
          sourceVideo.cancelVideoFrameCallback(handle);
        } catch {
          // Ignore cleanup errors.
        }
      }
    }
  }

  function getFrameIntervalMs() {
    const fps = Math.max(1, Number(activeProfile.frameRate) || 24);
    return Math.max(16, Math.round(1000 / fps));
  }

  function getRemainingDelayMs(nowMs = getNow()) {
    const intervalMs = getFrameIntervalMs();
    if (lastFrameStartMs === null) return intervalMs;
    const elapsedMs = Math.max(0, nowMs - lastFrameStartMs);
    return Math.max(0, Math.round(intervalMs - elapsedMs));
  }

  function scheduleNextFrame({ skippedDuplicate = false } = {}) {
    if (stopped) return;
    clearScheduledCallbacks();

    if (typeof sourceVideo?.requestVideoFrameCallback === 'function') {
      vfcId = sourceVideo.requestVideoFrameCallback((now) => {
        vfcId = null;
        if (stopped) return;
        const callbackNow = typeof now === 'number' && Number.isFinite(now) ? now : getNow();
        const remainingMs = getRemainingDelayMs(callbackNow);
        if (remainingMs > 0) {
          timerId = setTimeoutFn(() => {
            timerId = null;
            if (stopped) return;
            void processSingleFrame({ fromVideoFrameCallback: true });
          }, remainingMs);
          return;
        }
        void processSingleFrame({ fromVideoFrameCallback: true });
      });
      return;
    }

    const delayMs = skippedDuplicate
      ? Math.min(getFrameIntervalMs(), DUPLICATE_FRAME_RETRY_MS)
      : getRemainingDelayMs();
    timerId = setTimeoutFn(() => {
      timerId = null;
      if (stopped) return;
      void processSingleFrame({ fromVideoFrameCallback: false });
    }, delayMs);
  }

  async function processSingleFrame({ fromVideoFrameCallback = false } = {}) {
    if (stopped || !segmenter || !sourceVideo) return;
    if (processingFrame) {
      scheduleNextFrame();
      return;
    }
    const rawTrack = rawStream?.getVideoTracks?.()[0];
    if (rawTrack && rawTrack.readyState === 'ended') {
      stop();
      return;
    }
    if (sourceVideo.readyState !== undefined && sourceVideo.readyState < 2) {
      scheduleNextFrame({ skippedDuplicate: true });
      return;
    }
    const currentVideoTime = readVideoCurrentTime(sourceVideo);
    if (
      !fromVideoFrameCallback &&
      currentVideoTime !== null &&
      lastSegmentedVideoTime !== null &&
      currentVideoTime === lastSegmentedVideoTime
    ) {
      scheduleNextFrame({ skippedDuplicate: true });
      return;
    }
    processingFrame = true;
    const frameNowMs = getNow();
    lastFrameStartMs = frameNowMs;
    if (currentVideoTime !== null) {
      lastSegmentedVideoTime = currentVideoTime;
    }
    try {
      await runSegmentationPass(frameNowMs);
    } catch (err) {
      processingFrame = false;
      failAndStop('blur_process_failed', err);
      return;
    }
    processingFrame = false;
    scheduleNextFrame();
  }

  async function start() {
    if (stopped) {
      throw new Error('webcam_blur_already_stopped');
    }
    if (!rawStream) {
      throw new Error('webcam_blur_missing_stream');
    }
    if (!doc || typeof doc.createElement !== 'function') {
      throw new Error('webcam_blur_dom_unavailable');
    }

    let reusedWarmCanvas = false;
    if (useWarmCache && !warmCache.inUse && warmCache.canvas && warmCache.doc === doc) {
      const existingGl = warmCache.canvas.getContext?.('webgl2');
      if (existingGl && !existingGl.isContextLost?.()) {
        outputCanvas = warmCache.canvas;
        reusedWarmCanvas = true;
      } else if (existingGl?.isContextLost?.()) {
        evictWarmSegmenterCache();
      }
    }
    if (!reusedWarmCanvas) {
      outputCanvas = doc.createElement('canvas');
    }
    applyCanvasDimensions();
    if (typeof outputCanvas.captureStream !== 'function') {
      stop();
      throw new Error('webcam_blur_canvas_unsupported');
    }

    // Listen for WebGL context loss on outputCanvas and window if WebGL context drops
    webglContextLostHandler = (event) => {
      event?.preventDefault?.();
      failAndStop('webgl_context_lost');
    };
    attachCanvasContextLostListener(outputCanvas);
    if (typeof win?.addEventListener === 'function') {
      webglWinListenerTarget = win;
      win.addEventListener('webglcontextlost', webglContextLostHandler, true);
    }

    let useWebGL2 = false;
    const gl = outputCanvas.getContext?.('webgl2');
    if (gl) {
      try {
        webglCompositor = createWebGL2BlurCompositor(gl, outputCanvas.width, outputCanvas.height);
        useWebGL2 = true;
      } catch {
        disposeWebGLCompositor();
        if (reusedWarmCanvas) {
          evictWarmSegmenterCache();
        }
        // outputCanvas already bound to webgl2; replace with a fresh canvas for 2D fallback.
        if (!initCanvas2DPipeline({ replaceOutputCanvas: true })) {
          stop();
          throw new Error('webcam_blur_canvas_unsupported');
        }
      }
    } else if (!initCanvas2DPipeline()) {
      stop();
      throw new Error('webcam_blur_canvas_unsupported');
    }

    if (isWebcamBackgroundPreset(activeBlurMode) && !ensurePresetCanvas()) {
      stop();
      throw new Error('webcam_blur_canvas_unsupported');
    }

    sourceVideo = doc.createElement('video');
    sourceVideo.muted = true;
    sourceVideo.autoplay = true;
    sourceVideo.playsInline = true;
    sourceVideo.srcObject = rawStream;

    const videoReadyPromise = (async () => {
      try {
        await sourceVideo.play?.();
      } catch {
        // Headless/mock video elements may reject play() while still producing frames.
      }
      if (stopped) {
        throw new Error('webcam_blur_cancelled');
      }
      await waitForVideoReady(sourceVideo, 4000, (cancelFn) => {
        cancelVideoWait = cancelFn;
      });
    })();

    const segmenterOptions = {
      assetBaseUrl: TASKS_VISION_ASSET_BASE,
      doc,
      win,
    };
    if (useWebGL2) {
      segmenterOptions.canvas = outputCanvas;
    }

    const leaseWarmCache = useWarmCache && !warmCache.inUse;
    if (leaseWarmCache) {
      warmCache.inUse = true;
      usingWarmSegmenter = true;
      clearWarmIdleTimer();
    }

    let startupAborted = false;
    let resolvedSegmenter = null;
    const segmenterPromise = (
      leaseWarmCache
        ? warmWebcamBlurSegmenter(segmenterOptions)
        : Promise.resolve().then(() => createSegmenter(segmenterOptions))
    ).then((seg) => {
      if (startupAborted || stopped) {
        if (!leaseWarmCache) {
          closeSegmenterSafely(seg);
        }
        return null;
      }
      resolvedSegmenter = seg;
      return seg;
    });

    try {
      const [, seg] = await Promise.all([videoReadyPromise, segmenterPromise]);
      cancelVideoWait = null;
      resolvedSegmenter = seg;
    } catch (err) {
      startupAborted = true;
      cancelVideoWait = null;
      void videoReadyPromise.catch(() => {});
      void segmenterPromise.catch(() => {});
      if (resolvedSegmenter && !leaseWarmCache) {
        closeSegmenterSafely(resolvedSegmenter);
      }
      resolvedSegmenter = null;
      if (stopped) {
        throw new Error('webcam_blur_cancelled');
      }
      stop();
      throw err;
    }

    if (stopped) {
      if (resolvedSegmenter && !leaseWarmCache) {
        closeSegmenterSafely(resolvedSegmenter);
      }
      throw new Error('webcam_blur_cancelled');
    }

    segmenter = resolvedSegmenter;
    if (!segmenter || typeof segmenter.segmentForVideo !== 'function') {
      stop({ invalidateCache: leaseWarmCache });
      throw new Error('webcam_blur_invalid_segmenter');
    }

    const firstFramePromise = new Promise((resolve, reject) => {
      firstFrameResolve = resolve;
      firstFrameReject = reject;
    });
    const initTimer = setTimeoutFn(() => {
      rejectFirstFrame(new Error('webcam_blur_init_timeout'));
    }, INIT_TIMEOUT_MS);

    try {
      // Run the first segmentation pass and wait for the composited frame before exposing outputStream
      // so zero raw-room frames leak to previews or WebRTC peers.
      const initialNowMs = getNow();
      lastFrameStartMs = initialNowMs;
      const initialVideoTime = readVideoCurrentTime(sourceVideo);
      if (initialVideoTime !== null) {
        lastSegmentedVideoTime = initialVideoTime;
      }
      await runSegmentationPass(initialNowMs);
      await firstFramePromise;
      clearTimeoutFn(initTimer);
    } catch (err) {
      clearTimeoutFn(initTimer);
      stop({ invalidateCache: true });
      throw err;
    }

    if (stopped) {
      throw new Error('webcam_blur_cancelled');
    }

    const fps = Math.max(1, Number(activeProfile.frameRate) || 24);
    outputStream = outputCanvas.captureStream(fps);
    scheduleNextFrame();
    return outputStream;
  }

  function setBlurMode(nextMode) {
    const normalized = normalizeWebcamBlurMode(nextMode);
    if (normalized === 'off') return activeBlurMode;
    activeBlurMode = normalized;
    if (isWebcamBackgroundPreset(activeBlurMode) && outputCanvas) {
      ensurePresetCanvas();
    }
    return activeBlurMode;
  }

  function setProfile(nextProfile) {
    if (!nextProfile || typeof nextProfile !== 'object') return;
    activeProfile = {
      ...activeProfile,
      ...nextProfile,
    };
    applyCanvasDimensions();
  }

  function stop({ invalidateCache = false } = {}) {
    if (stopped) return;
    stopped = true;
    if (cancelVideoWait) {
      const cancel = cancelVideoWait;
      cancelVideoWait = null;
      cancel();
    }
    clearScheduledCallbacks();
    detachCanvasContextLostListener();
    if (webglWinListenerTarget && webglContextLostHandler) {
      webglWinListenerTarget.removeEventListener?.(
        'webglcontextlost',
        webglContextLostHandler,
        true,
      );
      webglWinListenerTarget = null;
    }
    webglContextLostHandler = null;
    disposeWebGLCompositor();
    if (outputStream) {
      stopWebcamStream(outputStream);
      outputStream = null;
    }
    if (sourceVideo) {
      try {
        sourceVideo.pause?.();
        sourceVideo.srcObject = null;
      } catch {
        // Ignore cleanup errors.
      }
      sourceVideo = null;
    }
    if (usingWarmSegmenter) {
      usingWarmSegmenter = false;
      segmenter = null;
      if (invalidateCache) {
        evictWarmSegmenterCache();
      } else {
        warmCache.inUse = false;
        scheduleWarmIdleEviction();
      }
    } else if (segmenter) {
      const toClose = segmenter;
      segmenter = null;
      closeSegmenterSafely(toClose);
    }
    outputCanvas = null;
    outputCtx = null;
    blurCanvas = null;
    blurCtx = null;
    presetCanvas = null;
    presetCtx = null;
    renderedPresetId = null;
    renderedPresetWidth = 0;
    renderedPresetHeight = 0;
    presetVersion = 0;
    maskCanvas = null;
    maskCtx = null;
    maskImageData = null;
  }

  return {
    start,
    stop,
    setBlurMode,
    setProfile,
    get blurMode() {
      return activeBlurMode;
    },
    get profile() {
      return { ...activeProfile };
    },
    get outputStream() {
      return outputStream;
    },
    get stopped() {
      return stopped;
    },
  };
}
