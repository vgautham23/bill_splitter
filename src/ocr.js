import { createWorker } from "tesseract.js";
import { isPlausibleItemName, parseReceiptText } from "./receipt.js";

const MIN_PADDLE_CONFIDENCE = 0.58;
let paddleWorkerPromise;
let tesseractWorkerPromise;

async function getPaddleReader() {
  if (!paddleWorkerPromise) {
    paddleWorkerPromise = import("@paddleocr/paddleocr-js")
      .then(({ PaddleOCR }) =>
        PaddleOCR.create({
          lang: "en",
          ocrVersion: "PP-OCRv5",
          worker: true,
          ortOptions: { backend: "wasm", numThreads: 2, simd: true },
        })
      )
      .catch((error) => {
        paddleWorkerPromise = undefined;
        throw error;
      });
  }
  return paddleWorkerPromise;
}

export function warmReceiptReader() {
  return getPaddleReader();
}

function paddleText(result) {
  const boxes = (result?.items ?? []).flatMap((item) => {
    const points = item.poly ?? [];
    const xs = points.map((point) => Number(Array.isArray(point) ? point[0] : point.x)).filter(Number.isFinite);
    const ys = points.map((point) => Number(Array.isArray(point) ? point[1] : point.y)).filter(Number.isFinite);
    if (!item.text?.trim() || !xs.length || !ys.length) return [];
    return [{
      text: item.text.trim(),
      x0: Math.min(...xs), x1: Math.max(...xs),
      y0: Math.min(...ys), y1: Math.max(...ys),
    }];
  }).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);

  const heights = boxes.map((box) => Math.max(1, box.y1 - box.y0)).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 12;
  const sameLineTolerance = Math.max(3, medianHeight * 0.42);
  const rows = [];
  for (const box of boxes) {
    const centerY = (box.y0 + box.y1) / 2;
    const match = rows
      .map((row) => ({ row, gap: Math.abs(row.anchorY - centerY) }))
      .filter(({ gap }) => gap <= sameLineTolerance)
      .sort((a, b) => a.gap - b.gap)[0]?.row;

    // Keep each row's first vertical center as its anchor. Moving the center
    // as boxes are added can chain two neighboring receipt lines together.
    if (!match) rows.push({ anchorY: centerY, items: [box] });
    else match.items.push(box);
  }

  return rows
    .sort((a, b) => a.anchorY - b.anchorY)
    .map((row) => row.items.sort((a, b) => a.x0 - b.x0).map((item) => item.text).join(" "))
    .join("\n");
}

function rowQuality(rows) {
  if (!rows.length) return 0;
  const validRows = rows.filter((row) => {
    const name = row.name.trim();
    return (
      isPlausibleItemName(name) &&
      Number.isFinite(Number(row.price)) &&
      Number(row.price) > 0
    );
  });
  return validRows.length / rows.length;
}

function findSubtotal(text) {
  const match = text.match(/\bsub\s*total\b\s*[:$]?\s*(\d{1,4}[.,]\d{2})/i);
  return match ? Math.round(Number(match[1].replace(",", ".")) * 100) : null;
}

function subtotalMatch(candidate) {
  if (candidate.subtotalCents == null || !candidate.rows.length) return null;
  const rowsCents = candidate.rows.reduce(
    (total, row) => total + Math.round(Number(row.price) * 100),
    0
  );
  return rowsCents === candidate.subtotalCents;
}

function candidateScore(candidate) {
  const { rows, confidence } = candidate;
  if (!rows.length) return 0;
  const subtotal = subtotalMatch(candidate);
  const completeness = Math.min(rows.length, 8) * 0.025;
  return (
    confidence * 0.55 +
    rowQuality(rows) * 0.3 +
    completeness +
    (subtotal === true ? 0.4 : subtotal === false ? -0.35 : 0)
  );
}

function preferCandidate(current, alternate) {
  const currentSubtotal = subtotalMatch(current);
  const alternateSubtotal = subtotalMatch(alternate);
  if (alternateSubtotal === true && currentSubtotal !== true) return true;
  if (currentSubtotal === true && alternateSubtotal !== true) return false;
  if (
    alternate.rows.length > current.rows.length &&
    rowQuality(alternate.rows) >= rowQuality(current.rows)
  ) return true;
  return candidateScore(alternate) > candidateScore(current);
}

function markReaderDisagreements(selectedRows, otherRows) {
  const normalize = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const tokenOverlap = (left, right) => {
    const a = new Set(normalize(left).split(/\s+/).filter((word) => word.length > 2));
    const b = new Set(normalize(right).split(/\s+/).filter((word) => word.length > 2));
    if (!a.size || !b.size) return 0;
    const shared = [...a].filter((word) => b.has(word)).length;
    return shared / new Set([...a, ...b]).size;
  };
  const matchesByPrice = (rows, price) => rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => Math.round(Number(row.price) * 100) === price);
  const used = new Set();

  return selectedRows.map((row, index) => {
    const price = Math.round(Number(row.price) * 100);
    const selectedMatches = matchesByPrice(selectedRows, price);
    const otherMatches = matchesByPrice(otherRows, price).filter(({ index: otherIndex }) => !used.has(otherIndex));
    const candidates = otherMatches
      .map((candidate) => ({
        ...candidate,
        distance: Math.abs(candidate.index - index),
        overlap: tokenOverlap(row.name, candidate.row.name),
      }))
      .filter((candidate) => candidate.distance <= 1)
      .sort((a, b) => b.overlap - a.overlap || a.distance - b.distance);
    const candidate = candidates[0];
    if (!candidate) return row;
    const { row: other, index: otherIndex, overlap } = candidate;
    if (!isPlausibleItemName(other.name)) return row;
    const ambiguousPrice = selectedMatches.length > 1 || otherMatches.length > 1;
    // Equal-priced rows cannot identify each other when either reader found
    // duplicates. Only show a disagreement in that case if the names still
    // have words in common; otherwise this can attach a neighbor's name.
    if (ambiguousPrice && overlap < 0.3) return row;
    used.add(otherIndex);
    if (normalize(row.name) === normalize(other.name) && Number(row.quantity) === Number(other.quantity)) return row;
    return {
      ...row,
      ocrAlternative: `${other.name}${Number(row.quantity) !== Number(other.quantity) ? ` · qty ${other.quantity}` : ""}`,
    };
  });
}

