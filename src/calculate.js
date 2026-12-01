export function calculateShares(items, personIds, mode, taxRate) {
  const base = Object.fromEntries(personIds.map(id => [id, 0]));
  const splitCents = (amount, ids) => {
    const valid = ids.filter(id => Object.hasOwn(base, id));
    if (!valid.length) return;
    const each = Math.floor(amount / valid.length), extra = amount % valid.length;
    valid.forEach((id, n) => { base[id] += each + (n < extra ? 1 : 0); });
  };
  const subtotal = items.reduce((sum, item) => sum + Math.round(Number(item.price || 0) * 100), 0);
  if (mode === 'equal') splitCents(subtotal, personIds);
  else items.forEach(item => {
    const priceCents = Math.round(Number(item.price || 0) * 100);
    const quantity = Math.max(1, Math.floor(Number(item.quantity || 1)));
    if (quantity > 1 && Array.isArray(item.unitAssignments)) {
      const unitBaseCents = Math.floor(priceCents / quantity), extraUnitCents = priceCents % quantity;
      item.unitAssignments.forEach((assignees, index) => {
        splitCents(unitBaseCents + (index < extraUnitCents ? 1 : 0), assignees.length ? assignees : personIds);
      });
    } else if (quantity > 1 && item.allocations) {
      const portions = personIds.map(id => ({
        id,
        exactCents: priceCents * Math.max(0, Number(item.allocations[id] || 0)) / quantity
      }));
      portions.forEach(portion => {
        portion.cents = Math.floor(portion.exactCents);
        base[portion.id] += portion.cents;
      });
      const allocatedCents = Math.round(portions.reduce((sum, portion) => sum + portion.exactCents, 0));
      let remainingCents = allocatedCents - portions.reduce((sum, portion) => sum + portion.cents, 0);
      portions.sort((a, b) => (b.exactCents - b.cents) - (a.exactCents - a.cents));
      for (const portion of portions) {
        if (remainingCents <= 0) break;
        base[portion.id] += 1;
        remainingCents -= 1;
      }
    } else {
      splitCents(priceCents, item.people?.length ? item.people : personIds);
    }
  });
  const allocatedSubtotal = Object.values(base).reduce((sum, cents) => sum + cents, 0);
  const taxCents = Math.round(allocatedSubtotal * Number(taxRate) / 100);
  const allocate = amount => {
    const result = Object.fromEntries(personIds.map(id => [id, 0]));
    let used = 0;
    personIds.forEach((id, n) => {
      const cents = n === personIds.length - 1 ? amount - used : allocatedSubtotal ? Math.floor(amount * base[id] / allocatedSubtotal) : 0;
      result[id] = cents; used += cents;
    });
    return result;
  };
  const taxes = allocate(taxCents);
  return Object.fromEntries(personIds.map(id => [id, {
    base: base[id] / 100, tax: taxes[id] / 100,
    total: (base[id] + taxes[id]) / 100
  }]));
}
