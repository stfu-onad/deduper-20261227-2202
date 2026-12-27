// Last-line deduper: walk the raw bytes backwards, keep the first
// copy met of each distinct line (its last occurrence), then write
// the kept lines in order. Lines of up to six bytes are known exactly
// by their packed bytes; longer lines are hashed and every hash hit
// is verified byte for byte, so hash collisions only cost time.
const fs = require("node:fs");
const path = require("node:path");

const inputDirectory = process.env.MAKEFUN_INPUT_DIR || "/input";
const outputDirectory = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const inputName = fs
  .readdirSync(inputDirectory)
  .find((name) => name.endsWith(".in"));
const bytes = fs.readFileSync(path.join(inputDirectory, inputName));

// Open-addressing table of kept lines. Start offset + 1 marks a used
// slot (0 = empty); length and key sit beside it. Sized from the file
// length and grown if a file of very short lines fills it.
let capacity = 1024;
while (capacity < bytes.length / 8) capacity *= 2;
let tableStart = new Int32Array(capacity);
let tableLength = new Int32Array(capacity);
let tableKey = new Float64Array(capacity);
let tableUsed = 0;

function slotHashOf(key, length) {
  if (length > 6) return key | 0;
  return (
    Math.imul(key | 0, 0x9e3779b1) ^
    Math.imul(Math.floor(key / 4294967296), 0x85ebca6b)
  );
}

function growTable() {
  const oldStart = tableStart;
  const oldLength = tableLength;
  const oldKey = tableKey;
  capacity *= 2;
  tableStart = new Int32Array(capacity);
  tableLength = new Int32Array(capacity);
  tableKey = new Float64Array(capacity);
  const mask = capacity - 1;
  for (let i = 0; i < oldStart.length; i++) {
    if (oldStart[i] === 0) continue;
    let slot = slotHashOf(oldKey[i], oldLength[i]) & mask;
    while (tableStart[slot] !== 0) slot = (slot + 1) & mask;
    tableStart[slot] = oldStart[i];
    tableLength[slot] = oldLength[i];
    tableKey[slot] = oldKey[i];
  }
}

// Kept line ranges [start, end) including the trailing LF, found in
// reverse order.
let keptStart = new Int32Array(262144);
let keptEnd = new Int32Array(262144);
let keptCount = 0;
let keptBytes = 0;

let lineEnd = bytes.length; // one past the line's LF
let hash = 0x811c9dc5;
let packed = 0;
for (let i = bytes.length - 2; i >= -1; i--) {
  const byte = i >= 0 ? bytes[i] : 10;
  if (byte !== 10) {
    hash = Math.imul(hash ^ byte, 0x01000193);
    packed = packed * 256 + byte;
    continue;
  }
  const start = i + 1;
  const length = lineEnd - 1 - start;
  let key;
  if (length <= 6) {
    // Exact: six bytes pack into 48 bits, length in the low bits.
    key = packed * 8 + length;
  } else {
    let mixed = Math.imul(hash ^ length, 0x01000193);
    mixed ^= mixed >>> 13;
    mixed = Math.imul(mixed, 0x5bd1e995);
    mixed ^= mixed >>> 15;
    key = mixed;
  }
  if (tableUsed * 10 > capacity * 7) growTable();
  const mask = capacity - 1;
  let slot = slotHashOf(key, length) & mask;
  let duplicate = false;
  while (tableStart[slot] !== 0) {
    if (tableKey[slot] === key && tableLength[slot] === length) {
      if (length <= 6) {
        duplicate = true;
        break;
      }
      const otherStart = tableStart[slot] - 1;
      let equal = true;
      for (let j = 0; j < length; j++) {
        if (bytes[otherStart + j] !== bytes[start + j]) {
          equal = false;
          break;
        }
      }
      if (equal) {
        duplicate = true;
        break;
      }
    }
    slot = (slot + 1) & mask;
  }
  if (!duplicate) {
    tableStart[slot] = start + 1;
    tableLength[slot] = length;
    tableKey[slot] = key;
    tableUsed++;
    if (keptCount === keptStart.length) {
      const biggerStart = new Int32Array(keptStart.length * 2);
      const biggerEnd = new Int32Array(keptEnd.length * 2);
      biggerStart.set(keptStart);
      biggerEnd.set(keptEnd);
      keptStart = biggerStart;
      keptEnd = biggerEnd;
    }
    keptStart[keptCount] = start;
    keptEnd[keptCount] = lineEnd;
    keptCount++;
    keptBytes += lineEnd - start;
  }
  lineEnd = start;
  hash = 0x811c9dc5;
  packed = 0;
}

// Write kept lines in forward order, coalescing consecutive runs.
const output = Buffer.allocUnsafe(keptBytes);
let writeAt = 0;
let index = keptCount - 1;
while (index >= 0) {
  const runStart = keptStart[index];
  let runEnd = keptEnd[index];
  while (index > 0 && keptStart[index - 1] === runEnd) {
    index--;
    runEnd = keptEnd[index];
  }
  bytes.copy(output, writeAt, runStart, runEnd);
  writeAt += runEnd - runStart;
  index--;
}
fs.writeFileSync(
  path.join(outputDirectory, inputName.replace(/\.in$/, ".out")),
  output,
);
