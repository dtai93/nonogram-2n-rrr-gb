import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BETA = 0.8;
const LEAK = 0.01;
const NOISE = 0.4;
const ATTEMPT_LIMIT = 20000;
const ATTEMPTS = 10;

export function makeWorkspace(maxLength, maxBlocks) {
  const width = maxLength + 1;
  return {
    width,
    prefix: new Float64Array(width),
    score: new Float64Array((maxBlocks + 1) * width),
    trace: new Uint8Array((maxBlocks + 1) * width),
    state: 1
  };
}

function random(workspace) {
  workspace.state = (Math.imul(workspace.state, 1664525) + 1013904223) >>> 0;
  return workspace.state / 4294967296;
}

export function projectLine(source, sourceOffset, sourceStep, length, clue, dest, destOffset, destStep, noise, workspace) {
  const prefix = workspace.prefix;
  const width = workspace.width;
  const score = workspace.score;
  const trace = workspace.trace;
  const blocks = clue.length;

  for (let i = 0; i < length; i++) dest[destOffset + i * destStep] = 0;
  prefix[0] = 0;
  for (let i = 0; i < length; i++) {
    prefix[i + 1] = prefix[i] + source[sourceOffset + i * sourceStep] +
      noise * (random(workspace) - 0.5) - 0.5;
  }
  if (blocks === 0) return;

  let total = 0;
  for (let j = 0; j < blocks; j++) total += clue[j];
  const slack = length - total - blocks + 1;
  score.fill(0, 0, width);
  let minimumEnd = 0;
  for (let j = 0; j < blocks; j++) {
    minimumEnd += clue[j] + (j > 0 ? 1 : 0);
    const row = (j + 1) * width;
    const previous = j * width;
    const lo = minimumEnd;
    const hi = lo + slack;
    for (let i = lo; i <= hi; i++) {
      const at = row + i;
      let best = i > lo ? score[at - 1] : -Infinity;
      let take = false;
      const prior = i - clue[j] - (j > 0 ? 1 : 0);
      if (prior >= 0) {
        const candidate = score[previous + prior] + prefix[i] - prefix[i - clue[j]];
        if (candidate > best) {
          best = candidate;
          take = true;
        }
      }
      score[at] = best;
      trace[at] = take ? 1 : 0;
    }
  }

  let i = length;
  let lo = length - slack;
  for (let j = blocks - 1; j >= 0; j--) {
    const hi = lo + slack;
    if (i < lo) i = lo;
    if (i > hi) i = hi;
    const row = (j + 1) * width;
    while (i >= lo && trace[row + i] === 0) i--;
    const start = i - clue[j];
    for (let p = start; p < i; p++) dest[destOffset + p * destStep] = 1;
    i -= clue[j] + 1;
    lo -= clue[j] + 1;
  }
}

function parsePuzzle(text) {
  const lines = text.trim().split(/\r?\n/);
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  function clues(line) {
    const value = line.trim();
    return value === '0' ? [] : value.split(/\s+/).map(Number);
  }
  return {
    width,
    height,
    rows: lines.slice(1, height + 1).map(clues),
    cols: lines.slice(height + 1, height + width + 1).map(clues)
  };
}

function solve(puzzle, workLeft) {
  const { width, height, rows, cols } = puzzle;
  const size = width * height;
  const xr = new Float64Array(size);
  const xc = new Float64Array(size);
  const pr = new Uint8Array(size);
  const pc = new Uint8Array(size);
  const maxLength = Math.max(width, height);
  let maxBlocks = 0;
  for (let i = 0; i < rows.length; i++) if (rows[i].length > maxBlocks) maxBlocks = rows[i].length;
  for (let i = 0; i < cols.length; i++) if (cols[i].length > maxBlocks) maxBlocks = cols[i].length;
  const workspace = makeWorkspace(maxLength, maxBlocks);
  let solved = false;

  for (let attempt = 0; attempt < ATTEMPTS && workLeft.value >= size && !solved; attempt++) {
    workspace.state = (1 + 7919 * attempt) >>> 0;
    for (let i = 0; i < size; i++) {
      xr[i] = random(workspace);
      xc[i] = random(workspace);
    }

    for (let iteration = 0; iteration < ATTEMPT_LIMIT && workLeft.value >= size; iteration++) {
      for (let y = 0; y < height; y++) {
        projectLine(xc, y * width, 1, width, rows[y], pr, y * width, 1, NOISE, workspace);
      }
      for (let x = 0; x < width; x++) {
        projectLine(xr, x, width, height, cols[x], pc, x, width, NOISE, workspace);
      }

      let mismatch = 0;
      for (let i = 0; i < size; i++) if (pr[i] !== pc[i]) mismatch++;
      workLeft.value -= size;
      if (mismatch === 0) {
        solved = true;
        break;
      }

      for (let i = 0; i < size; i++) {
        let m = (xr[i] + xc[i]) * 0.5;
        let d = (xr[i] - xc[i]) * 0.5;
        m += BETA * ((pr[i] + pc[i]) * 0.5 - m);
        d = d * (1 - LEAK) + BETA * (pr[i] - pc[i]) * 0.5;
        xr[i] = m + d;
        xc[i] = m - d;
      }
    }
  }
  return pr;
}

async function main() {
  const inputRoot = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputRoot = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const ids = readdirSync(inputRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
  const workLeft = { value: 250000000 };

  for (const id of ids) {
    const puzzle = parsePuzzle(readFileSync(join(inputRoot, id, 'puzzle.txt'), 'utf8'));
    const grid = solve(puzzle, workLeft);
    let output = '';
    for (let y = 0; y < puzzle.height; y++) {
      for (let x = 0; x < puzzle.width; x++) output += grid[y * puzzle.width + x] ? '#' : '.';
      output += '\n';
    }
    const directory = join(outputRoot, id);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'solution.txt'), output, 'utf8');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
