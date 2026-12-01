import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReceiptText } from './receipt.js';

test('receipt OCR parser extracts item names and decimal prices', () => {
  const rows = parseReceiptText('2 Truffle fries 14.00\nBurrata & tomatoes $18.50\nTOTAL 32.50\nGRAND TOTAL 36.73\nOntario HST 4.23');
  assert.deepEqual(rows.map(({ name, price }) => [name, price]), [['2 Truffle fries', '14.00'], ['Burrata & tomatoes', '18.50']]);
});

test('receipt OCR parser accepts comma decimals and skips lines without an item price', () => {
  const rows = parseReceiptText('Sparkling water 4,25\nThank you!\nServer Alex\nMilk 0.00');
  assert.deepEqual(rows.map(({ name, price }) => [name, price]), [['Sparkling water', '4.25']]);
});

test('receipt OCR parser removes merged text before a quantity and item name', () => {
  const rows = parseReceiptText('peat sh 1x Alu Gobi 12.50\nTOTAL 12.50');
  assert.deepEqual(rows.map(({ name, price }) => [name, price]), [['Alu Gobi', '12.50']]);
});

test('receipt OCR parser drops low-confidence stray words before a clear item name', () => {
  const blocks = [{ paragraphs: [{ lines: [{ words: [
    { text: 'peat', confidence: 18 }, { text: 'sh', confidence: 24 },
    { text: 'Alu', confidence: 92 }, { text: 'Gobi', confidence: 94 },
    { text: '12.50', confidence: 98 }
  ] }] }] }];
  const rows = parseReceiptText('', blocks);
  assert.deepEqual(rows.map(({ name, price }) => [name, price]), [['Alu Gobi', '12.50']]);
});

test('receipt OCR parser joins a first item whose name and price are recognized on separate lines', () => {
  const rows = parseReceiptText('Dal spinach\n$14.00\nAlu Gobi 12.50\nSubtotal 26.50\nVISA $29.95\nAPPROVED 29.95');
  assert.deepEqual(rows.map(({ name, price }) => [name, price]), [['Dal spinach', '14.00'], ['Alu Gobi', '12.50']]);
});

test('structured OCR keeps a standalone price line without duplicating it as a name', () => {
  const blocks = [{ paragraphs: [{ lines: [
    { words: [{ text: 'Dal', confidence: 90 }, { text: 'spinach', confidence: 91 }] },
    { words: [{ text: '$14.00', confidence: 97 }] },
    { words: [{ text: 'Subtotal', confidence: 99 }, { text: '$14.00', confidence: 99 }] }
  ] }] }];
  const rows = parseReceiptText('', blocks);
  assert.deepEqual(rows.map(({ name, price }) => [name, price]), [['Dal spinach', '14.00']]);
});

test('receipt layout keeps the first Dal Spinach item and stops before product totals', () => {
  const receiptOcr = [
    'ee eso 1 x Dal Spinach 13,99 :',
    'peat SH 1 x Alu Gobi 13.99',
    'See LON | x Butter Chicken 19.99',
    'Se 44 4 x Garlic nann 18.00',
    'see ie 1 x Pulav Rice 7.99',
    '8G Eapuht, Peas',
    ': > Product 73.96',
    'Subtotal 73.96',
    'Tax(13%) 9.61',
    'Total Amount 83.57',
    'VISA 83.57'
  ].join('\n');

  const rows = parseReceiptText(receiptOcr);
  assert.deepEqual(rows.map(({ name, price }) => [name, price]), [
    ['Dal Spinach', '13.99'],
    ['Alu Gobi', '13.99'],
    ['Butter Chicken', '19.99'],
    ['Garlic nann', '18.00'],
    ['Pulav Rice', '7.99']
  ]);
  assert.equal(rows[3].quantity, 4);
});

test('actual structured receipt rows keep Dal Spinach and ignore Product and subtotal values', () => {
  const rawLines = [
    'ee eso 1 x Dal Spinach 13,99 :',
    'peat SH 1 x Alu Gobi 13.99',
    'See LON | x Butter Chicken 19.99',
    'Se 44 4 x Garlic nann 18.00',
    'see ie 1 x Pulav Rice 7.99',
    '8G Eapuht, Peas',
    'EN oroant 73.96',
    ': > Product 73.96',
    ': > Subtotal 73.96',
    'Tax(13%) 9.61',
    'Total Amount 83.57'
  ];
  const blocks = [{ paragraphs: [{ lines: rawLines.map(text => ({
    words: text.split(/\s+/).map(word => ({
      text: word,
      confidence: word === 'EN' ? 26 : word.toLowerCase() === 'oroant' ? 0 : 90
    }))
  })) }] }];
  const rows = parseReceiptText('', blocks);
  assert.deepEqual(rows.map(({ name, price }) => [name, price]), [
    ['Dal Spinach', '13.99'],
    ['Alu Gobi', '13.99'],
    ['Butter Chicken', '19.99'],
    ['Garlic nann', '18.00'],
    ['Pulav Rice', '7.99']
  ]);
  assert.equal(rows[3].quantity, 4);
});
