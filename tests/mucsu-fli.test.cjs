const assert = require('node:assert/strict');
const test = require('node:test');
const { TextEncoder } = require('node:util');
const { palette, bands, createContext, image, setPixel } = require('./fixtures/sprite-images.cjs');

const context = createContext([
  'fli.js', 'afli-export.js', 'afli-sprite-export.js', 'mucsu-fli.js', 'mucsu-fli-export.js'
]);
context.TextEncoder = TextEncoder;
const { optimizeMucsuFliImage, encodeMucsuFliLayers } = context;

function readStoredEntries(bytes) {
  const zip = Buffer.from(bytes);
  const files = new Map();
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    assert.equal(zip.readUInt16LE(offset + 8), 0);
    const length = zip.readUInt32LE(offset + 18);
    const nameStart = offset + 30;
    const nameEnd = nameStart + zip.readUInt16LE(offset + 26);
    const start = nameEnd + zip.readUInt16LE(offset + 28);
    files.set(zip.toString('utf8', nameStart, nameEnd), zip.subarray(start, start + length));
    offset = start + length;
  }
  return files;
}

test('exports an independently compositable MUCSU-FLI Super frame with hires ink and multicolor underlay', () => {
  const source = image(palette[1].rgb);
  const expected = image();
  const laneColors = [[2, 4], [5, 6], [8, 9], [10, 11], [12, 13], [14, 15]];
  const pairs = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  for (let y = 0; y < 200; y += 1) {
    const ink = y % 2;
    for (let x = 24; x < 320; x += 1) {
      const lane = Math.floor((x - 24) / 48);
      let color;
      if (x >= 312) {
        color = x % 2 ? ink : 14;
      } else {
        const bases = [3, 7, ...laneColors[lane]];
        const strip = Math.floor((x - 24) / 8);
        const pair = pairs[(strip + y) % pairs.length];
        const texel = Math.floor((x % 8) / 4);
        color = (x + y) % 4 === 1 ? ink : bases[pair[texel]];
      }
      setPixel(source, x, y, palette[color].rgb);
      setPixel(expected, x, y, palette[color].rgb);
    }
  }

  const result = optimizeMucsuFliImage(source, palette, bands);
  const files = readStoredEntries(encodeMucsuFliLayers(result, palette));
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  const bitmapFile = files.get(manifest.files.afli);
  const spriteFile = files.get(manifest.files.spriteData);
  const { spriteRect, expandedSpriteWidth, spriteTexelWidth } = manifest.layout;
  const { bytesPerRow, bytesPerSpriteRow } = manifest.spriteRaster;
  assert.deepEqual(spriteRect, { x: 24, y: 0, width: 288, height: 200 });
  assert.equal(expandedSpriteWidth, 48);
  assert.equal(spriteTexelWidth, 4);
  assert.equal(spriteFile.length, 3600);

  const decoded = image();
  const lanePalettes = manifest.colors.individual.map(color => [null, manifest.colors.shared[0], color, manifest.colors.shared[1]]);
  const opaqueCodes = Array.from({ length: 6 }, () => new Set());
  let opaqueSpriteUnderInk = false;
  for (let y = 0; y < 200; y += 1) {
    for (let x = 0; x < 320; x += 1) {
      const row = y % 8;
      const tile = Math.floor(y / 8) * 40 + Math.floor(x / 8);
      const hasInk = bitmapFile[0x2002 + tile * 8 + row] & (0x80 >> (x % 8));
      const attributes = bitmapFile[2 + row * 1024 + tile];
      let color = hasInk ? attributes >> 4 : attributes & 15;
      if (x >= spriteRect.x && x < spriteRect.x + spriteRect.width) {
        const offset = x - spriteRect.x;
        const lane = Math.floor(offset / expandedSpriteWidth);
        const texel = Math.floor((offset % expandedSpriteWidth) / spriteTexelWidth);
        const byte = spriteFile[y * bytesPerRow + lane * bytesPerSpriteRow + Math.floor(texel / 4)];
        const code = (byte >> (6 - 2 * (texel % 4))) & 3;
        if (code && hasInk) opaqueSpriteUnderInk = true;
        if (code && !hasInk) {
          color = lanePalettes[lane][code];
          opaqueCodes[lane].add(code);
        }
      }
      setPixel(decoded, x, y, palette[color].rgb);
    }
  }
  assert.ok(opaqueSpriteUnderInk, 'hires ink must mask a sprite texel on this fixture');
  assert.ok(opaqueCodes.every(codes => codes.size === 3), 'the fixture exercises all opaque codes in all six lanes');
  assert.deepEqual(result.pixels.data, decoded.data, 'export recreates the preview');
  assert.deepEqual(decoded.data, expected.data, 'the representable source retains three colors per strip and one-dot ink');
});

test('retains a single rare accent when the frame fits the sprite palettes exactly', () => {
  const source = image();
  for (let y = 0; y < 200; y += 1) {
    for (let x = 24; x < 312; x += 1) {
      const base = x % 8 < 4 ? 2 : 3;
      const accent = y === 0 && x < 32 ? 8 : 0;
      const color = x % 4 === 1 ? 0 : base + accent;
      setPixel(source, x, y, palette[color].rgb);
    }
  }

  const result = optimizeMucsuFliImage(source, palette, bands);
  const accent = data => data.subarray(24 * 4, 32 * 4);
  assert.deepEqual(accent(result.pixels.data), accent(source.data), 'the single accented strip retains its exact colors');
  assert.deepEqual(result.pixels.data, source.data, 'the accent fits alongside the rest of the picture');
});
