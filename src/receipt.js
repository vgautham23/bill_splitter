const endOfItemsLine = /^(product|sub\s*total|subtotal|grand\s+total|amount\s+due|total|tax|ontario\s+hst|hst|gst|pst|balance|change|cash|visa|mastercard|debit|credit|thank|receipt|date|server|table|order|discount|tip|payment|approved|authorization|auth\s+code|transaction|terminal|merchant|tender|loyalty|points|member)\b/i;

export function isPlausibleItemName(name) {
  const value = String(name || "").trim();
  const words = value.split(/\s+/).filter(Boolean);
  return Boolean(
    value &&
      value.length <= 55 &&
      words.length <= 9 &&
      /\p{L}/u.test(value) &&
      !/[^\p{L}\p{M}\d&'’().,/ -]/u.test(value) &&
      !/\b\d{1,4}[.,]\d{2}\b/.test(value) &&
      !/\b\d{1,2}\s*[x×]\b/i.test(value)
  );
}

function normalizeOcrLine(line) {
  const words = line.words?.map(word => ({ text: word.text, confidence: word.confidence }))
    .filter(word => word.text?.trim()) ?? [];
  let text = words.length ? words.map(word => word.text).join(' ') : line.text;

  // OCR sometimes merges a neighboring column or debris into the item name.
  // Quantity prefixes are a reliable start marker on common printed receipts.
  const quantity = text.match(/\b(?:\d+\s*)?[x×]\s+/i);
  if (quantity?.index > 0) text = text.slice(quantity.index);
  else if (words.length) {
    const priceIndex = words.findIndex(word => /^\$?\d+[.,]\d{2}$/.test(word.text.trim()));
    const nameWords = priceIndex >= 0 ? words.slice(0, priceIndex) : words;
    while (nameWords.length > 1 && Number(nameWords[0].confidence) < 55) {
      nameWords.shift();
    }
    text = nameWords.map(word => word.text).join(' ');
    if (priceIndex >= 0) text += ` ${words[priceIndex].text}`;
  }
  return text.replace(/[|]/g, ' ').replace(/^[\s:;>·•]+/, '').replace(/[\s:;|]+$/, '').trim();
}

export function parseReceiptText(text, blocks = []) {
  const structuredLines = blocks.flatMap(block =>
    (block.paragraphs ?? []).flatMap(paragraph => paragraph.lines ?? [])
  );
  const lines = structuredLines.length
    ? structuredLines.map(source => ({ text: normalizeOcrLine(source), source }))
    : text.split(/\r?\n/).map(line => {
      const source = { text: line };
      return { text: normalizeOcrLine(source), source };
    });
  const items = [];
  let pendingName = '';

  for (const [index, entry] of lines.entries()) {
    const line = entry.text.trim();
    if (!line) continue;
    // Header metadata such as "Server" may appear before the item list. Ignore
    // those labels until item rows have started; after that they mark the footer.
    if (endOfItemsLine.test(line)) {
      if (items.length) break;
      pendingName = '';
      continue;
    }

    const match = line.match(/^(.*?)\s*\$?\s*(\d{1,4}[.,]\d{2})\s*$/);
    if (!match) {
      if (/^\$?\d{1,4}[.,]\d{2}$/.test(line) && pendingName) {
        if (addItem(pendingName, line, index, entry.source)) break;
        pendingName = '';
      } else if (!/^\$?\d/.test(line)) {
        pendingName = line;
      }
      continue;
    }

    let rawName = match[1].trim();
    if (!rawName) rawName = pendingName;
    pendingName = '';
    if (addItem(rawName, match[2], index, entry.source)) break;
  }

  function addItem(rawName, rawPrice, index, sourceLine) {
    // Restaurant receipts commonly omit the multiplication sign ("3 PLAIN NAAN").
    const quantityMatch = rawName.match(/^(?:(\d{1,2})\s*(?:[x×]\s*|\s+)|[Il|]\s+)(?=\p{L})/iu);
    const quantity = quantityMatch ? Math.max(1, Number(quantityMatch[1] || 1)) : 1;
    const name = (quantityMatch
      ? rawName.slice(quantityMatch[0].length)
      : rawName.replace(/^[x×]\s*/i, '')
    ).replace(/\s+/g, ' ').trim();
    // Check the cleaned name too: OCR may prefix a footer label with a quantity
    // (for example, "3 Product 73.96"), which must never become an item row.
    if (endOfItemsLine.test(name)) return true;
    // A detected line containing multiple prices or quantity markers is usually
    // several receipt rows fused together by OCR; don't expose it as one item.
    if (!isPlausibleItemName(name)) return false;
    const price = Number(rawPrice.replace(',', '.'));
    const cents = Math.round(price * 100);
    const runningSubtotal = items.reduce((sum, item) => sum + Math.round(Number(item.price) * 100), 0);
    // Receipts may OCR the "Product" summary as a random word. If it exactly
    // repeats the items subtotal, treat it as a summary/footer boundary.
    if (items.length > 0 && cents === runningSubtotal && hasOnlyLowConfidenceName(rawName, sourceLine)) return true;
    if (name && price > 0) items.push({ id: `scan-${Date.now()}-${index}`, name, price: price.toFixed(2), quantity, include: true });
    return false;
  }

  return items;
}

function hasOnlyLowConfidenceName(name, sourceLine) {
  const nameTokens = name.toLowerCase().match(/[a-z]+/g) ?? [];
  const sourceWords = sourceLine?.words ?? [];
  if (!nameTokens.length || !sourceWords.length) return false;
  return nameTokens.every(token => {
    const word = sourceWords.find(entry => entry.text?.toLowerCase().replace(/[^a-z]/g, '') === token);
    return word && Number(word.confidence) < 35;
  });
}
