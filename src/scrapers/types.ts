import type { Company } from '../lib/db.js';

// Lo que devuelve cualquier rastreador, venga de la plataforma que venga.
export interface RawOffer {
  external_id: string;          // identificador estable para detectar si es nueva
  title: string;
  location?: string | null;
  url?: string | null;
  description?: string | null;  // puede venir vacía y pedirse después con fetchDetail
  published_at?: string | null;
}

export interface Scraper {
  list(company: Company): Promise<RawOffer[]>;
  // Opcional: descarga la descripción completa de una oferta nueva.
  detail?(company: Company, offer: RawOffer): Promise<string | null>;
}

export const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36 asistente-carrera/0.1';

export async function getText(url: string, init: RequestInit = {}): Promise<string> {
  const res = await fetch(url, {
    ...init,
    headers: { 'user-agent': UA, 'accept-language': 'es-ES,es;q=0.9,en;q=0.8', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
  return res.text();
}

export async function getJson<T = any>(url: string, init: RequestInit = {}): Promise<T> {
  const txt = await getText(url, { ...init, headers: { accept: 'application/json', ...(init.headers ?? {}) } });
  return JSON.parse(txt) as T;
}

// Convierte HTML en texto legible (para descripciones).
export function htmlToText(html: string | null | undefined): string | null {
  if (!html) return null;
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}
