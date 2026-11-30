/**
 * Full hires FLI over six X-expanded multicolor sprites. One sprite texel
 * supplies paper for four dots, and each set bitmap bit draws ink over it.
 * The two shared sprite colors and the six individual colors are fixed.
 */
function optimizeMucsuFliImage(source, palette, brightnessBands) {
  const width = 320;
  const height = 200;
  const firstSpriteColumn = 3;
  const cellsPerSprite = 6;
  const spriteCount = 6;
  const lastSpriteColumn = firstSpriteColumn + spriteCount * cellsPerSprite;
  const columns = width / 8;
  if (source?.width !== width || source.height !== height) {
    throw new Error('MUCSU-FLI Super requires a 320 × 200 source image.');
  }

  const { brightnessError, chromaError, frameTargets: [targets] } =
    prepareC64FittingTargets([source], palette, brightnessBands, 0);
  const pixelCosts = new Float64Array(16 * 256);
  const inkWins = new Uint8Array(pixelCosts.length);
  for (let target = 0; target < 16; target += 1) {
    for (let ink = 0; ink < 16; ink += 1) {
      for (let base = 0; base < 16; base += 1) {
        const inkIndex = target * 16 + ink;
        const baseIndex = target * 16 + base;
        // Same brightness-first weighting as the NUFLI fitter.
        const inkCost = brightnessError[inkIndex] * 1e8 + chromaError[inkIndex];
        const baseCost = brightnessError[baseIndex] * 1e8 + chromaError[baseIndex];
        const index = target * 256 + ink * 16 + base;
        pixelCosts[index] = Math.min(inkCost, baseCost);
        inkWins[index] = Number(inkCost < baseCost);
      }
    }
  }

  // Cells that need at most two colors can be exact without a sprite, so
  // only the remaining cells contribute to selecting the picture palette.
  const colorCounts = new Uint8Array(width * height / 8);
  const spriteCandidates = Array.from({ length: spriteCount }, () => []);
  const exactRequirements = Array.from({ length: spriteCount }, () => new Set());
  let exactPalettePossible = true;
  for (let cell = 0; cell < colorCounts.length; cell += 1) {
    const column = cell % columns;
    if (column < firstSpriteColumn) continue;
    let leftColors = 0;
    let rightColors = 0;
    for (let dot = 0; dot < 4; dot += 1) {
      leftColors |= 1 << targets[cell * 8 + dot];
      rightColors |= 1 << targets[cell * 8 + 4 + dot];
    }
    const colors = leftColors | rightColors;
    const extraColors = colors & (colors - 1);
    const needsThirdColor = extraColors & (extraColors - 1);
    colorCounts[cell] = needsThirdColor ? 3 : extraColors ? 2 : 1;
    if (needsThirdColor && column < lastSpriteColumn) {
      const lane = Math.floor((column - firstSpriteColumn) / cellsPerSprite);
      spriteCandidates[lane].push(cell * 8);
      if (exactPalettePossible) {
        const leftExtra = leftColors & (leftColors - 1);
        const rightExtra = rightColors & (rightColors - 1);
        exactPalettePossible = !(needsThirdColor & (needsThirdColor - 1)) &&
          !(leftExtra & (leftExtra - 1)) && !(rightExtra & (rightExtra - 1));
        // A three-color cell needs at least one sprite base. A color
        // shared by both texels has to be ink, leaving the other two as
        // possible bases. A pair beside a solid texel can use any of the
        // three colors as a base by choosing the appropriate ink.
        if (exactPalettePossible) exactRequirements[lane].add(leftColors ^ rightColors);
      }
    }
  }

  const exactPalette = exactPalettePossible ? chooseMucsuSharedColors(exactRequirements.map(requirements =>
    scoreMucsuTriples((a, b, c) => {
      const mask = (1 << a) | (1 << b) | (1 << c);
      for (const required of requirements) {
        if (!(required & mask)) return Infinity;
      }
      return 0;
    }))) : null;
  const { sharedColors, spriteColors } = exactPalette ??
    chooseMucsuSpriteColors(spriteCandidates, targets, pixelCosts);
  const pixels = new ImageData(width, height);
  const afli = { pixels: new ImageData(width, height), rowColors: new Uint8Array(columns * height * 2) };
  const underlayPixels = new ImageData(width, height);
  const spriteData = new Uint8Array(height * spriteCount * 3);
  const groupCosts = new Float64Array(512);
  const setPixel = (image, offset, color) => {
    image.data.set(palette[color].rgb, offset);
    image.data[offset + 3] = 255;
  };

  for (let cell = 0; cell < colorCounts.length; cell += 1) {
    const x = cell % columns * 8;
    const y = Math.floor(cell / columns);
    const lane = Math.floor((x / 8 - firstSpriteColumn) / cellsPerSprite);
    const withinSprites = lane >= 0 && lane < spriteCount;
    const start = cell * 8;
    const spritePalette = withinSprites ? [sharedColors[0], spriteColors[lane], sharedColors[1]] : null;
    let leftCode = 0;
    let rightCode = 0;
    let paper = colorCounts[cell] ? targets[start] : 0;
    let ink = paper === 0 ? 1 : 0;
    if (colorCounts[cell] === 2) {
      for (let dot = 1; dot < 8; dot += 1) {
        if (targets[start + dot] === paper) continue;
        ink = targets[start + dot];
        break;
      }
    } else if (colorCounts[cell] === 3) {
      fillMucsuGroupCosts(groupCosts, targets, start, pixelCosts);
      ({ ink, paper, leftCode, rightCode } = fitMucsuCell(groupCosts, spritePalette));
    }

    // Keep distinct ink and paper even when either is unused. The existing
    // AFLI encoder derives set bitmap bits from the chosen ink's RGB value.
    const colorOffset = ((Math.floor(y / 8) * columns + x / 8) * 8 + y % 8) * 2;
    afli.rowColors[colorOffset] = ink;
    afli.rowColors[colorOffset + 1] = paper;
    for (let dot = 0; dot < 8; dot += 1) {
      const code = dot < 4 ? leftCode : rightCode;
      const base = code === 0 ? paper : spritePalette[code - 1];
      const offset = (start + dot) * 4;
      const set = colorCounts[cell] && inkWins[targets[start + dot] * 256 + ink * 16 + base];
      setPixel(afli.pixels, offset, set ? ink : paper);
      setPixel(pixels, offset, set ? ink : base);
      if (code !== 0) setPixel(underlayPixels, offset, base);
    }
    if (withinSprites) {
      const laneCell = (x / 8 - firstSpriteColumn) % cellsPerSprite;
      const byte = y * spriteCount * 3 + lane * 3 + (laneCell >> 1);
      const shift = (1 - (laneCell & 1)) * 4;
      spriteData[byte] |= ((leftCode << 2) | rightCode) << shift;
    }
  }

  return { pixels, afli, underlayPixels, spriteData, sharedColors, spriteColors };
}

