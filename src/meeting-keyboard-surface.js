const DEFAULT_COARSE_STEP = 0.05;
const DEFAULT_FINE_STEP = 0.01;
const DEFAULT_PRECISION = 10_000;

function clampUnit(value) {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

function roundNormalized(value, precision = DEFAULT_PRECISION) {
  return Math.round(clampUnit(value) * precision) / precision;
}

function resolveFlag(flagOrFn, event) {
  return typeof flagOrFn === 'function' ? Boolean(flagOrFn(event)) : Boolean(flagOrFn);
}

/**
 * Shared 2D keyboard cursor controller for spatial surfaces (slide laser pointer,
 * shared whiteboard canvas, and whiteboard minimap). Tracks normalized coordinates
 * in [0, 1], supports Arrow coarse steps (0.05), Shift+Arrow fine steps (0.01),
 * Home center reset (0.5, 0.5), optional Space/Enter action and Escape cancel/exit
 * keys, and an optional pan mode (`panMode` + `onPan`) that emits unclamped step
 * deltas (`dx`, `dy`, `fine`, `isHome`) for infinite-canvas panning.
 *
 * Only calls preventDefault/stopPropagation on handled keys and never intercepts
 * Tab or modifier shortcuts (Ctrl/Meta/Alt), preserving WCAG 2.2 SC 2.1.2.
 */
export function createKeyboard2DSurfaceController({
  initialX = 0.5,
  initialY = 0.5,
  coarseStep = DEFAULT_COARSE_STEP,
  fineStep = DEFAULT_FINE_STEP,
  panCoarseStep = coarseStep,
  panFineStep = fineStep,
  precision = DEFAULT_PRECISION,
  isEnabled = () => true,
  panMode = false,
  allowActionKey = false,
  allowEscapeKey = false,
  onMove = null,
  onPan = null,
  onAction = null,
  onEscape = null,
} = {}) {
  const startX = roundNormalized(initialX, precision);
  const startY = roundNormalized(initialY, precision);
  let x = startX;
  let y = startY;

  function getPosition() {
    return { x, y };
  }

  function setPosition(nextX, nextY) {
    x = roundNormalized(nextX, precision);
    y = roundNormalized(nextY, precision);
    return { x, y };
  }

  function reset() {
    x = startX;
    y = startY;
    return { x, y };
  }

  function handleKeyDown(event) {
    if (!event || typeof event.key !== 'string') {
      return { handled: false, action: null, x, y };
    }
    if (event.key === 'Tab' || event.ctrlKey || event.metaKey || event.altKey) {
      return { handled: false, action: null, x, y };
    }
    if (!resolveFlag(isEnabled, event)) {
      return { handled: false, action: null, x, y };
    }

    const key = event.key;
    const fine = Boolean(event.shiftKey);
    const isPanActive = resolveFlag(panMode, event);
    const step = isPanActive ? (fine ? panFineStep : panCoarseStep) : fine ? fineStep : coarseStep;

    let dx = 0;
    let dy = 0;
    let isMove = false;
    let isHome = false;

    if (key === 'ArrowLeft') {
      dx = -step;
      isMove = true;
    } else if (key === 'ArrowRight') {
      dx = step;
      isMove = true;
    } else if (key === 'ArrowUp') {
      dy = -step;
      isMove = true;
    } else if (key === 'ArrowDown') {
      dy = step;
      isMove = true;
    } else if (key === 'Home') {
      isMove = true;
      isHome = true;
    }

    if (isMove) {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (isPanActive) {
        onPan?.({ dx, dy, key, fine, isHome, event });
        return { handled: true, action: 'pan', dx, dy, fine, isHome, x, y };
      }
      const prevX = x;
      const prevY = y;
      if (isHome) {
        x = startX;
        y = startY;
      } else {
        x = roundNormalized(x + dx, precision);
        y = roundNormalized(y + dy, precision);
      }
      const moved = x !== prevX || y !== prevY;
      onMove?.({ x, y, dx: x - prevX, dy: y - prevY, key, fine, isHome, moved, event });
      return { handled: true, action: 'move', x, y, moved };
    }

    if ((key === ' ' || key === 'Enter') && resolveFlag(allowActionKey, event)) {
      event.preventDefault?.();
      event.stopPropagation?.();
      onAction?.({ x, y, key, event });
      return { handled: true, action: 'action', x, y };
    }

    if (key === 'Escape' && resolveFlag(allowEscapeKey, event)) {
      event.preventDefault?.();
      event.stopPropagation?.();
      onEscape?.({ x, y, key, event });
      return { handled: true, action: 'escape', x, y };
    }

    return { handled: false, action: null, x, y };
  }

  return {
    getPosition,
    setPosition,
    reset,
    handleKeyDown,
  };
}