async function readWithPaddle(paddle, file, maxSide) {
  const options = maxSide
    ? { textDetLimitType: "max", textDetLimitSideLen: maxSide }
    : undefined;
  const [result] = await paddle.predict(file, options);
  const text = paddleText(result);
  return {
    rows: parseReceiptText(text),
    confidence: confidenceOfPaddle(result),
    subtotalCents: findSubtotal(text),
  };
}

function confidenceOfPaddle(result) {
  const scores = (result?.items ?? [])
    .map((item) => Number(item.score))
    .filter(Number.isFinite);
  return scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : 0;
}

async function readWithTesseract(file) {
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = createWorker("eng").catch((error) => {
      tesseractWorkerPromise = undefined;
      throw error;
    });
  }
  const worker = await tesseractWorkerPromise;
  const result = await worker.recognize(await resizeForBackup(file), {}, { blocks: true });
  const rows = parseReceiptText(result.data.text, result.data.blocks);
  return {
    rows,
    confidence: Math.max(0, Math.min(1, Number(result.data.confidence || 0) / 100)),
    subtotalCents: findSubtotal(result.data.text),
  };
}

async function resizeForBackup(file, maxSide = 1800) {
  if (typeof createImageBitmap !== "function") return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const largestSide = Math.max(bitmap.width, bitmap.height);
    if (largestSide <= maxSide) return file;
    const scale = maxSide / largestSide;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) =>
      canvas.toBlob((blob) => resolve(blob || file), "image/jpeg", 0.92)
    );
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}

/**
 * Reads the receipt on-device with PP-OCRv5 English, then validates the parsed
 * item rows. Tesseract is only started when the primary output is empty or weak.
 */
export async function readReceipt(file, onStatus = () => {}) {
  let paddleCandidate = { rows: [], confidence: 0, subtotalCents: null };
  let paddleReader = "PaddleOCR PP-OCRv5";
  let paddleError;

  try {
    onStatus("Retriving English reader…");
    const paddle = await getPaddleReader();
    onStatus("Reading the receipt ……");
    paddleCandidate = await readWithPaddle(paddle, file);

    const initialSubtotalMatch = subtotalMatch(paddleCandidate);
    const initialLooksComplete =
      paddleCandidate.rows.length > 0 &&
      rowQuality(paddleCandidate.rows) === 1 &&
      paddleCandidate.confidence >= MIN_PADDLE_CONFIDENCE &&
      initialSubtotalMatch !== false &&
      (paddleCandidate.rows.length >= 3 || initialSubtotalMatch === true);

    if (!initialLooksComplete) {
      onStatus("Checking with a higher-detail PaddleOCR pass…");
      try {
        const detailed = await readWithPaddle(paddle, file, 1800);
        if (preferCandidate(paddleCandidate, detailed)) {
          paddleCandidate = detailed;
          paddleReader = "PaddleOCR PP-OCRv5 high-detail";
        }
      } catch {
        // Keep the first pass and continue to the independent backup reader.
      }
    }
  } catch (error) {
    paddleError = error;
  }

  const paddleSubtotalMatches = subtotalMatch(paddleCandidate);
  const paddleIsValid =
    paddleCandidate.rows.length > 0 &&
    rowQuality(paddleCandidate.rows) === 1 &&
    paddleCandidate.confidence >= MIN_PADDLE_CONFIDENCE &&
    paddleSubtotalMatches !== false &&
    (paddleCandidate.rows.length >= 3 || paddleSubtotalMatches === true);

  if (paddleIsValid) {
    return {
      ...paddleCandidate,
      reader: paddleReader,
      fallbackUsed: false,
      subtotalMatches: paddleSubtotalMatches,
    };
  }

  onStatus(
    paddleError
      ? "PaddleOCR could not start. Checking with the backup reader…"
      : "Checking PaddleOCR’s result with the backup reader…"
  );
  const fallbackCandidate = await readWithTesseract(file);
  const chooseFallback = preferCandidate(paddleCandidate, fallbackCandidate);
  const selected = chooseFallback ? fallbackCandidate : paddleCandidate;
  const alternate = chooseFallback ? paddleCandidate : fallbackCandidate;
  const rows = markReaderDisagreements(selected.rows, alternate.rows);
  const disagreements = rows.filter((row) => row.ocrAlternative).length;

  return {
    ...selected,
    rows,
    reader: chooseFallback ? "Tesseract backup" : paddleReader,
    fallbackUsed: true,
    needsReview: true,
    subtotalMatches: subtotalMatch(selected),
    readerDisagreements: disagreements,
  };
}
