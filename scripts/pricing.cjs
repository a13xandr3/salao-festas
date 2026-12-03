const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parseEnv } = require('node:util');

// A single versioned, non-secret environment file is shared by local builds and CI.
function dailyRateCents() {
  const value = parseEnv(readFileSync(resolve(__dirname, '../.env.pricing'), 'utf8')).BOOKING_DAILY_RATE;
  if (!value || !/^[0-9]{1,8}(\.[0-9]{1,2})?$/.test(value)) {
    throw new Error('BOOKING_DAILY_RATE em .env.pricing deve ser um valor positivo com até duas casas decimais.');
  }
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  // Pix offers up to ten days; all totals must fit numeric(12,2).
  if (cents <= 0 || cents * 10 > 999999999999) throw new Error('BOOKING_DAILY_RATE fora do limite.');
  return cents;
}

function pricingSql() {
  return `-- Gerado de .env.pricing. Execute como proprietário no SQL Editor do Supabase.\n` +
    `-- Somente novas reservas capturam a tarifa; preços já contratados são preservados.\n` +
    `begin;\nupdate booking_private.finance_control set daily_rate = ${(dailyRateCents() / 100).toFixed(2)} where singleton;\ncommit;\n`;
}

module.exports = { dailyRateCents, pricingSql };
