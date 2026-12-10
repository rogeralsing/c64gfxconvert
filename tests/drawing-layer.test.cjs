const assert = require('node:assert/strict');
const test = require('node:test');
const { createContext } = require('./fixtures/sprite-images.cjs');

const runtime = createContext(['ifli.js', 'talent-palette.js', 'talent-neighbors.js',
  'talent-mapping.js', 'palettes.js', 'drawing-layer.js', 'layers.js']);
runtime.structuredClone = structuredClone;
const { createC64Drawing, createC64LayerStack, createC64PaletteState, getC64DrawingColorCode, renderC64Drawing } = runtime;

function pixel(image, x, y = 0) {
  const offset = (y * image.width + x) * 4;
  return Array.from(image.data.subarray(offset, offset + 4));
}

test('painted virtual colors resolve on the active bitmap grid alongside transparent and native pixels', () => {
  const { palette, virtualPalettes } = createC64PaletteState('peptoette-a');
  const drawing = createC64Drawing();
  const pair = virtualPalettes.computed.find(color => color.colorIndices.join('-') === '0-6');
  const tile = virtualPalettes.talent.find(color => color.patternWidth && color.colorIndices.includes(9));
  drawing.pixels[0] = getC64DrawingColorCode(2);
  drawing.pixels[3] = getC64DrawingColorCode(pair.index, 'computed');
  drawing.pixels[6] = getC64DrawingColorCode(tile.index, 'talent');
  drawing.pixels[8] = getC64DrawingColorCode(0);
  const options = { palette, virtualPalettes, leftInset: 2 };
  const wide = renderC64Drawing(drawing, { ...options, width: 160 });
  assert.deepEqual(pixel(wide.source, 0), [0, 0, 0, 0], 'the reserved canvas area stays transparent');
  assert.deepEqual(pixel(wide.source, 2), Array.from(Uint8ClampedArray.from([...pair.rgb, 255])));
  assert.deepEqual(pixel(wide.target, 2), [...palette[6].rgb, 255], 'odd logical checker column uses blue');
  assert.deepEqual(pixel(wide.target, 3), [...palette[6].rgb, 255], 'one multicolor pixel fills both halves');
  assert.deepEqual(pixel(wide.target, 4), [0, 0, 0, 0], 'unpainted pixels stay transparent');
  assert.deepEqual(pixel(wide.target, 6), [...palette[9].rgb, 255], 'the Talent tile uses its stored pattern at logical X=3');
  assert.deepEqual(pixel(wide.target, 8), [0, 0, 0, 255], 'painted black stays opaque');
  const hires = renderC64Drawing(drawing, { ...options, width: 320 });
  assert.deepEqual(pixel(hires.target, 2), [0, 0, 0, 0], 'a hires stroke stays one pixel wide');
  assert.deepEqual(pixel(hires.target, 3), [...palette[6].rgb, 255]);
  assert.deepEqual(pixel(hires.target, 6), [0, 0, 0, 255], 'the Talent tile now repeats at physical X=6');
  assert.deepEqual(pixel(hires.target, 9), [0, 0, 0, 0]);
});

test('drawing layer copies and project replacements preserve independent editable pixels and opacity', () => {
  const stack = createC64LayerStack({ values: { brightness: 0 } });
  const original = stack.add({ type: 'drawing', opacity: 0.4 });
  assert.equal(original.drawing.pixels[0], 0);
  assert.equal(original.settings, null);
  assert.equal(stack.updateSettings({ values: { brightness: 25 } }), false);
  original.drawing.pattern = 'lines';
  original.drawing.pixels[0] = getC64DrawingColorCode(2);
  const duplicate = stack.duplicate();
  assert.equal(duplicate.opacity, 0.4);
  assert.equal(duplicate.drawing.pattern, 'lines');
  assert.equal(duplicate.drawing.pixels[0], getC64DrawingColorCode(2));
  duplicate.drawing.pixels[0] = 0;
  duplicate.drawing.pattern = 'checkers';
  assert.equal(original.drawing.pixels[0], getC64DrawingColorCode(2));
  assert.equal(original.drawing.pattern, 'lines');
  stack.replace([original], 0);
  const restored = stack.active();
  assert.equal(restored.drawing.pixels[0], getC64DrawingColorCode(2));
  original.drawing.pixels[0] = 0;
  assert.equal(restored.drawing.pixels[0], getC64DrawingColorCode(2));
});
