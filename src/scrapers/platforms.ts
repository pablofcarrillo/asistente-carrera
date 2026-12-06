// Conectores por plataforma de empleo. Uno por plataforma, no uno por empresa:
// cada empresa solo indica su plataforma y sus datos en platform_config.
import * as cheerio from 'cheerio';
import { XMLParser } from 'fast-xml-parser';
import { createHash } from 'node:crypto';
import type { Company } from '../lib/db.js';
import { Scraper, RawOffer, getJson, getText, htmlToText, UA } from './types.js';

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: false });
const decode = (v: any) =>
  v == null ? v : String(v)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
const asArray = <T>(x: T | T[] | undefined | null): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);

// --- Workday --------------------------------------------------------------
// platform_config: { "host": "indra.wd3.myworkdayjobs.com", "tenant": "indra", "site": "Careers" }
// (se sacan de la URL pública: https://<host>/<site>)
export const workday: Scraper = {
  async list(c) {
    const { host, tenant, site } = c.platform_config;
    const base = `https://${host}/wday/cxs/${tenant}/${site}`;
    const out: RawOffer[] = [];
    for (let offset = 0; offset < 200; offset += 20) {
      const res = await fetch(`${base}/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': UA },
        body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: c.platform_config.searchText ?? '' }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`Workday HTTP ${res.status}`);
      const data: any = await res.json();
      const posts: any[] = data.jobPostings ?? [];
      for (const p of posts) {
        out.push({
          external_id: p.externalPath,
          title: p.title,
          location: p.locationsText ?? null,
          url: `https://${host}/${site}${p.externalPath}`,
          published_at: null,
        });
      }
      if (posts.length < 20) break;
    }
    return out;
  },
  async detail(c, o) {
    const { host, tenant, site } = c.platform_config;
    const data: any = await getJson(`https://${host}/wday/cxs/${tenant}/${site}${o.external_id}`);
    return htmlToText(data?.jobPostingInfo?.jobDescription);
  },
};

// --- Greenhouse ------------------------------------------------------------
// platform_config: { "board": "nombreempresa" }
export const greenhouse: Scraper = {
  async list(c) {
    const data: any = await getJson(
      `https://boards-api.greenhouse.io/v1/boards/${c.platform_config.board}/jobs?content=true`,
    );
    return (data.jobs ?? []).map((j: any) => ({
      external_id: String(j.id),
      title: j.title,
      location: j.location?.name ?? null,
      url: j.absolute_url,
      description: htmlToText(cheerio.load(j.content ?? '').text()),
      published_at: j.updated_at ?? null,
    }));
  },
};

// --- Lever -------------------------------------------------------------------
// platform_config: { "company": "nombreempresa" }  (usa "eu": true si es api.eu.lever.co)
export const lever: Scraper = {
  async list(c) {
    const host = c.platform_config.eu ? 'api.eu.lever.co' : 'api.lever.co';
    const data: any[] = await getJson(`https://${host}/v0/postings/${c.platform_config.company}?mode=json`);
    return data.map((j) => ({
      external_id: j.id,
      title: j.text,
      location: j.categories?.location ?? null,
      url: j.hostedUrl,
      description: j.descriptionPlain ?? htmlToText(j.description),
      published_at: j.createdAt ? new Date(j.createdAt).toISOString() : null,
    }));
  },
};

// --- Personio (feed XML público) ---------------------------------------------
// platform_config: { "subdomain": "nombreempresa" }  -> https://nombreempresa.jobs.personio.de/xml
export const personio: Scraper = {
  async list(c) {
    const sub = c.platform_config.subdomain;
    const doc = xml.parse(await getText(`https://${sub}.jobs.personio.de/xml?language=es`));
    return asArray<any>(doc?.['workzag-jobs']?.position).map((p) => ({
      external_id: String(p.id),
      title: p.name,
      location: p.office ?? null,
      url: `https://${sub}.jobs.personio.de/job/${p.id}`,
      description: htmlToText(
        asArray<any>(p.jobDescriptions?.jobDescription)
          .map((d) => `${d.name ?? ''}\n${d.value ?? ''}`)
          .join('\n'),
      ),
      published_at: p.createdAt ?? null,
    }));
  },
};

