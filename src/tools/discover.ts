// Detector de páginas de empleo. Para cada empresa de config/careers-candidates.json
// visita sus URLs candidatas, sigue redirecciones y busca huellas de plataformas de empleo.
// No usa IA ni base de datos. Se ejecuta en GitHub Actions (workflow "Detectar webs de empleo").
import { readFile } from 'node:fs/promises';
import { UA } from '../scrapers/types.js';

const SIGNATURES: [string, RegExp][] = [
  ['workday', /([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([A-Za-z0-9_-]+)/],
  ['successfactors', /successfactors|jobs2web|rmkcdn|career\d*\.sapsf|careersection/i],
  ['phenom', /phenompeople|phApp|cdn\.phenom/i],
  ['teamtailor', /teamtailor/i],
  ['personio', /([a-z0-9-]+)\.jobs\.personio\.(?:de|com)/i],
  ['greenhouse', /boards\.greenhouse\.io\/([a-z0-9]+)/i],
  ['lever', /jobs\.lever\.co\/([a-z0-9-]+)/i],
  ['smartrecruiters', /smartrecruiters\.com\/([A-Za-z0-9]+)/i],
  ['recruitee', /([a-z0-9-]+)\.recruitee\.com/i],
  ['workable', /apply\.workable\.com\/([a-z0-9-]+)/i],
  ['oracle', /oraclecloud\.com\/hcmUI\/CandidateExperience/i],
  ['cornerstone', /csod\.com/i],
  ['talentclue', /talentclue/i],
  ['infojobs', /infojobs\.net/i],
  ['avature', /avature\.net/i],
  ['eightfold', /eightfold\.ai/i],
  ['icims', /icims\.com/i],
];

async function get(url: string) {
  const r = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': UA, 'accept-language': 'es-ES,es;q=0.9,en;q=0.8' },
    signal: AbortSignal.timeout(20_000),
  });
  return { status: r.status, finalUrl: r.url, html: await r.text() };
}

const list: { name: string; urls: string[] }[] = JSON.parse(
  await readFile(new URL('../../config/careers-candidates.json', import.meta.url), 'utf8'),
);

for (const c of list) {
  const lines: string[] = [];
  for (const u of c.urls) {
    try {
      const { status, finalUrl, html } = await get(u);
      const hits = SIGNATURES.filter(([, re]) => re.test(html) || re.test(finalUrl)).map(([n, re]) => {
        const m = (finalUrl.match(re) || html.match(re)) ?? [];
        return m.length > 1 ? `${n}(${m.slice(1).join('|')})` : n;
      });
      // Enlaces que parecen llevar a ofertas o a la página de empleo
      const links = [...html.matchAll(/href="([^"#]+)"/g)]
        .map((m) => m[1])
        .filter((h) => /empleo|trabaja|careers?|jobs?|vacante|ofertas|talent|join|oposicion|convocatoria/i.test(h))
        .map((h) => { try { return new URL(h, finalUrl).toString(); } catch { return h; } })
        .filter((v, i, a) => a.indexOf(v) === i)
        .slice(0, 8);
      const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      lines.push(`  ${status} ${u} -> ${finalUrl}\n    plataformas: ${hits.join(', ') || '-'}\n    texto: ${text.length} chars\n    enlaces: ${links.join(' , ') || '-'}`);
    } catch (e: any) {
      lines.push(`  ERR ${u}: ${e?.message ?? e}`);
    }
  }
  console.log(`### ${c.name}\n${lines.join('\n')}\n`);
}
