// Sopa de letras: coloca las palabras en una cuadrícula y rellena con letras del propio idioma.
// Función pura.
//
// Las palabras se leen siempre en el sentido natural (de izquierda a derecha y de arriba abajo):
// al revés solo añaden dificultad visual, no aprendizaje. Cada sopa mezcla horizontales,
// verticales y diagonales: al menos un 40 % horizontales y, desde 3 palabras, alguna diagonal.
import { shuffle, toCells, toGridForm } from './gameWords.js';

export const WORD_SEARCH_DIRECTIONS = {
  horizontal: [[0, 1]],
  vertical: [[1, 0]],
  // Diagonal descendente y ascendente, ambas de izquierda a derecha.
  diagonal: [[1, 1], [-1, 1]]
};
const FALLBACK_LETTERS = 'ABCDEFGHIJLMNOPRSTUV';
const MAX_ATTEMPTS = 300;

/** Orientación de una colocación: 'horizontal', 'vertical' o 'diagonal'. */
export function getPlacementOrientation(cells) {
  const [[startRow, startCol], [nextRow, nextCol]] = cells;
  if (startRow === nextRow) return 'horizontal';
  if (startCol === nextCol) return 'vertical';
  return 'diagonal';
}

/**
 * Orientación prevista para cada palabra (en orden): ~40 % horizontales, ~25 % diagonales
 * (al menos 1 desde 3 palabras, 2 desde 6) y el resto verticales, barajadas.
 */
export function planOrientations(count, random = Math.random) {
  const horizontal = Math.max(count >= 2 ? 1 : count, Math.ceil(count * 0.4));
  const diagonal = count >= 6 ? Math.max(2, Math.round(count * 0.25)) : count >= 3 ? 1 : 0;
  const vertical = Math.max(0, count - horizontal - diagonal);
  return shuffle([
    ...Array(horizontal).fill('horizontal'),
    ...Array(diagonal).fill('diagonal'),
    ...Array(vertical).fill('vertical')
  ], random).slice(0, count);
}

const FALLBACK_ORDER = {
  horizontal: ['horizontal', 'diagonal', 'vertical'],
  vertical: ['vertical', 'horizontal', 'diagonal'],
  diagonal: ['diagonal', 'horizontal', 'vertical']
};

function tryPlace(grid, gridSize, cellsOfWord, directions, random) {
  const length = cellsOfWord.length;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const [dr, dc] = directions[Math.floor(random() * directions.length)];
    const row = Math.floor(random() * gridSize);
    const col = Math.floor(random() * gridSize);
    const endRow = row + dr * (length - 1);
    const endCol = col + dc * (length - 1);
    if (endRow < 0 || endRow >= gridSize || endCol < 0 || endCol >= gridSize) continue;
    const cells = cellsOfWord.map((_, index) => [row + dr * index, col + dc * index]);
    // Puede cruzarse con otra palabra si comparten la letra.
    if (cells.every(([r, c], index) => !grid[r][c] || grid[r][c] === cellsOfWord[index])) return cells;
  }
  return null;
}

/**
 * Genera la sopa. `words`: [{ key, word, ... }]. Devuelve
 * { size, grid: string[][], placements: [{ key, word, cells: [[fila, col], …], orientation }] }.
 * Las palabras que no caben se omiten.
 */
export function generateWordSearch(words, { size, random = Math.random } = {}) {
  const prepared = words
    .map((entry) => ({ ...entry, cells: toCells(toGridForm(entry.word)) }))
    .filter((entry) => entry.cells.length >= 2)
    .sort((left, right) => right.cells.length - left.cells.length);
  const longest = prepared[0]?.cells.length || 0;
  const gridSize = size || Math.min(14, Math.max(8, longest + 1, Math.ceil(Math.sqrt(prepared.reduce((sum, entry) => sum + entry.cells.length, 0) * 2.2))));
  const grid = Array.from({ length: gridSize }, () => Array(gridSize).fill(''));
  const plan = planOrientations(prepared.length, random);
  const placements = [];

  prepared.forEach((entry, index) => {
    if (entry.cells.length > gridSize) return;
    let placed = null;
    for (const orientation of FALLBACK_ORDER[plan[index]]) {
      placed = tryPlace(grid, gridSize, entry.cells, WORD_SEARCH_DIRECTIONS[orientation], random);
      if (placed) break;
    }
    if (!placed) return;
    placed.forEach(([r, c], cellIndex) => {
      grid[r][c] = entry.cells[cellIndex];
    });
    placements.push({ key: entry.key, word: entry.word, cells: placed, orientation: getPlacementOrientation(placed) });
  });

  // Relleno con letras de las propias palabras (así el alfabeto es el del idioma).
  const alphabet = [...new Set(prepared.flatMap((entry) => entry.cells))];
  const fill = alphabet.length >= 6 ? alphabet : [...new Set([...alphabet, ...FALLBACK_LETTERS])];
  for (let r = 0; r < gridSize; r += 1) {
    for (let c = 0; c < gridSize; c += 1) {
      if (!grid[r][c]) grid[r][c] = fill[Math.floor(random() * fill.length)];
    }
  }
  return { size: gridSize, grid, placements: shuffle(placements, random) };
}

/** Casillas en línea recta entre dos casillas (horizontal, vertical o diagonal), o null. */
export function getLineCells([startRow, startCol], [endRow, endCol]) {
  const dr = Math.sign(endRow - startRow);
  const dc = Math.sign(endCol - startCol);
  const rows = Math.abs(endRow - startRow);
  const cols = Math.abs(endCol - startCol);
  if (rows && cols && rows !== cols) return null;
  const length = Math.max(rows, cols) + 1;
  return Array.from({ length }, (_, index) => [startRow + dr * index, startCol + dc * index]);
}

/** Palabra que corresponde a la selección (en cualquier sentido), o null. */
export function findPlacementForSelection(placements, selectedCells) {
  if (!selectedCells?.length) return null;
  const key = (cells) => cells.map(([r, c]) => `${r},${c}`).join('|');
  const forward = key(selectedCells);
  const backward = key([...selectedCells].reverse());
  return placements.find((placement) => {
    const placementKey = key(placement.cells);
    return placementKey === forward || placementKey === backward;
  }) || null;
}