// --- Teamtailor (RSS público) --------------------------------------------------
// platform_config: { "url": "https://empresa.teamtailor.com" }  (o su dominio propio)
export const teamtailor: Scraper = {
  async list(c) {
    const base = (c.platform_config.url ?? c.careers_url ?? '').replace(/\/$/, '');
    const doc = xml.parse(await getText(`${base}/jobs.rss`));
    return asArray<any>(doc?.rss?.channel?.item).map((it) => ({
      external_id: String(it.guid?.['#text'] ?? it.guid ?? it.link),
      title: decode(it.title),
      location: decode(it['tt:location'] ?? it.location ?? null),
      url: decode(it.link),
      description: htmlToText(decode(it.description)),
      published_at: it.pubDate ? new Date(it.pubDate).toISOString() : null,
    }));
  },
};

// --- SuccessFactors (portal de empleo de SAP) ----------------------------------
// Muchos portales SuccessFactors publican un feed RSS en /services/rss/job/?locale=es_ES
// platform_config: { "rss": "https://careers.empresa.com/services/rss/job/?locale=es_ES&keywords=" }
// Si no hay feed, usar platform "html" con selectores.
export const successfactors: Scraper = {
  async list(c) {
    const urls: string[] = [].concat(c.platform_config.rss ?? []);
    if (!urls.length) throw new Error('SuccessFactors sin "rss" en platform_config');
    const seen = new Map<string, RawOffer>();
    let failures = 0;
    for (const url of urls) {
      let doc: any;
      try {
        doc = xml.parse(await getText(url));
      } catch (e) {
        // Un fallo puntual en una de las búsquedas no tumba las demás
        failures++;
        if (failures === urls.length) throw e;
        continue;
      }
      for (const it of asArray<any>(doc?.rss?.channel?.item)) {
        const rawTitle = decode(it.title ?? '') as string;
        const id = String(decode(it.guid?.['#text'] ?? it.guid ?? it.link));
        if (seen.has(id)) continue;
        seen.set(id, {
          external_id: id,
          // El título suele venir como "Puesto (Ciudad, ES, 28000)": separamos la ubicación
          title: rawTitle.replace(/\s*\(([^()]*)\)\s*$/, '').trim(),
          location: (rawTitle.match(/\(([^()]*)\)\s*$/) ?? [])[1] ?? null,
          url: decode(it.link),
          description: htmlToText(decode(it.description)),
          published_at: it.pubDate ? new Date(it.pubDate).toISOString() : null,
        });
      }
    }
    return [...seen.values()];
  },
};

// --- HTML genérico ---------------------------------------------------------
// Para webs propias sin plataforma conocida.
// platform_config: {
//   "url": "https://empresa.com/empleo",          (por defecto, careers_url)
//   "item": "a.job-link",                         selector de cada oferta (enlace)
//   "title": ".title",                            opcional, dentro del item
//   "location": ".location",                      opcional
//   "linkPattern": "/empleo/"                     opcional: si no hay "item", enlaces cuya URL contenga esto
// }
export const html: Scraper = {
  async list(c) {
    const cfg = c.platform_config;
    const url = cfg.url ?? c.careers_url;
    if (!url) throw new Error('Sin URL de empleo');
    const $ = cheerio.load(await getText(url));
    const out: RawOffer[] = [];
    const seen = new Set<string>();

    const push = (href: string | undefined, title: string, location?: string | null) => {
      if (!href || !title) return;
      const abs = new URL(href, url).toString();
      if (seen.has(abs)) return;
      seen.add(abs);
      out.push({ external_id: abs, title: title.replace(/\s+/g, ' ').trim(), url: abs, location: location ?? null });
    };

    if (cfg.item) {
      $(cfg.item).each((_, el) => {
        const node = $(el);
        const a = node.is('a') ? node : node.find('a').first();
        const title = cfg.title ? node.find(cfg.title).first().text() : a.text() || node.text();
        const loc = cfg.location ? node.find(cfg.location).first().text() : null;
        push(a.attr('href'), title, loc);
      });
    } else if (cfg.linkPattern) {
      $('a[href]').each((_, el) => {
        const a = $(el);
        if ((a.attr('href') ?? '').includes(cfg.linkPattern)) push(a.attr('href'), a.text());
      });
    } else {
      throw new Error('HTML sin "item" ni "linkPattern" en platform_config');
    }
    return out.filter((o) => o.title.length > 3);
  },
  async detail(_c, o) {
    if (!o.url) return null;
    const $ = cheerio.load(await getText(o.url));
    $('script,style,nav,header,footer').remove();
    const main = $('main').text() || $('article').text() || $('body').text();
    return htmlToText(main)?.slice(0, 15000) ?? null;
  },
};

