/** Export the fitted AFLI bitmap and packed multicolor sprite raster. */
function encodeMucsuFliLayers(result, palette) {
  const { spriteData, sharedColors, spriteColors } = result ?? {};
  if (!ArrayBuffer.isView(spriteData) || spriteData.BYTES_PER_ELEMENT !== 1 || spriteData.length !== 3600) {
    throw new Error('MUCSU-FLI Super export requires 3,600 packed sprite bytes.');
  }
  const isPaletteIndex = value => Number.isInteger(value) && value >= 0 && value < 16;
  const isColorList = (values, size) =>
    (Array.isArray(values) || ArrayBuffer.isView(values)) && values.length === size &&
    [...values].every(isPaletteIndex);
  if (!isColorList(sharedColors, 2) || !isColorList(spriteColors, 6)) {
    throw new Error('MUCSU-FLI Super export requires two shared and six individual C64 sprite colors.');
  }

  const afliFile = encodeAfli(result.afli, palette);
  const files = { afli: 'image.afl', spriteData: 'sprites.bin' };
  const manifest = {
    format: 'c64-mucsu-fli-super-layers',
    version: 1,
    files,
    image: { width: 320, height: 200, pixelAspectRatio: [1, 1] },
    palette: palette.map(({ index, name, rgb }) => ({ index, name, rgb: [...rgb] })),
    layout: {
      afliValidRect: { x: 24, y: 0, width: 296, height: 200 },
      spriteRect: { x: 24, y: 0, width: 288, height: 200 },
      spriteCountPerRow: 6,
      firstHardwareSprite: 2,
      expandedSpriteWidth: 48,
      spriteTexelWidth: 4
    },
    colors: { shared: [...sharedColors], individual: [...spriteColors] },
    spriteRaster: {
      format: 'packed-multicolor-raster',
      byteLength: 3600,
      bytesPerRow: 18,
      bytesPerSpriteRow: 3,
      rowOrder: 'top-to-bottom',
      spriteOrder: 'left-to-right',
      bitOrder: 'most-significant-pair-first',
      pixelCodes: {
        '00': 'transparent',
        '01': 'colors.shared[0]',
        '10': 'colors.individual[spriteIndex]',
        '11': 'colors.shared[1]'
      },
      hardwareFrames: false
    },
    compositionBottomToTop: ['afli-paper', 'opaque-sprite-texels', 'afli-ink'],
    nativePlayer: { programIncluded: false }
  };
  return encodeStoredLayerZip([
    { name: files.afli, data: afliFile },
    { name: files.spriteData, data: spriteData },
    { name: 'manifest.json', data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) }
  ]);
}
