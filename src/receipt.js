const endOfItemsLine = /^(product|sub\s*total|subtotal|grand\s+total|amount\s+due|total|tax|ontario\s+hst|hst|gst|pst|balance|change|cash|visa|mastercard|debit|credit|thank|receipt|date|server|table|order|discount|tip|payment|approved|authorization|auth\s+code|transaction|terminal|merchant|tender|loyalty|points|member)\b/i;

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
    // Receipt totals, taxes, and payment/footer details begin after the item list.
    if (endOfItemsLine.test(line)) break;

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
    const quantityMatch = rawName.match(/^(\d+)\s*[x×]\s*/i);
    const quantity = quantityMatch ? Math.max(1, Number(quantityMatch[1])) : 1;
    const name = rawName.replace(/^\d+\s*[x×]\s*/i, '').replace(/^[x×]\s*/i, '').replace(/\s+/g, ' ').trim();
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
