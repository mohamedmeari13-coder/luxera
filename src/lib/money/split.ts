/**
 * Units of a line at what was really paid for them: equal prices, and when the total does not divide
 * evenly, the last unit on a line of its own with the odd cents. The parts add up to `totalMinor`.
 * Used wherever a discounted line is listed unit by unit (tax documents, payment pages).
 */
export function splitPaid(
  totalMinor: number,
  quantity: number,
): Array<{ quantity: number; unitMinor: number }> {
  const each = Math.floor(totalMinor / quantity);
  const odd = totalMinor - each * quantity;
  if (odd === 0) return [{ quantity, unitMinor: each }];
  return [
    ...(quantity > 1 ? [{ quantity: quantity - 1, unitMinor: each }] : []),
    { quantity: 1, unitMinor: each + odd },
  ];
}
