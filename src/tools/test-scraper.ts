// Prueba un conector sin tocar la base de datos ni gastar IA.
//   npm run test-scraper -- workday '{"host":"x.wd3.myworkdayjobs.com","tenant":"x","site":"Careers"}'
//   npm run test-scraper -- html '{"url":"https://empresa.com/empleo","linkPattern":"/empleo/"}'
import { SCRAPERS } from '../scrapers/platforms.js';
import { prefilter } from '../lib/prefilter.js';

const [platform, cfgJson] = process.argv.slice(2);
const scraper = SCRAPERS[platform];
if (!scraper) {
  console.error(`Plataforma desconocida. Opciones: ${Object.keys(SCRAPERS).join(', ')}`);
  process.exit(1);
}
const cfg = JSON.parse(cfgJson ?? '{}');
const fake: any = { id: 'test', name: 'Prueba', platform, platform_config: cfg, careers_url: cfg.url ?? null };
const offers = await scraper.list(fake);
console.log(`${offers.length} ofertas encontradas\n`);
for (const o of offers.slice(0, 25)) {
  const pf = prefilter(o, ['madrid', 'tres cantos', 'getafe', 'alcobendas', 'torrejón', 'spain', 'españa']);
  console.log(`${pf.pass ? 'PASA ' : 'fuera'} | ${o.title} | ${o.location ?? '-'} | ${pf.reason}`);
}
