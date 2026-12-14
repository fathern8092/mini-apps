"use strict";
// Minimal ISO/IEC 18004 QR Code (Byte mode, ECC Level M, Versions 1-10) SVG renderer.
// Keeps invite codes local in the browser without calling third-party QR image services.
(typeof window === "undefined" ? globalThis : window).HouseQR = (() => {
  // Version 1..10 (ECC level M): [totalDataCodewords, ecCodewordsPerBlock, group1Blocks, group1Data, group2Blocks, group2Data, alignmentCenters]
  const VERSIONS = [
    null,
    [16, 10, 1, 16, 0, 0, []],
    [28, 16, 1, 28, 0, 0, [6, 18]],
    [44, 26, 1, 44, 0, 0, [6, 22]],
    [64, 18, 2, 32, 0, 0, [6, 26]],
    [86, 24, 2, 43, 0, 0, [6, 30]],
    [108, 16, 4, 27, 0, 0, [6, 34]],
    [124, 18, 4, 31, 0, 0, [6, 22, 38]],
    [154, 22, 2, 38, 2, 39, [6, 24, 42]],
    [182, 22, 3, 36, 2, 37, [6, 26, 46]],
    [216, 26, 4, 43, 1, 44, [6, 28, 50]]
  ];
  // GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1).
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = EXP[i + 255] = x;
    LOG[x] = i;
    x = x & 0x80 ? (x << 1) ^ 0x11d : x << 1;
  }
  const mul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= mul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const rem = new Uint8Array(ecCount);
    for (const byte of data) {
      const factor = byte ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecCount - 1] = 0;
      for (let i = 0; i < ecCount; i++) rem[i] ^= mul(gen[i + 1], factor);
    }
    return rem;
  }

  function encodeData(bytes, version) {
    const [totalData, ecLen, g1, g1Data, g2, g2Data] = VERSIONS[version];
    const bits = [];
    const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    // Byte mode indicator (0100) + character count (8 bits for v1..9, 16 bits for v10)
    push(0b0100, 4);
    push(bytes.length, version >= 10 ? 16 : 8);
    for (const b of bytes) push(b, 8);
    const capacity = totalData * 8;
    const terminator = Math.min(4, capacity - bits.length);
    for (let i = 0; i < terminator; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      codewords.push(byte);
    }
    for (let pad = 0; codewords.length < totalData; pad ^= 1) codewords.push(pad ? 0x11 : 0xec);

    const blocks = [], ecs = [];
    let offset = 0;
    for (let i = 0; i < g1; i++) {
      const slice = codewords.slice(offset, offset + g1Data);
      offset += g1Data;
      blocks.push(slice);
      ecs.push(rsRemainder(slice, ecLen));
    }
    for (let i = 0; i < g2; i++) {
      const slice = codewords.slice(offset, offset + g2Data);
      offset += g2Data;
      blocks.push(slice);
      ecs.push(rsRemainder(slice, ecLen));
    }
    const out = [];
    const maxData = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
    for (let i = 0; i < ecLen; i++) for (const e of ecs) out.push(e[i]);
    return out;
  }

  function formatBits(mask) {
    // ECC Level M = 00
    const data = (0b00 << 3) | mask;
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
    return ((data << 10) | rem) ^ 0x5412;
  }

  function versionBits(version) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
    return (version << 12) | rem;
  }

  function penalty(grid, size) {
    let score = 0;
    for (let y = 0; y < size; y++) {
      let run = 1;
      for (let x = 1; x < size; x++) {
        if (grid[y][x] === grid[y][x - 1]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
    for (let x = 0; x < size; x++) {
      let run = 1;
      for (let y = 1; y < size; y++) {
        if (grid[y][x] === grid[y - 1][x]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = grid[y][x];
        if (c === grid[y][x + 1] && c === grid[y + 1][x] && c === grid[y + 1][x + 1]) score += 3;
      }
    }
    const finder = [1, 0, 1, 1, 1, 0, 1];
    const hasFinder = (line) => {
      let hits = 0;
      for (let i = 0; i <= line.length - 11; i++) {
        let a = true, b = true;
        for (let k = 0; k < 7; k++) {
          if (line[i + k] !== finder[k]) a = false;
          if (line[i + 4 + k] !== finder[k]) b = false;
        }
        if (a && !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10]) hits++;
        if (b && !line[i] && !line[i + 1] && !line[i + 2] && !line[i + 3]) hits++;
      }
      return hits;
    };
    for (let y = 0; y < size; y++) score += hasFinder(grid[y]) * 40;
    for (let x = 0; x < size; x++) {
      const col = new Uint8Array(size);
      for (let y = 0; y < size; y++) col[y] = grid[y][x];
      score += hasFinder(col) * 40;
    }
    let dark = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark += grid[y][x];
    const pct = Math.abs(dark * 100 / (size * size) - 50);
    score += Math.floor(pct / 5) * 10;
    return score;
  }

  const MASKS = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ];

  function matrix(text) {
    const bytes = new TextEncoder().encode(String(text));
    let version = 0;
    for (let v = 1; v < VERSIONS.length; v++) {
      const overhead = v >= 10 ? 3 : 2;
      if (bytes.length + overhead <= VERSIONS[v][0]) { version = v; break; }
    }
    if (!version) throw Error("QR payload too long.");
    const size = version * 4 + 17;
    const base = Array.from({length: size}, () => new Uint8Array(size));
    const fixed = Array.from({length: size}, () => new Uint8Array(size));
    const set = (r, c, v) => { base[r][c] = v ? 1 : 0; fixed[r][c] = 1; };

    function placeFinder(top, left) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const y = top + r, x = left + c;
          if (y < 0 || y >= size || x < 0 || x >= size) continue;
          const dark = r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
            (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
          set(y, x, dark);
        }
      }
    }
    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    const centers = VERSIONS[version][6];
    for (const cy of centers) {
      for (const cx of centers) {
        if (fixed[cy][cx]) continue;
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            set(cy + r, cx + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
          }
        }
      }
    }
    for (let i = 8; i < size - 8; i++) {
      if (!fixed[6][i]) set(6, i, i % 2 === 0);
      if (!fixed[i][6]) set(i, 6, i % 2 === 0);
    }
    set(size - 8, 8, 1);

    // Reserve format areas
    for (let i = 0; i < 9; i++) {
      if (!fixed[8][i]) fixed[8][i] = 1;
      if (!fixed[i][8]) fixed[i][8] = 1;
    }
    for (let i = 0; i < 8; i++) {
      fixed[8][size - 1 - i] = 1;
      fixed[size - 1 - i][8] = 1;
    }
    if (version >= 7) {
      const vb = versionBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = (vb >> i) & 1;
        const r = Math.floor(i / 3), c = size - 11 + (i % 3);
        set(r, c, bit);
        set(c, r, bit);
      }
    }

    const codewords = encodeData(bytes, version);
    let bitIndex = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right < 6 ? size - 2 - right : size - 1 - right) / 2) % 2 === 0;
      for (let i = 0; i < size; i++) {
        const y = upward ? size - 1 - i : i;
        for (let dx = 0; dx < 2; dx++) {
          const x = right - dx;
          if (fixed[y][x]) continue;
          const bit = bitIndex < totalBits ? (codewords[bitIndex >> 3] >> (7 - (bitIndex & 7))) & 1 : 0;
          base[y][x] = bit;
          bitIndex++;
        }
      }
    }

    let bestGrid = null, bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const grid = base.map((row, r) => row.map((v, c) => fixed[r][c] ? v : (MASKS[mask](r, c) ? v ^ 1 : v)));
      const fb = formatBits(mask);
      for (let i = 0; i < 6; i++) grid[8][i] = (fb >> (14 - i)) & 1;
      grid[8][7] = (fb >> 8) & 1;
      grid[8][8] = (fb >> 7) & 1;
      grid[7][8] = (fb >> 6) & 1;
      for (let i = 0; i < 6; i++) grid[5 - i][8] = (fb >> (5 - i)) & 1;
      for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = (fb >> i) & 1;
      for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = (fb >> (14 - i)) & 1;
      const s = penalty(grid, size);
      if (s < bestScore) { bestScore = s; bestGrid = grid; }
    }
    return {size, grid: bestGrid, version};
  }

  function svg(text, label = "Partner invite QR code") {
    const {size, grid} = matrix(text);
    const quiet = 4, total = size + quiet * 2;
    const parts = [];
    for (let y = 0; y < size; y++) {
      let x = 0;
      while (x < size) {
        if (!grid[y][x]) { x++; continue; }
        let run = 1;
        while (x + run < size && grid[y][x + run]) run++;
        parts.push(`M${x + quiet},${y + quiet}h${run}v1h-${run}z`);
        x += run;
      }
    }
    return `<svg class="qr-svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${parts.join("")}" fill="#09090b"/></svg>`;
  }

  return {matrix, svg};
})();
