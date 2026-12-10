// Sopa de letras: coloca las palabras en una cuadrícula (8 direcciones) y rellena con letras
// del propio idioma. Función pura.
import { shuffle, toCells, toGridForm } from './gameWords.js';

const ALL_DIRECTIONS = [
  [0, 1], [1, 0], [1, 1], [-1, 1],
  [0, -1], [-1, 0], [-1, -1], [1, -1]
];
// Fácil: solo hacia la derecha, hacia abajo y en diagonal descendente.
const EASY_DIRECTIONS = [[0, 1], [1, 0], [1, 1]];
const FALLBACK_LETTERS = 'ABCDEFGHIJLMNOPRSTUV';
const MAX_ATTEMPTS = 300;

/**
 * Genera la sopa. `words`: [{ key, word, ... }]. Devuelve
 * { size, grid: string[][], placements: [{ key, word, cells: [[fila, col], …] }] }.
 * Las palabras que no caben se omiten.
 */
export function generateWordSearch(words, { size, difficulty = 'normal', random = Math.random } = {}) {
  const prepared = words
    .map((entry) => ({ ...entry, cells: toCells(toGridForm(entry.word)) }))
    .filter((entry) => entry.cells.length >= 2)
    .sort((left, right) => right.cells.length - left.cells.length);
  const longest = prepared[0]?.cells.length || 0;
  const gridSize = size || Math.min(14, Math.max(8, longest + 1, Math.ceil(Math.sqrt(prepared.reduce((sum, entry) => sum + entry.cells.length, 0) * 2.2))));
  const grid = Array.from({ length: gridSize }, () => Array(gridSize).fill(''));
  const directions = difficulty === 'easy' ? EASY_DIRECTIONS : ALL_DIRECTIONS;
  const placements = [];

  for (const entry of prepared) {
    const length = entry.cells.length;
    if (length > gridSize) continue;
    let placed = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS && !placed; attempt += 1) {
      const [dr, dc] = directions[Math.floor(random() * directions.length)];
      const row = Math.floor(random() * gridSize);
      const col = Math.floor(random() * gridSize);
      const endRow = row + dr * (length - 1);
      const endCol = col + dc * (length - 1);
      if (endRow < 0 || endRow >= gridSize || endCol < 0 || endCol >= gridSize) continue;
      const cells = entry.cells.map((_, index) => [row + dr * index, col + dc * index]);
      // Puede cruzarse con otra palabra si comparten la letra.
      if (cells.every(([r, c], index) => !grid[r][c] || grid[r][c] === entry.cells[index])) placed = cells;
    }
    if (!placed) continue;
    placed.forEach(([r, c], index) => {
      grid[r][c] = entry.cells[index];
    });
    placements.push({ key: entry.key, word: entry.word, cells: placed });
  }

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
