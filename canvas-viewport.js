/** Navigate the display without changing the source image or its native pixels. */
function createC64CanvasViewport({ stage, screen, canvas, controls, onNavigate }) {
  const scaleLabel = controls.querySelector('#view-scale');
  const zoomIn = controls.querySelector('#zoom-in');
  const zoomOut = controls.querySelector('#zoom-out');
  const fitButton = controls.querySelector('#zoom-fit');
  const actualButton = controls.querySelector('#zoom-actual');
  const handButton = controls.querySelector('#zoom-hand');
  const levels = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32];
  const workspace = stage.closest('.preview-workspace');
  const panel = stage.closest('.preview-panel');
  const document = stage.ownerDocument;
  const window = document.defaultView;
  const clamp = (value, limit) => Math.min(limit, Math.max(-limit, value));
  const panLimit = (content, visible) => Math.abs(content - visible) / 2 + Math.min(32, content / 2, visible / 2);
  const center = bounds => ({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
  const canvasReady = () => !canvas.hidden;

  let zoom = null;
  let transformScale = 1;
  let panX = 0;
  let panY = 0;
  let hand = false;
  let space = false;
  let drag = null;
  let wheelDelta = 0;
  let lastWheelTime = -Infinity;

  function readViewport() {
    const bounds = screen.getBoundingClientRect();
    const fittedWidth = bounds.width / transformScale;
    const fittedHeight = bounds.height / transformScale;
    const fitScale = fittedWidth / Number(screen.dataset.displayWidth || 320);
    return { bounds, fittedWidth, fittedHeight, fitScale, actualScale: zoom ?? fitScale };
  }

  function updatePanState() {
    handButton.setAttribute('aria-pressed', String(hand));
    stage.dataset.panReady = String(canvasReady() && (space || hand));
    stage.dataset.panning = String(Boolean(drag));
  }

  function render() {
    const ready = canvasReady();
    if (!ready) {
      zoom = null;
      panX = 0;
      panY = 0;
      hand = false;
    }
    const { fittedWidth, fittedHeight, fitScale, actualScale } = readViewport();
    transformScale = fitScale ? actualScale / fitScale : 1;
    const width = fittedWidth * transformScale;
    const height = fittedHeight * transformScale;
    const stageBounds = stage.getBoundingClientRect();
    panX = clamp(panX, panLimit(width, stageBounds.width));
    panY = clamp(panY, panLimit(height, stageBounds.height));
    screen.style.setProperty('--viewport-scale', transformScale);
    screen.style.setProperty('--viewport-x', panX + 'px');
    screen.style.setProperty('--viewport-y', panY + 'px');
    stage.dataset.pixelGrid = String(ready && actualScale >= 6);
    scaleLabel.textContent = ready ? Math.round(actualScale * 100) + '%' : 'Fit';
    zoomOut.disabled = !ready || actualScale <= levels[0];
    zoomIn.disabled = !ready || actualScale >= levels.at(-1);
    fitButton.disabled = actualButton.disabled = handButton.disabled = !ready;
    fitButton.setAttribute('aria-pressed', String(zoom === null));
    actualButton.setAttribute('aria-pressed', String(zoom === 1));
    updatePanState();
  }

  function changeZoom(next, anchor = center(stage.getBoundingClientRect())) {
    if (!canvasReady()) return;
    if (zoom === next && (next !== null || (!panX && !panY))) return;
    onNavigate?.();
    const { bounds, actualScale } = readViewport();
    if (next === null || !actualScale) {
      panX = 0;
      panY = 0;
    } else {
      const midpoint = center(bounds);
      const shift = 1 - next / actualScale;
      panX += (anchor.x - midpoint.x) * shift;
      panY += (anchor.y - midpoint.y) * shift;
    }
    zoom = next;
    render();
  }

  function zoomStep(direction, anchor) {
    const { actualScale } = readViewport();
    const next = direction > 0
      ? levels.find(level => level > actualScale + 0.001)
      : levels.findLast(level => level < actualScale - 0.001);
    if (next !== undefined) changeZoom(next, anchor);
  }

  zoomIn.addEventListener('click', () => zoomStep(1));
  zoomOut.addEventListener('click', () => zoomStep(-1));
  fitButton.addEventListener('click', () => changeZoom(null));
  actualButton.addEventListener('click', () => changeZoom(1));
  handButton.addEventListener('click', () => {
    hand = !hand;
    if (hand) onNavigate?.();
    updatePanState();
  });

  stage.addEventListener('wheel', event => {
    if (!canvasReady()) return;
    event.preventDefault();
    if (!event.deltaY || drag) return;
    const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
    const delta = event.deltaY * multiplier;
    if (event.timeStamp - lastWheelTime > 200 || Math.sign(delta) !== Math.sign(wheelDelta)) wheelDelta = 0;
    lastWheelTime = event.timeStamp;
    wheelDelta += delta;
    if (Math.abs(wheelDelta) >= 32) {
      zoomStep(-Math.sign(wheelDelta), { x: event.clientX, y: event.clientY });
      wheelDelta = 0;
    }
  }, { passive: false });

  stage.addEventListener('pointerdown', event => {
    if (!canvasReady() || event.target.closest('button, input, select, a') || event.isPrimary === false) return;
    if (event.button !== 0 && event.button !== 1) return;
    stage.focus({ preventScroll: true });
    if (event.button !== 1 && !hand && !space) return;
    event.preventDefault();
    event.stopPropagation();
    if (drag) return;
    onNavigate?.();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    stage.setPointerCapture(event.pointerId);
    updatePanState();
  }, true);

  stage.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!dx && !dy) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    zoom ??= readViewport().actualScale;
    panX += dx;
    panY += dy;
    render();
  });

  function endPan(event) {
    if (!drag || (event && drag.id !== event.pointerId)) return;
    const id = drag.id;
    drag = null;
    if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
    updatePanState();
  }

  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(event, endPan);
  }
  stage.addEventListener('auxclick', event => {
    if (canvasReady() && event.button === 1) event.preventDefault();
  });

  document.addEventListener('keydown', event => {
    const target = event.target;
    if (!canvasReady() || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const fromDrawingSwatch = event.code === 'Space' && stage.matches(':hover') &&
      target.matches?.('input[type="radio"][name="drawing-color"]');
    if (!fromDrawingSwatch && ((!workspace.contains(target) && target !== panel) ||
        target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) return;
    if (event.code === 'Space' && !target.closest('button, a, summary')) {
      space = true;
      updatePanState();
    } else if (event.key === '+' || event.key === '=') zoomStep(1);
    else if (event.key === '-') zoomStep(-1);
    else if (event.key === '0') changeZoom(null);
    else if (event.key === '1') changeZoom(1);
    else if (event.key === 'Escape' && hand) handButton.click();
    else return;
    event.preventDefault();
  });

  function releaseSpace() {
    space = false;
    updatePanState();
  }

  document.addEventListener('keyup', event => {
    if (space && event.code === 'Space') releaseSpace();
  });
  window.addEventListener('blur', () => {
    releaseSpace();
    endPan();
  });

  const resizeObserver = new ResizeObserver(render);
  resizeObserver.observe(stage);
  resizeObserver.observe(screen);
  const changes = new MutationObserver(render);
  changes.observe(screen, { attributes: true, attributeFilter: ['data-display-width'] });
  changes.observe(canvas, { attributes: true, attributeFilter: ['hidden'] });
  stage.tabIndex = 0;
  render();
}
