/**
 * Asistente de carrera RF: lector de alertas de empleo de LinkedIn en Gmail.
 *
 * Se instala en https://script.google.com con tu cuenta de Google:
 *   1. Nuevo proyecto -> pega este archivo entero.
 *   2. Configuración del proyecto (rueda dentada) -> Propiedades del script -> añade:
 *        INGEST_URL     = https://TU-PROYECTO.vercel.app/api/ingest
 *        INGEST_SECRET  = el mismo valor que CRON_SECRET en Vercel
 *   3. Elige la función "instalar" y pulsa Ejecutar. Autoriza los permisos.
 *
 * Qué hace: cada hora busca correos NUEVOS de las alertas de empleo de LinkedIn,
 * saca de cada uno el puesto, la empresa, la ubicación y el enlace, y los manda al
 * asistente. Marca cada correo con la etiqueta "asistente/procesado" para no repetirlo.
 * Solo lee correos de LinkedIn Empleos; no toca ni envía nada más.
 */

const QUERY =
  'from:(jobalerts-noreply@linkedin.com OR jobs-noreply@linkedin.com) -label:asistente-procesado newer_than:7d';
const LABEL = 'asistente/procesado';
const BATCH = 5; // ofertas por llamada al asistente

function instalar() {
  // Borra disparadores antiguos de este script y crea uno cada hora
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('procesarAlertas').timeBased().everyHours(1).create();
  procesarAlertas(); // primera pasada ahora (últimos 7 días)
}

function procesarAlertas() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('INGEST_URL');
  const secret = props.getProperty('INGEST_SECRET');
  if (!url || !secret) throw new Error('Faltan INGEST_URL o INGEST_SECRET en las propiedades del script');

  const label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  const threads = GmailApp.search(QUERY, 0, 30);
  let total = 0;

  threads.forEach(function (thread) {
    const offers = [];
    thread.getMessages().forEach(function (msg) {
      parseLinkedInEmail(msg.getSubject(), msg.getPlainBody()).forEach(function (o) { offers.push(o); });
    });

    for (let i = 0; i < offers.length; i += BATCH) {
      const res = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + secret },
        payload: JSON.stringify({ offers: offers.slice(i, i + BATCH) }),
        muteHttpExceptions: true,
      });
      if (res.getResponseCode() !== 200) {
        console.error('El asistente respondió ' + res.getResponseCode() + ': ' + res.getContentText());
        return; // no se marca: se reintenta en la próxima hora
      }
      console.log(res.getContentText());
    }
    total += offers.length;
    thread.addLabel(label);
  });
  console.log('Correos: ' + threads.length + ' · ofertas enviadas: ' + total);
}

/**
 * Los correos de alertas traen bloques separados por guiones:
 *   Puesto / Empresa / Ubicación / ... / "Ver anuncio de empleo: https://www.linkedin.com/comm/jobs/view/1234/..."
 */
function parseLinkedInEmail(subject, body) {
  const out = [];
  const seen = {};
  const blocks = body.split(/\n-{10,}\n/);
  blocks.forEach(function (block) {
    const m = block.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/);
    if (!m || seen[m[1]]) return;
    const lines = block.split('\n').map(function (l) { return l.trim(); }).filter(function (l) {
      return l && !/^https?:/.test(l) && !/^Ver anuncio|^View job|^Solicitar|^Apply|antiguos empleados|personas estudiaron|contactos|alerta de empleo|job alert/i.test(l);
    });
    if (lines.length < 2) return;
    seen[m[1]] = true;
    out.push({
      source: 'linkedin',
      job_id: m[1],
      title: lines[0],
      company: lines[1],
      location: lines[2] || '',
      url: 'https://www.linkedin.com/jobs/view/' + m[1] + '/',
    });
  });

  // Correos de una sola oferta ("Puesto en Empresa") sin bloques reconocibles
  if (out.length === 0) {
    const id = (body.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/) || [])[1];
    const s = subject.replace(/^#\w+\s*\|\s*/, '').replace(/^(Podrías encajar bien en el puesto de|Empleo de)\s+/i, '');
    const parts = s.split(/\s+en\s+(?=[^]*$)/);
    if (id && parts.length >= 2) {
      out.push({
        source: 'linkedin',
        job_id: id,
        title: parts.slice(0, -1).join(' en ').trim(),
        company: parts[parts.length - 1].replace(/\s+-\s+\d+.*$/, '').trim(),
        location: '',
        url: 'https://www.linkedin.com/jobs/view/' + id + '/',
      });
    }
  }
  return out;
}
