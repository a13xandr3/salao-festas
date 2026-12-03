const { mkdirSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { pricingSql } = require('./pricing.cjs');

const directory = resolve(__dirname, '../supabase/.temp');
mkdirSync(directory, { recursive: true });
writeFileSync(resolve(directory, 'setup-pricing.sql'), pricingSql());
console.log('SQL da diária preparado em supabase/.temp/setup-pricing.sql. Execute no Supabase antes de publicar um reajuste.');
