/** Layers are stored bottom to top and own their editable settings or pixels. */
function createC64LayerStack(defaultSettings) {
  const typeNames = { image: 'Layer', drawing: 'Drawing', 'tile-markers': 'Tile markers' };
  let nextId = 1;
  const layers = [];
  let selectedId;
  const copy = settings => structuredClone(settings);
  const active = () => layers.find(layer => layer.id === selectedId);
  function create({ type = 'image', name, autoName = !name, image = null, fileName = '', sourceDataUrl = '',
    visible = true, opacity = 1, settings = defaultSettings, markers, drawing } = {}) {
    if (!Object.hasOwn(typeNames, type)) throw new Error('Unknown layer type.');
    const id = nextId++;
    const imageLayer = type === 'image';
    return {
      id, type, name: name || `${typeNames[type]} ${id}`, autoName,
      image: imageLayer ? image : null, fileName: imageLayer ? fileName : '',
      sourceDataUrl: imageLayer ? sourceDataUrl : '', visible,
      settings: imageLayer ? copy(settings) : null,
      ...(type === 'tile-markers' ? { markers: copy(markers ?? { color: '#ffcc00', tiles: Array(1000).fill(0) }) } : { opacity }),
      ...(type === 'drawing' ? { drawing: createC64Drawing(drawing) } : {}),
      cache: null, loadRequest: 0
    };
  }
  function add(options) {
    const layer = create(options);
    const index = layers.findIndex(layer => layer.id === selectedId);
    layers.splice(index + 1, 0, layer);
    selectedId = layer.id;
    return layer;
  }
  add();
  return {
    layers, active,
    select(id) {
      if (!layers.some(layer => layer.id === id)) throw new Error('Unknown image layer.');
      selectedId = id;
      return active();
    },
    add,
    duplicate() {
      const layer = active();
      const result = add({ type: layer.type, name: `${layer.name} copy`, image: layer.image,
        fileName: layer.fileName, sourceDataUrl: layer.sourceDataUrl, settings: layer.settings, opacity: layer.opacity,
        markers: layer.markers, drawing: layer.drawing });
      result.visible = layer.visible;
      return result;
    },
    remove() {
      if (layers.length === 1) return active();
      const index = layers.indexOf(active());
      layers.splice(index, 1);
      selectedId = layers[Math.min(index, layers.length - 1)].id;
      return active();
    },
    move(direction) {
      const index = layers.indexOf(active());
      const next = Math.max(0, Math.min(layers.length - 1, index + direction));
      const [layer] = layers.splice(index, 1);
      layers.splice(next, 0, layer);
    },
    updateSettings(settings) {
      const layer = active();
      if (layer.type !== 'image') return false;
      if (JSON.stringify(layer.settings) === JSON.stringify(settings)) return false;
      layer.settings = copy(settings);
      layer.cache = null;
      return true;
    },
    invalidate() {
      for (const layer of layers) layer.cache = null;
    },
    replace(entries, activeIndex) {
      if (!entries.length || !Number.isInteger(activeIndex) || activeIndex < 0 || activeIndex >= entries.length) {
        throw new Error('A project requires layers and a valid active layer.');
      }
      const restored = entries.map(create);
      layers.splice(0, layers.length, ...restored);
      selectedId = restored[activeIndex].id;
    }
  };
}

function blendC64SourcePixel(destination, foreground, background, offset, alpha) {
  const below = (background?.[offset + 3] ?? 0) / 255 * (1 - alpha);
  const combined = alpha + below;
  for (let channel = 0; channel < 3; channel += 1) {
    destination[offset + channel] = (foreground[offset + channel] * alpha +
      (background?.[offset + channel] ?? 0) * below) / combined;
  }
  destination[offset + 3] = combined * 255;
}

/**
 * Resolve each layer's covered pixels against the unquantized backdrop.
 * The layer keeps its footprint, but each covered pixel carries the whole visible blend.
 */
function blendC64LayerSources(layers) {
  let backdrop = null;
  const sources = layers.map(({ source, opacity }, index) => {
    if (opacity === 0) return new ImageData(source.width, source.height);
    let resolved = source;
    if (backdrop || opacity !== 1) {
      for (let offset = 0; offset < source.data.length; offset += 4) {
        const coverage = source.data[offset + 3];
        if (!coverage || (opacity === 1 && (coverage === 255 || !backdrop.data[offset + 3]))) continue;
        if (resolved === source) {
          resolved = new ImageData(new Uint8ClampedArray(source.data), source.width, source.height);
        }
        blendC64SourcePixel(resolved.data, source.data, backdrop?.data, offset, coverage / 255 * opacity);
      }
    }
    if (index < layers.length - 1) {
      if (!backdrop) backdrop = new ImageData(new Uint8ClampedArray(resolved.data), source.width, source.height);
      else paintC64LayerPixels(backdrop, resolved, true);
    }
    return resolved;
  });
  return sources;
}

