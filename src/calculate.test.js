import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateShares } from './calculate.js';

const people = [1, 2, 3, 4];
const items = [
  { price: 14, people }, { price: 18, people },
  { price: 26, people: [1] }, { price: 32, people: [2] },
  { price: 24, people: [3] }, { price: 29, people: [4] },
  { price: 12, people: [1, 3] }
];
const sumCents = values => values.reduce((total, value) => total + Math.round(value * 100), 0);

test('item mode divides shared items and allocates 13% HST exactly', () => {
  const shares = calculateShares(items, people, 'items', 13);
  assert.deepEqual(people.map(id => shares[id].base), [40, 40, 38, 37]);
  assert.equal(sumCents(Object.values(shares).map(x => x.tax)), 2015);
  assert.equal(sumCents(Object.values(shares).map(x => x.total)), 17515);
});

test('equal mode divides subtotal with cent-perfect HST allocation', () => {
  const shares = calculateShares(items, people, 'equal', 13);
  assert.deepEqual(people.map(id => shares[id].base), [38.75, 38.75, 38.75, 38.75]);
  assert.equal(sumCents(Object.values(shares).map(x => x.tax)), 2015);
  assert.equal(sumCents(Object.values(shares).map(x => x.total)), 17515);
});

test('removing tax leaves item shares at the subtotal', () => {
  const shares = calculateShares(items, people, 'items', 0);
  assert.equal(sumCents(Object.values(shares).map(x => x.tax)), 0);
  assert.equal(sumCents(Object.values(shares).map(x => x.total)), 15500);
});

test('bill total is subtotal plus tax exactly once', () => {
  const subtotal = [{ price: 100, people }];
  const shares = calculateShares(subtotal, people, 'equal', 13);
  assert.equal(sumCents(Object.values(shares).map(x => x.base)), 10000);
  assert.equal(sumCents(Object.values(shares).map(x => x.tax)), 1300);
  assert.equal(sumCents(Object.values(shares).map(x => x.total)), 11300);
});

test('odd shared-item cents are allocated without losing a cent', () => {
  const shares = calculateShares([{ price: 10, people: [1, 2, 3] }], [1, 2, 3], 'items', 0);
  assert.deepEqual([1, 2, 3].map(id => shares[id].total), [3.34, 3.33, 3.33]);
});

test('items without selected people are split evenly among everyone', () => {
  const shares = calculateShares([{ price: 20, people: [] }], [1, 2], 'items', 13);
  assert.deepEqual([shares[1].base, shares[2].base], [10, 10]);
  assert.equal(sumCents(Object.values(shares).map(x => x.total)), 2260);
});

test('quantity splits charge each person for their assigned whole units', () => {
  const shares = calculateShares([
    { price: 18, quantity: 4, people: [1, 2], allocations: { 1: 1, 2: 3 } }
  ], [1, 2], 'items', 0);
  assert.deepEqual([shares[1].total, shares[2].total], [4.5, 13.5]);
});

test('quantity splits preserve cents when unit prices do not divide evenly', () => {
  const shares = calculateShares([
    { price: 10, quantity: 3, people: [1, 2], allocations: { 1: 1, 2: 2 } }
  ], [1, 2], 'items', 0);
  assert.deepEqual([shares[1].total, shares[2].total], [3.33, 6.67]);
});

test('a single naan can be shared as half portions across two people', () => {
  const shares = calculateShares([
    { price: 18, quantity: 4, people: [1, 2, 3], allocations: { 1: 3, 2: 0.5, 3: 0.5 } }
  ], [1, 2, 3], 'items', 0);
  assert.deepEqual([shares[1].base, shares[2].base, shares[3].base], [13.5, 2.25, 2.25]);
  assert.equal(sumCents(Object.values(shares).map(share => share.total)), 1800);
});

test('fractional portions allocate the correct proportional HST', () => {
  const shares = calculateShares([
    { price: 18, quantity: 4, people: [1, 2, 3], allocations: { 1: 3, 2: 0.5, 3: 0.5 } }
  ], [1, 2, 3], 'items', 13);
  assert.deepEqual([shares[1].base, shares[2].base, shares[3].base], [13.5, 2.25, 2.25]);
  assert.equal(sumCents(Object.values(shares).map(share => share.tax)), 234);
  assert.equal(sumCents(Object.values(shares).map(share => share.total)), 2034);
});

test('individual quantity units can each be assigned to several people', () => {
  const shares = calculateShares([
    { price: 18, quantity: 4, people: [1, 2, 3], unitAssignments: [[1], [1], [1], [2, 3]] }
  ], [1, 2, 3], 'items', 0);
  assert.deepEqual([shares[1].base, shares[2].base, shares[3].base], [13.5, 2.25, 2.25]);
  assert.equal(sumCents(Object.values(shares).map(share => share.total)), 1800);
});
