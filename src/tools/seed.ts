// Sincroniza config/companies.json con la base de datos.
//   - Empresas nuevas: se insertan.
//   - Empresas existentes: se actualiza su web de empleo, plataforma, configuración y notas
//     (no se toca su estado ni lo que hayas cambiado desde el bot, como descartarla).
// Lo ejecuta GitHub Actions al cambiar el archivo (workflow "Sincronizar empresas").
import { readFile } from 'node:fs/promises';
import { db } from '../lib/db.js';

const list: any[] = JSON.parse(await readFile(new URL('../../config/companies.json', import.meta.url), 'utf8'));
const { data: existing, error } = await db().from('companies').select('id, name, careers_url, platform_config');
if (error) throw error;
const byName = new Map((existing ?? []).map((c) => [c.name.toLowerCase(), c]));

let inserted = 0, updated = 0;
for (const c of list) {
  const fields = {
    sector: c.sector ?? null,
    location: c.location ?? null,
    size: c.size ?? 'grande',
    careers_url: c.careers_url ?? null,
    platform: c.platform ?? 'por_verificar',
    platform_config: c.platform_config ?? {},
    backup_sources: c.backup_sources ?? [],
    priority: c.priority ?? 'normal',
    notes: c.notes ?? null,
  };
  const prev: any = byName.get(c.name.toLowerCase());
  if (prev) {
    const urlChanged = JSON.stringify(prev.platform_config?.url ?? prev.careers_url) !== JSON.stringify(fields.platform_config?.url ?? fields.careers_url);
    const { error: e } = await db().from('companies').update({ ...fields, ...(urlChanged ? { page_hash: null } : {}) }).eq('id', prev.id);
    if (e) throw e;
    updated++;
  } else {
    const { error: e } = await db().from('companies').insert({ name: c.name, status: 'activa', ...fields });
    if (e) throw e;
    inserted++;
  }
}
console.log(`Empresas: ${inserted} nuevas, ${updated} actualizadas.`);
