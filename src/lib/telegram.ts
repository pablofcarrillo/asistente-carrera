// Cliente mínimo de la Bot API de Telegram (sin librerías extra).
import { env } from './env.js';

export interface Button {
  text: string;
  data: string; // callback_data, máx. 64 bytes
}

type Keyboard = Button[][];

async function call(method: string, body: Record<string, unknown>): Promise<any> {
  const res = await fetch(`https://api.telegram.org/bot${env('TELEGRAM_BOT_TOKEN')}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json: any = await res.json();
  if (!json.ok) {
    throw new Error(`Telegram ${method} falló: ${json.description ?? res.status}`);
  }
  return json.result;
}

function keyboard(rows?: Keyboard) {
  if (!rows || rows.length === 0) return undefined;
  return {
    inline_keyboard: rows.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))),
  };
}

// Escapa texto para parse_mode HTML de Telegram.
export function esc(s: string | null | undefined): string {
  return (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Telegram corta los mensajes a 4096 caracteres: troceamos si hace falta.
function chunks(text: string, size = 3900): string[] {
  if (text.length <= size) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n', size);
    if (cut < size * 0.5) cut = size;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.trim()) out.push(rest);
  return out;
}

export async function send(text: string, buttons?: Keyboard, chatId = env('TELEGRAM_CHAT_ID')) {
  const parts = chunks(text);
  let last: any;
  for (let i = 0; i < parts.length; i++) {
    const isLast = i === parts.length - 1;
    last = await call('sendMessage', {
      chat_id: chatId,
      text: parts[i],
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: isLast ? keyboard(buttons) : undefined,
    });
  }
  return last;
}

export async function editButtons(chatId: number | string, messageId: number, buttons?: Keyboard) {
  return call('editMessageReplyMarkup', {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: keyboard(buttons) ?? { inline_keyboard: [] },
  });
}

export async function answerCallback(callbackId: string, text?: string) {
  return call('answerCallbackQuery', { callback_query_id: callbackId, text });
}

export async function typing(chatId = env('TELEGRAM_CHAT_ID')) {
  return call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => undefined);
}

export async function setWebhook(url: string, secret: string) {
  return call('setWebhook', {
    url,
    secret_token: secret,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: true,
  });
}
