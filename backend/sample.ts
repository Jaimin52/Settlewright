// Amounts are in paise. The public walkthrough and the demo use these same records.
export const studioInvoices = [
  { title: 'Studio membership', amount: 320000 },
  { title: 'Weekend print workshop', amount: 125000 },
  { title: 'Photo book · Vol. 4', amount: 89500 },
  { title: 'Portfolio review', amount: 240000 },
  { title: 'Weekend workshop', amount: 125000, short: 2500 },
  { title: 'Digital prints', amount: 69900 },
  { title: 'Gallery pass', amount: 45000 },
  { title: 'Editing masterclass', amount: 279900 },
].map((entry, i) => {
  const fee = Math.round(entry.amount * 0.02)
  const expected = entry.amount - fee
  const reference = i > 2 ? 'DEP-200' + i : ''
  return { ...entry, fee, expected, reference, received: expected - (entry.short || 0) }
})
