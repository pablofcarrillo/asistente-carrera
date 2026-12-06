// Cómo se ve cada mensaje en Telegram. Todo en un sitio para cambiar el estilo fácil.
import { esc, Button } from './telegram.js';

export function offerCard(o: {
  id: string;
  title: string;
  company: string;
  location: string | null;
  url: string | null;
  score: number | null;
  score_reason: string | null;
  kind: string | null;
}): { text: string; buttons: Button[][] } {
  const bar = o.score == null ? '' : `<b>${o.score}/100</b> · `;
  const text = [
    `${bar}<b>${esc(o.title)}</b>`,
    `${esc(o.company)}${o.location ? ` · ${esc(o.location)}` : ''}${o.kind && o.kind !== 'desconocido' ? ` · ${esc(o.kind)}` : ''}`,
    o.score_reason ? `<i>${esc(o.score_reason)}</i>` : '',
    o.url ? `<a href="${esc(o.url)}">Ver la oferta original</a>` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    text,
    buttons: [
      [
        { text: 'Me interesa', data: `i:${o.id}` },
        { text: 'Descartar', data: `d:${o.id}` },
        { text: '¿Por qué?', data: `w:${o.id}` },
      ],
    ],
  };
}

export const DISCARD_REASONS: Record<string, string> = {
  norf: 'No es de RF o antenas',
  exp: 'Pide demasiada experiencia',
  zona: 'Fuera de mi zona',
  tipo: 'No me gusta este tipo de puesto',
  otro: 'Otro motivo (lo escribo)',
};

export function discardButtons(offerId: string): Button[][] {
  return Object.entries(DISCARD_REASONS).map(([code, label]) => [{ text: label, data: `r:${offerId}:${code}` }]);
}

export function draftButtons(draftId: string): Button[][] {
  return [
    [
      { text: 'Aprobar', data: `a:${draftId}` },
      { text: 'Pedir cambios', data: `c:${draftId}` },
      { text: 'Lo edito yo', data: `e:${draftId}` },
    ],
  ];
}

export function sentButton(applicationId: string): Button[][] {
  return [[{ text: 'Ya la he enviado', data: `s:${applicationId}` }]];
}
