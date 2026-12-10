const C64_DRAWING_WIDTH = 320;
const C64_DRAWING_HEIGHT = 200;

/** Retain the selected palette entry even if the document switches virtual catalogs. */
function getC64DrawingColorCode(index, virtualColorMode) {
  const maximum = virtualColorMode === undefined ? 15 : 254;
  if (!Number.isInteger(index) || index < 0 || index > maximum) throw new RangeError('Invalid drawing color index.');
  switch (virtualColorMode) {
    case undefined: return index + 1;
    case 'computed': return index + 17;
    case 'talent': return index + 273;
    default: throw new Error('Unknown drawing virtual color mode.');
  }
}

function createC64Drawing({ pattern = 'checkers', pixels } = {}) {
  return { pattern, pixels: pixels ? Uint16Array.from(pixels) : new Uint16Array(C64_DRAWING_WIDTH * C64_DRAWING_HEIGHT) };
}

/** Render the selected RGB colors and their hardware patterns on the active bitmap grid. */
function renderC64Drawing(drawing, { width, palette, virtualPalettes, leftInset = 0 }) {
  if (width !== 160 && width !== C64_DRAWING_WIDTH) throw new RangeError('Drawing width must be 160 or 320.');
  const scale = C64_DRAWING_WIDTH / width;
  const source = new ImageData(width, C64_DRAWING_HEIGHT);
  const colors = new Map(palette.map(color => [getC64DrawingColorCode(color.index), { color }]));
  for (const [mode, catalog] of Object.entries(virtualPalettes)) {
    for (const color of catalog) colors.set(getC64DrawingColorCode(color.index, mode), { color, mode });
  }

  const virtualIndicesByMode = new Map();
  const firstColumn = Math.ceil(leftInset / scale);
  for (let y = 0; y < C64_DRAWING_HEIGHT; y += 1) {
    for (let x = firstColumn; x < width; x += 1) {
      const physical = y * C64_DRAWING_WIDTH + x * scale;
      // In wide modes an existing hires mark in either half still covers the logical pixel.
      const code = drawing.pixels[physical] || (scale === 2 ? drawing.pixels[physical + 1] : 0);
      if (!code) continue;
      const entry = colors.get(code);
      if (!entry) throw new Error('Unknown drawing color.');
      const { color, mode } = entry;
      const pixel = y * width + x;
      source.data.set(color.rgb, pixel * 4);
      source.data[pixel * 4 + 3] = 255;
      if (mode) {
        if (!virtualIndicesByMode.has(mode)) virtualIndicesByMode.set(mode, new Uint8Array(width * C64_DRAWING_HEIGHT).fill(255));
        virtualIndicesByMode.get(mode)[pixel] = color.index;
      }
    }
  }

  let target = source;
  for (const [mode, virtualIndices] of virtualIndicesByMode) {
    target = resolveVirtualPaletteColors({ pixels: target, virtualIndices }, virtualPalettes[mode], palette, drawing.pattern);
  }
  if (scale === 1) return { source, target };
  const expandedSource = expandC64DrawingPixels(source);
  return { source: expandedSource, target: source === target ? expandedSource : expandC64DrawingPixels(target) };
}

function expandC64DrawingPixels(pixels) {
  const expanded = new ImageData(C64_DRAWING_WIDTH, C64_DRAWING_HEIGHT);
  for (let offset = 0; offset < pixels.data.length; offset += 4) {
    for (let channel = 0; channel < 4; channel += 1) {
      expanded.data[offset * 2 + channel] = pixels.data[offset + channel];
      expanded.data[offset * 2 + 4 + channel] = pixels.data[offset + channel];
    }
  }
  return expanded;
}