function fillMucsuGroupCosts(costs, targets, start, pixelCosts) {
  for (let group = 0; group < 2; group += 1) {
    const pixel = start + group * 4;
    const a = targets[pixel] * 256;
    const b = targets[pixel + 1] * 256;
    const c = targets[pixel + 2] * 256;
    const d = targets[pixel + 3] * 256;
    for (let pair = 0; pair < 256; pair += 1) {
      costs[group * 256 + pair] =
        pixelCosts[a + pair] + pixelCosts[b + pair] + pixelCosts[c + pair] + pixelCosts[d + pair];
    }
  }
}

function fitMucsuCell(costs, spritePalette) {
  const min = Math.min;
  let bestCost = Infinity;
  const best = { ink: 0, paper: 1, leftCode: 0, rightCode: 0 };
  for (let ink = 0; ink < 16; ink += 1) {
    const offset = ink * 16;
    let leftSprite = Infinity;
    let rightSprite = Infinity;
    let leftCode = 0;
    let rightCode = 0;
    if (spritePalette) {
      for (let slot = 0; slot < 3; slot += 1) {
        const color = offset + spritePalette[slot];
        if (costs[color] < leftSprite) {
          leftSprite = costs[color];
          leftCode = slot + 1;
        }
        if (costs[256 + color] < rightSprite) {
          rightSprite = costs[256 + color];
          rightCode = slot + 1;
        }
      }
    }
    for (let paper = 0; paper < 16; paper += 1) {
      if (paper === ink) continue;
      const left = costs[offset + paper];
      const right = costs[256 + offset + paper];
      const cost = min(left, leftSprite) + min(right, rightSprite);
      if (cost < bestCost) {
        bestCost = cost;
        best.ink = ink;
        best.paper = paper;
        best.leftCode = left <= leftSprite ? 0 : leftCode;
        best.rightCode = right <= rightSprite ? 0 : rightCode;
      }
      if (bestCost === 0) return best;
    }
  }
  return best;
}

