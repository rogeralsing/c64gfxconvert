/** Paint the active drawing layer in the document’s native bitmap grid. */
function createC64DrawingTools({ root, canvas, stack, palette, getVirtualPalette,
  getVirtualColorMode, getGeometry, onChange, onStrokeEnd, onPatternChange }) {
  root.innerHTML = `
    <summary><h2>Drawing</h2><span id="drawing-resolution"></span></summary>
    <div class="panel-body drawing-controls">
      <div class="drawing-tools" role="group" aria-label="Drawing tools">
        <button id="drawing-pencil" type="button" aria-pressed="true">Pencil</button>
        <button id="drawing-eraser" type="button" aria-pressed="false">Eraser</button>
      </div>
      <fieldset class="background-control">
        <legend>C64 palette</legend>
        <div id="drawing-native-palette" class="palette-swatches"></div>
      </fieldset>
      <details class="drawing-virtual-colors">
        <summary>Virtual colors</summary>
        <div id="drawing-virtual-palette" class="palette-swatches" role="group" aria-label="Virtual paint colors"></div>
        <div class="control-label"><label for="drawing-pattern">Virtual pattern</label></div>
        <select id="drawing-pattern" class="mode-select">
          <option value="checkers">Checkers</option>
          <option value="lines">Lines</option>
        </select>
      </details>
    </div>`;
  const pencil = root.querySelector('#drawing-pencil');
  const eraser = root.querySelector('#drawing-eraser');
  const pattern = root.querySelector('#drawing-pattern');
  const resolution = root.querySelector('#drawing-resolution');
  const virtualSwatches = root.querySelector('#drawing-virtual-palette');
  let nativeIndex = 1;
  let brush = getC64DrawingColorCode(nativeIndex);
  let erasing = false;
  let stroke = null;
  let paletteKey;
  let paletteMode;

  function setEraser(enabled) {
    erasing = enabled;
    pencil.setAttribute('aria-pressed', String(!enabled));
    eraser.setAttribute('aria-pressed', String(enabled));
  }

  function chooseColor(code) {
    brush = code;
    setEraser(false);
  }

  const nativePicker = C64ConverterControls.createPalettePicker({
    container: root.querySelector('#drawing-native-palette'), name: 'drawing-color', palette, value: nativeIndex,
    onChange(color) {
      nativeIndex = color.index;
      chooseColor(getC64DrawingColorCode(nativeIndex));
    }
  });
  pencil.addEventListener('click', () => setEraser(false));
  eraser.addEventListener('click', () => setEraser(true));
  root.addEventListener('click', event => {
    if (event.target.name === 'drawing-color') setEraser(false);
  });
  pattern.addEventListener('change', () => {
    const layer = stack.active();
    if (layer.type === 'drawing') onPatternChange(layer, pattern.value);
  });

  function refreshPalette() {
    const mode = getVirtualColorMode();
    const key = `${mode}:${palette.map(color => color.hex).join(',')}`;
    if (key === paletteKey) return;
    nativePicker.refreshPalette();
    const nativeBrush = getC64DrawingColorCode(nativeIndex);
    if (paletteMode && paletteMode !== mode && brush !== nativeBrush) {
      brush = nativeBrush;
      nativePicker.setValue(nativeIndex);
    }
    paletteKey = key;
    paletteMode = mode;
    const virtual = getVirtualPalette().filter(color => color.colorIndices.some(index => index !== color.colorIndices[0]))
      .sort((a, b) => a.lightness - b.lightness || a.index - b.index)
      .map(color => {
        const names = [...new Set(color.colorIndices)].map(index => palette[index].name).join(' + ');
        const name = color.patternWidth ? `${names}, ${color.patternWidth}×${color.colorIndices.length / color.patternWidth} pattern` : names;
        return { index: getC64DrawingColorCode(color.index, mode), name: `${name} (${color.hex})`, hex: color.hex };
      });
    virtualSwatches.replaceChildren();
    C64ConverterControls.createPalettePicker({ container: virtualSwatches, name: 'drawing-color', palette: virtual,
      value: brush, onChange: color => chooseColor(color.index) });
  }

  function cellAt(event, geometry) {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    const physicalX = (event.clientX - bounds.left) * geometry.displayWidth / bounds.width - geometry.coreX;
    const y = Math.floor((event.clientY - bounds.top) * geometry.displayHeight / bounds.height - geometry.coreY);
    if (physicalX < geometry.leftInset || physicalX >= C64_DRAWING_WIDTH || y < 0 || y >= C64_DRAWING_HEIGHT) return null;
    return { x: Math.floor(physicalX * geometry.width / C64_DRAWING_WIDTH), y };
  }

  function finish(event) {
    if (!stroke || (event && stroke.pointerId !== event.pointerId)) return;
    const { pointerId, layer, changed } = stroke;
    stroke = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    if (changed) onStrokeEnd?.(layer);
  }

  function paint(cell) {
    const { layer, lastCell = cell, value, geometry } = stroke;
    const pixels = layer.drawing.pixels;
    const pixelWidth = C64_DRAWING_WIDTH / geometry.width;
    let { x, y } = lastCell;
    const dx = Math.abs(cell.x - x);
    const dy = -Math.abs(cell.y - y);
    const stepX = x < cell.x ? 1 : -1;
    const stepY = y < cell.y ? 1 : -1;
    let error = dx + dy;
    let changed = false;
    while (true) {
      const start = y * C64_DRAWING_WIDTH + x * pixelWidth;
      for (let offset = 0; offset < pixelWidth; offset += 1) {
        const index = start + offset;
        if (pixels[index] === value) continue;
        pixels[index] = value;
        changed = true;
      }
      if (x === cell.x && y === cell.y) break;
      const twiceError = 2 * error;
      if (twiceError >= dy) { error += dy; x += stepX; }
      if (twiceError <= dx) { error += dx; y += stepY; }
    }
    stroke.lastCell = cell;
    if (changed) {
      stroke.changed = true;
      onChange(layer);
    }
  }

  canvas.addEventListener('pointerdown', event => {
    const layer = stack.active();
    if (layer.type !== 'drawing' || !layer.visible || event.button !== 0 || event.isPrimary === false || stroke) return;
    const geometry = getGeometry();
    const cell = geometry && cellAt(event, geometry);
    if (!cell) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    canvas.setPointerCapture(event.pointerId);
    stroke = { layer, pointerId: event.pointerId, value: erasing ? 0 : brush, geometry };
    paint(cell);
  });
  function move(event) {
    if (!stroke || event.pointerId !== stroke.pointerId) return;
    const geometry = getGeometry();
    if (stack.active() !== stroke.layer || !stroke.layer.visible || !geometry ||
        Object.keys(stroke.geometry).some(key => stroke.geometry[key] !== geometry[key])) {
      finish(event);
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const cell = cellAt(event, geometry);
    if (cell) paint(cell);
    else delete stroke.lastCell;
  }
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', event => {
    move(event);
    finish(event);
  });
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('lostpointercapture', finish);

  function render() {
    const layer = stack.active();
    const geometry = layer.type === 'drawing' ? getGeometry() : null;
    canvas.classList.toggle('is-drawing-enabled', Boolean(geometry && layer.visible));
    if (stroke && (!geometry || !layer.visible || layer !== stroke.layer)) finish();
    if (layer.type !== 'drawing') return;
    pattern.value = layer.drawing.pattern;
    resolution.textContent = geometry ? `${geometry.width} × ${C64_DRAWING_HEIGHT}` : '';
    refreshPalette();
  }
  return { render, finish };
}
