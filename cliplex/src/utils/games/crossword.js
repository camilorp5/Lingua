// Crucigrama: coloca las palabras cruzándose (algoritmo voraz) y numera las pistas.
// Función pura.
import { shuffle, toCells, toGridForm } from './gameWords.js';

const ACROSS = 'across';
const DOWN = 'down';
const STEP = { [ACROSS]: [0, 1], [DOWN]: [1, 0] };

function cellKey(row, col) {
  return `${row},${col}`;
}

/**
 * ¿Se puede poner la palabra en (row, col) con esta dirección? Devuelve el número de cruces,
 * o -1 si no cabe: no puede pisar letras distintas, ni tocar otras palabras de lado, ni
 * prolongar otra palabra por sus extremos.
 */
function scorePlacement(board, cells, row, col, direction) {
  const [dr, dc] = STEP[direction];
  const [pr, pc] = [dc, dr]; // perpendicular
  const before = board.get(cellKey(row - dr, col - dc));
  const after = board.get(cellKey(row + dr * cells.length, col + dc * cells.length));
  if (before || after) return -1;
  let crossings = 0;
  for (let index = 0; index < cells.length; index += 1) {
    const r = row + dr * index;
    const c = col + dc * index;
    const existing = board.get(cellKey(r, c));
    if (existing) {
      // Solo se cruza con palabras de la otra dirección y con la misma letra.
      if (existing.letter !== cells[index] || existing.directions.has(direction)) return -1;
      crossings += 1;
    } else if (board.get(cellKey(r + pr, c + pc)) || board.get(cellKey(r - pr, c - pc))) {
      return -1;
    }
  }
  return crossings;
}

function place(board, cells, row, col, direction) {
  const [dr, dc] = STEP[direction];
  cells.forEach((letter, index) => {
    const key = cellKey(row + dr * index, col + dc * index);
    const existing = board.get(key);
    if (existing) existing.directions.add(direction);
    else board.set(key, { letter, directions: new Set([direction]) });
  });
}

/**
 * Genera el crucigrama. `entries`: [{ key, word, clue }]. Devuelve
 * { rows, cols, cells: (string|null)[][] (solución), clues: [{ number, key, word, clue,
 * direction, row, col, length }] }. Las palabras que no se pueden cruzar se omiten.
 */
export function generateCrossword(entries, { random = Math.random, maxWords = 10 } = {}) {
  const prepared = shuffle(entries, random)
    .map((entry) => ({ ...entry, cells: toCells(toGridForm(entry.word)) }))
    .filter((entry) => entry.cells.length >= 2)
    .sort((left, right) => right.cells.length - left.cells.length)
    .slice(0, maxWords * 2);
  const board = new Map();
  const placed = [];

  for (const entry of prepared) {
    if (placed.length >= maxWords) break;
    if (!placed.length) {
      place(board, entry.cells, 0, 0, ACROSS);
      placed.push({ ...entry, row: 0, col: 0, direction: ACROSS });
      continue;
    }
    // Todas las posiciones en que comparte una letra con lo ya colocado; se elige la de más cruces.
    let best = null;
    for (const [key, existing] of board) {
      const [r, c] = key.split(',').map(Number);
      entry.cells.forEach((letter, index) => {
        if (letter !== existing.letter) return;
        for (const direction of [ACROSS, DOWN]) {
          if (existing.directions.has(direction)) continue;
          const [dr, dc] = STEP[direction];
          const row = r - dr * index;
          const col = c - dc * index;
          const score = scorePlacement(board, entry.cells, row, col, direction);
          if (score > 0 && (!best || score > best.score || (score === best.score && random() < 0.5))) {
            best = { row, col, direction, score };
          }
        }
      });
    }
    if (!best) continue;
    place(board, entry.cells, best.row, best.col, best.direction);
    placed.push({ ...entry, row: best.row, col: best.col, direction: best.direction });
  }

  // Recorte al rectángulo usado.
  const positions = [...board.keys()].map((key) => key.split(',').map(Number));
  const minRow = Math.min(...positions.map(([r]) => r));
  const minCol = Math.min(...positions.map(([, c]) => c));
  const rows = Math.max(...positions.map(([r]) => r)) - minRow + 1;
  const cols = Math.max(...positions.map(([, c]) => c)) - minCol + 1;
  const cells = Array.from({ length: rows }, () => Array(cols).fill(null));
  for (const [key, value] of board) {
    const [r, c] = key.split(',').map(Number);
    cells[r - minRow][c - minCol] = value.letter;
  }

  // Numeración clásica: de arriba abajo y de izquierda a derecha; una casilla de inicio
  // compartida por una horizontal y una vertical lleva el mismo número.
  const starts = placed
    .map((entry) => ({ ...entry, row: entry.row - minRow, col: entry.col - minCol }))
    .sort((left, right) => left.row - right.row || left.col - right.col);
  const numbers = new Map();
  const clues = starts.map((entry) => {
    const start = cellKey(entry.row, entry.col);
    if (!numbers.has(start)) numbers.set(start, numbers.size + 1);
    return {
      number: numbers.get(start),
      key: entry.key,
      word: entry.word,
      clue: entry.clue,
      direction: entry.direction,
      row: entry.row,
      col: entry.col,
      length: entry.cells.length
    };
  });
  return { rows, cols, cells, clues };
}

/** Casillas [fila, col] de una pista. */
export function getClueCells(clue) {
  const [dr, dc] = STEP[clue.direction];
  return Array.from({ length: clue.length }, (_, index) => [clue.row + dr * index, clue.col + dc * index]);
}

/** ¿La pista está bien resuelta con lo escrito? (`answers`: { 'fila,col': letra }) */
export function isClueSolved(clue, cells, answers) {
  return getClueCells(clue).every(([r, c]) => toGridForm(answers[cellKey(r, c)] || '') === cells[r][c]);
}

export { cellKey as crosswordCellKey };