function chooseMucsuSpriteColors(lanes, targets, pixelCosts) {
  const min = Math.min;
  const sampleSize = 96;
  const scores = lanes.map(cells => {
    const count = min(sampleSize, cells.length);
    const samples = Array.from({ length: count }, (_, index) => {
      // Take one deterministic sample per interval without locking to a
      // repeated column or scanline pattern in the input.
      const start = Math.floor(index * cells.length / count);
      const size = Math.floor((index + 1) * cells.length / count) - start;
      const cell = cells[start + ((index * 37 + 17) % size)];
      const costs = new Float64Array(512);
      const paperCosts = new Float64Array(48).fill(Infinity);
      fillMucsuGroupCosts(costs, targets, cell, pixelCosts);
      for (let ink = 0; ink < 16; ink += 1) {
        const offset = ink * 16;
        for (let paper = 0; paper < 16; paper += 1) {
          if (ink === paper) continue;
          const left = costs[offset + paper];
          const right = costs[256 + offset + paper];
          paperCosts[ink] = min(paperCosts[ink], left);
          paperCosts[16 + ink] = min(paperCosts[16 + ink], right);
          paperCosts[32 + ink] = min(paperCosts[32 + ink], left + right);
        }
      }
      return { costs, paperCosts };
    });

    return scoreMucsuTriples((a, b, c) => {
      let score = 0;
      for (const { costs, paperCosts } of samples) {
        let best = Infinity;
        for (let ink = 0; ink < 16; ink += 1) {
          const left = ink * 16;
          const right = left + 256;
          const leftSprite = min(costs[left + a], costs[left + b], costs[left + c]);
          const rightSprite = min(costs[right + a], costs[right + b], costs[right + c]);
          // Both texels can use sprites or both can use the same paper.
          // If only one uses paper, its best paper can be chosen freely.
          best = min(best, leftSprite + rightSprite, paperCosts[ink] + rightSprite,
            leftSprite + paperCosts[16 + ink], paperCosts[32 + ink]);
          if (best === 0) break;
        }
        score += best;
      }
      return score;
    });
  });
  return chooseMucsuSharedColors(scores);
}

function scoreMucsuTriples(score) {
  const scores = new Float64Array(4096);
  for (let a = 0; a < 16; a += 1) {
    for (let b = a + 1; b < 16; b += 1) {
      for (let c = b + 1; c < 16; c += 1) {
        scores[a * 256 + b * 16 + c] = score(a, b, c);
      }
    }
  }
  return scores;
}

function chooseMucsuSharedColors(scores) {
  const tripleIndex = (a, b, c) => a * 256 + b * 16 + c;
  let bestScore = Infinity;
  const sharedColors = new Uint8Array(2);
  const spriteColors = new Uint8Array(scores.length);
  const localColors = new Uint8Array(scores.length);
  // Three distinct candidates always include every assignment available to
  // the same palette with a duplicate, since unused sprite codes cost nothing.
  for (let a = 0; a < 16; a += 1) {
    for (let b = a + 1; b < 16; b += 1) {
      let total = 0;
      for (let lane = 0; lane < scores.length; lane += 1) {
        let best = Infinity;
        for (let c = 0; c < 16; c += 1) {
          if (c === a || c === b) continue;
          const index = c < a ? tripleIndex(c, a, b) : c < b ? tripleIndex(a, c, b) : tripleIndex(a, b, c);
          if (scores[lane][index] < best) {
            best = scores[lane][index];
            localColors[lane] = c;
          }
        }
        total += best;
      }
      if (total < bestScore) {
        bestScore = total;
        sharedColors[0] = a;
        sharedColors[1] = b;
        spriteColors.set(localColors);
        if (total === 0) return { sharedColors, spriteColors };
      }
    }
  }
  return Number.isFinite(bestScore) ? { sharedColors, spriteColors } : null;
}