function paintC64LayerPixels(result, image, replace) {
  const { data } = image;
  const destination = result.data;
  for (let offset = 0; offset < data.length; offset += 4) {
    const alpha = data[offset + 3];
    if (!alpha) continue;
    if (replace || alpha === 255) {
      destination[offset] = data[offset];
      destination[offset + 1] = data[offset + 1];
      destination[offset + 2] = data[offset + 2];
      destination[offset + 3] = alpha;
    } else {
      blendC64SourcePixel(destination, data, destination, offset, alpha / 255);
    }
  }
}

/** Compose raw RGBA or place already blended materialized pixels. */
function compositeC64LayerPixels(images, width, height, { replace = false } = {}) {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0 ||
      images.some(image => image.width !== width || image.height !== height || image.data?.length !== width * height * 4)) {
    throw new Error('Layer images must have matching positive dimensions.');
  }
  if (images.length === 1) return new ImageData(new Uint8ClampedArray(images[0].data), width, height);
  const result = new ImageData(width, height);
  for (const image of images) paintC64LayerPixels(result, image, replace);
  return result;
}

/** Hide already covered pixels before resampling the border layers on the sprite grid. */
function maskC64CoveredLayerPixels(images) {
  const covered = new Uint8Array(images[0].width * images[0].height);
  const masked = images.slice();
  for (let index = images.length - 1; index >= 0; index -= 1) {
    const image = images[index];
    for (let pixel = 0; pixel < covered.length; pixel += 1) {
      const alpha = pixel * 4 + 3;
      if (!image.data[alpha]) continue;
      if (covered[pixel]) {
        if (masked[index] === image) {
          masked[index] = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
        }
        masked[index].data[alpha] = 0;
      }
      covered[pixel] = 1;
    }
  }
  return masked;
}

/** Compose dither strength with the same visible-layer coverage as source colors. */
function compositeC64LayerDither(images, strengths, width, height) {
  if (images.length !== strengths.length || !Number.isInteger(width) || width <= 0 ||
      !Number.isInteger(height) || height <= 0 ||
      strengths.some(value => !Number.isFinite(value) || value < 0 || value > 1) ||
      images.some(image => image.width !== width || image.height !== height || image.data?.length !== width * height * 4)) {
    throw new Error('Layer dither requires matching images and strengths between 0 and 1.');
  }
  const result = new Float32Array(width * height);
  const opacity = new Float32Array(width * height);
  images.forEach((image, index) => {
    for (let pixel = 0; pixel < opacity.length; pixel += 1) {
      const alpha = image.data[pixel * 4 + 3] / 255;
      if (!alpha) continue;
      const below = opacity[pixel] * (1 - alpha);
      const combined = alpha + below;
      result[pixel] = (strengths[index] * alpha + result[pixel] * below) / combined;
      opacity[pixel] = combined;
    }
  });
  return result;
}

/** A materialized foreground pixel owns the sprite decision for that pixel too. */
function compositeC64LayerSprites(layers, colorIndex, rgb) {
  const spriteMask = new Uint8Array(64000);
  const spritePixels = new ImageData(320, 200);
  for (const { source, mask } of layers) {
    if (source.width !== 320 || source.height !== 200 || source.data.length !== 256000 || mask.length !== 64000) {
      throw new Error('Sprite image layers require 320 × 200 source pixels and matching masks.');
    }
    if (layers.length === 1) {
      spriteMask.set(mask);
      continue;
    }
    for (let pixel = 0; pixel < 64000; pixel += 1) {
      if (source.data[pixel * 4 + 3]) spriteMask[pixel] = mask[pixel];
    }
  }
  let spritePixelCount = 0;
  for (let pixel = 0; pixel < 64000; pixel += 1) {
    if (!spriteMask[pixel]) continue;
    spritePixels.data.set([...rgb, 255], pixel * 4);
    spritePixelCount++;
  }
  return { spriteMask, spritePixels, spriteColorIndex: colorIndex, spritePixelCount };
}
