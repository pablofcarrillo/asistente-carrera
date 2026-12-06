// Prueba configuraciones de conectores sin tocar la base de datos ni gastar IA.
// Lee config/companies.json y prueba cada empresa que tenga plataforma configurada.
import { readFile } from 'node:fs/promises';
import { SCRAPERS, pageText } from '../scrapers/platforms.js';
import { getText } from '../scrapers/types.js';
import { prefilter } from '../lib/prefilter.js';

const ZONE = ['madrid', 'tres cantos', 'getafe', 'alcobendas', 'torrejón', 'torrejon', 'san fernando', 'leganés', 'leganes',
  'alcalá', 'alcala', 'las rozas', 'alcorcón', 'alcorcon', 'arganda', 'villanueva de la cañada', 'barajas', 'pozuelo',
  'remote', 'remoto', 'spain', 'españa', 'es'];

const only = process.argv[2];
const list: any[] = JSON.parse(await readFile(new URL('../../config/companies.json', import.meta.url), 'utf8'));

for (const c of list) {
  if (!c.platform || c.platform === 'none' || c.platform === 'por_verificar') continue;
  if (only && !c.name.toLowerCase().includes(only.toLowerCase())) continue;
  const company: any = { id: 'probe', name: c.name, platform: c.platform, platform_config: c.platform_config ?? {}, careers_url: c.careers_url ?? null };
  try {
    if (c.platform === 'page_watch') {
      const url = company.platform_config.url ?? company.careers_url;
      const t = pageText(await getText(url), company.platform_config.selector);
      console.log(`OK   ${c.name} [page_watch] ${t.length} chars: ${t.slice(0, 250)}`);
      continue;
    }
    const offers = await SCRAPERS[c.platform].list(company);
    const pass = offers.filter((o) => prefilter(o, ZONE).pass);
    console.log(`OK   ${c.name} [${c.platform}] ${offers.length} ofertas, ${pass.length} pasan la criba`);
    for (const o of pass.slice(0, 4)) console.log(`       · ${o.title} | ${o.location ?? '-'}`);
  } catch (e: any) {
    console.log(`FAIL ${c.name} [${c.platform}] ${String(e?.message ?? e).slice(0, 200)}`);
  }
}
