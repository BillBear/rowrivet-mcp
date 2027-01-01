// Pure calculations shared by quick compare, supplier updates and the account preview.
// Exact whole-cell placeholders can occur once in a buyer's subset. They
// identify no product, even if both sheets happen to use the same label.
export function provisionalSku(code) {
  return /^(?:TBD|TBC|N\/A|SPECIAL\s+ORDER|TO\s+BE\s+(?:ASSIGNED|CONFIRMED|DETERMINED)|NOT\s+(?:ASSIGNED|AVAILABLE|APPLICABLE|STOCKED)|OUT\s+OF\s+STOCK|NON[-\s]STOCK(?:ED)?(?:\s+ITEM)?|NO\s+(?:SKU|CODE)|待定|待确认|待分配|未分配|暂无|特殊订货|暂无库存|缺货|暂不供货|[-–—]+)$/iu.test(code.trim());
}
export function dollarCurrencies() {
  return ["USD", "CAD", "AUD", "NZD", "HKD", "SGD", "MXN"];
}
// Read the English display text of one price. Never infer the value of
// "1,234", discard a footnote, or infer an ISO currency from "$" alone.
// The caller keeps the untouched cell and checks the two price bases.
export function priceCell(raw, currency = '') {
  const match = /^([€£$])?[ \u00a0\u202f]*([0-9.,]+)[ \u00a0\u202f]*([€£$])?$/.exec(raw.trim());
  if (!match || (match[1] && match[3])) return { decimal: null };
  const symbol = match[1] || match[3] || '';
  let decimal = match[2];
  if (decimal.includes(',')) {
    if (!/^[1-9]\d{0,2}(?:,\d{3})+\.\d+$/.test(decimal)) return { decimal: null };
    decimal = decimal.replaceAll(',', '');
  }
  if (!/^\d+(?:\.\d+)?$/.test(decimal)) return { decimal: null };
  const iso = currency.trim().toUpperCase();
  const conflict =
    (symbol === '€' && iso && iso !== 'EUR') ||
    (symbol === '£' && iso && iso !== 'GBP') ||
    (symbol === '$' && !dollarCurrencies().includes(iso));
  return { decimal, symbol, conflict: Boolean(conflict) };
}
export function readPrice(raw, currency) {
  const cell = priceCell(raw, currency);
  const value = /^\d{1,10}(?:\.\d{1,4})?$/.test(cell.decimal) ? cell.decimal.split('.') : null;
  // Integer units of 0.0001, bounded by the input pattern.
  const amount = value
    ? Number(value[0]) * 10000 + Number((value[1] || '').padEnd(4, '0'))
    : null;
  return { cell, amount, raw };
}
export function termsIssue(a, b) {
  if (!a.length && !b.length) return '';
  for (const [currency, quantity, unit] of [a, b]) {
    if (
      !currency ||
      !/^(USD|EUR|CAD|GBP|AUD|NZD|CHF|HKD|CNY|INR|JPY|ZAR|SEK|NOK|DKK|SGD|PLN|CZK|HUF|MXN)$/.test(
        currency,
      )
    )
      return 'Missing or unclear currency';
    if (!/^[1-9]\d{0,7}$/.test(quantity)) return 'Confirm pack quantity';
    if (
      !unit ||
      !/^(?:(?:[1-9]\d{0,5} )?(?:EA|PC|PCS|M|FT|KG|L)|BOX|PACK|CASE|ROL|ROLL)$/.test(unit)
    )
      return 'Confirm price unit';
  }
  const issue = ['Currency changed', 'Pack quantity changed', 'Price unit changed'].find(
    (_, i) => a[i] !== b[i],
  );
  if (issue) return issue;
  if (a.length === 5) {
    if (!a[3].trim() || !b[3].trim() || a[3] !== b[3]) return 'Check item description';
    if (![a[4], b[4]].every((v) => /^[1-9]\d{0,7}$/.test(v))) return 'Confirm minimum order';
    if (a[4] !== b[4]) return 'Minimum order changed';
  }
  return '';
}
export function priceIssue(x, y) {
  const issue = termsIssue(x.basis, y.basis);
  if (issue) return issue;
  if (x.cell.conflict || y.cell.conflict) return 'Confirm currency symbol — HOLD';
  if (x.amount === null || y.amount === null) {
    if (!x.raw.trim() || !y.raw.trim()) return 'Missing price — HOLD';
    if ([x, y].some((r) => /^(POA|POR|on request|call for price)$/i.test(r.raw.trim())))
      return 'Request a price — HOLD';
    return 'Invalid price format — HOLD';
  }
  if (!x.basis.length && x.cell.symbol !== y.cell.symbol)
    return 'Check currency on both lists — HOLD';
  if (x.amount === 0 || y.amount === 0) return 'Confirm zero price — HOLD';
  // A large ratio can indicate a missing denominator even when the visible
  // units match. Flag both directions without guessing a conversion.
  if (Math.max(x.amount, y.amount) >= 5 * Math.min(x.amount, y.amount))
    return 'Check price basis (5× or more) — HOLD';
  return '';
}