// --- Vigilancia de página ---------------------------------------------------
// Para organismos (CNI, INTA...) cuya página "Trabaja con nosotros" no es una lista
// estructurada: se guarda el texto y se avisa cuando cambia de forma relevante.
// platform_config: { "url": "...", "selector": "main" }
export function pageText(htmlStr: string, selector?: string): string {
  const $ = cheerio.load(htmlStr);
  $('script,style,nav,header,footer,noscript').remove();
  const txt = (selector ? $(selector).text() : '') || $('main').text() || $('body').text();
  return txt.replace(/\s+/g, ' ').trim();
}

export function hashText(t: string): string {
  return createHash('sha256').update(t).digest('hex');
}

// --- Eightfold (p. ej. Ericsson) ------------------------------------------------
// platform_config: { "host": "jobs.ericsson.com", "domain": "ericsson.com", "location": "Madrid" }
export const eightfold: Scraper = {
  async list(c) {
    const { host, domain, location } = c.platform_config;
    const out: RawOffer[] = [];
    for (let start = 0; start < 200; start += 50) {
      const q = new URLSearchParams({ domain, start: String(start), num: '50', location: location ?? '' });
      const data: any = await getJson(`https://${host}/api/apply/v2/jobs?${q}`);
      const pos: any[] = data.positions ?? [];
      for (const p of pos) {
        out.push({
          external_id: String(p.id),
          title: p.name,
          location: p.location ?? (p.locations ?? []).join('; '),
          url: p.canonicalPositionUrl ?? `https://${host}/careers/job/${p.id}`,
          description: htmlToText(p.job_description) ?? null,
        });
      }
      if (pos.length < 50) break;
    }
    return out;
  },
};

// --- Oracle Recruiting Cloud (p. ej. Nokia) ----------------------------------------
// platform_config: { "host": "jobs.nokia.com", "site": "CX_1", "keyword": "Spain" }
export const oracle: Scraper = {
  async list(c) {
    const { host, site, keyword } = c.platform_config;
    const finder = `findReqs;siteNumber=${site},limit=100,keyword="${keyword ?? ''}",sortBy=POSTING_DATES_DESC`;
    const url = `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=${encodeURIComponent(finder)}`;
    const data: any = await getJson(url);
    const reqs: any[] = data.items?.[0]?.requisitionList ?? [];
    return reqs.map((r) => ({
      external_id: String(r.Id),
      title: r.Title,
      location: r.PrimaryLocation ?? null,
      url: `https://${host}/en/sites/${site}/job/${r.Id}`,
      description: r.ShortDescriptionStr ?? null,
      published_at: r.PostedDate ?? null,
    }));
  },
};

// --- Phenom (p. ej. careers.thalesgroup.com) ---------------------------------------
// platform_config: { "host": "careers.thalesgroup.com", "lang": "en_global", "keywords": "Tres Cantos" }
export const phenom: Scraper = {
  async list(c) {
    const { host, lang, keywords, country } = c.platform_config;
    const res = await fetch(`https://${host}/widgets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': UA },
      body: JSON.stringify({
        lang: lang ?? 'en_global', deviceType: 'desktop', country: country ?? 'global', pageName: 'search-results',
        ddoKey: 'refineSearch', sortBy: 'Most recent', subsearch: '', from: 0, jobs: true, counts: true,
        all_fields: ['category', 'country', 'city', 'type'], size: 50, clearAll: false, jdsource: 'facets',
        isSliderEnable: false, pageId: 'page20', siteType: 'external', keywords: keywords ?? '', global: true,
        selected_fields: {}, locationData: {},
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) throw new Error(`Phenom HTTP ${res.status}`);
    const data: any = await res.json();
    const jobs: any[] = data?.refineSearch?.data?.jobs ?? [];
    return jobs.map((j) => ({
      external_id: String(j.jobId ?? j.reqId),
      title: j.title,
      location: j.location ?? [j.city, j.country].filter(Boolean).join(', '),
      url: `https://${host}/global/en/job/${j.jobId}`,
      description: j.descriptionTeaser ?? null,
      published_at: j.postedDate ?? null,
    }));
  },
};

export const SCRAPERS: Record<string, Scraper> = {
  phenom,
  eightfold,
  oracle,
  workday,
  greenhouse,
  lever,
  personio,
  teamtailor,
  successfactors,
  html,
};
