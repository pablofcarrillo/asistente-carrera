# Asistente de carrera RF

> **EN:** A personal AI job-search agent for RF / antenna / SatCom internships. It crawls company career sites every hour, scores each new posting against an evolving candidate profile with Claude, and talks to the user through a Telegram bot: instant alerts, a morning digest, clarifying questions, and cover-letter drafts that are never sent without approval.

Asistente personal que busca prácticas de radiofrecuencia, antenas y comunicaciones por satélite. Revisa cada hora las páginas de empleo de las empresas del sector, entiende cada oferta con IA y habla contigo por Telegram: te avisa de lo que encaja, te pregunta cuando duda, aprende de tus respuestas y te prepara las candidaturas.

## Qué hace

- **Rastrea webs de empleo cada hora** (7:00–23:00) con un conector por plataforma, no uno por empresa: Workday, SuccessFactors, Teamtailor, Personio, Greenhouse, Lever, HTML genérico y vigilancia de páginas para organismos públicos sin lista estructurada.
- **Detecta solo lo nuevo** comparando identificadores de oferta, y **criba gratis** lo que no encaja (senior, fuera de zona, sin relación con RF) antes de gastar IA.
- **Puntúa cada oferta de 0 a 100** con un modelo pequeño y rápido, explicando el porqué en una línea. Distingue, por ejemplo, un puesto de diseño de antenas de uno de software que solo menciona "RF".
- **Avisa al momento** si una oferta pasa del umbral y manda un **resumen cada mañana** con el resto.
- **Pregunta cuando duda** ("Este puesto es de pruebas, no de diseño: ¿te interesa?") y **reescribe el perfil** del candidato con lo aprendido, así cada semana filtra mejor.
- **Prepara cartas y seguimientos** que el usuario aprueba, pide cambiar o edita. El sistema nunca envía nada por su cuenta.
- **Lee las alertas de empleo de LinkedIn** que llegan a Gmail, mediante un Apps Script que corre en la cuenta del usuario (`integrations/gmail-linkedin.gs`) y las envía a `api/ingest`. El bot nunca tiene acceso al correo.
- **Conversación libre** en Telegram con herramientas sobre la base de datos: "¿qué tengo pendiente?", "añade esta empresa", pegar el enlace de una oferta para que la analice…

## Arquitectura

```mermaid
flowchart LR
  subgraph Fuentes
    W[Webs de empleo<br/>Workday, SuccessFactors, ...]
    P[Páginas de organismos]
  end
  W --> R[Rastreador<br/>GitHub Actions, cada hora]
  P --> R
  R -- criba + puntuación --> AI[API de Claude<br/>Haiku / Sonnet]
  R --> DB[(Supabase<br/>Postgres + RLS)]
  DB <--> B[Bot de Telegram<br/>Vercel serverless]
  B <--> AI
  B <--> U((Usuario<br/>móvil))
  C[Cron diario<br/>Vercel] --> B
```

| Pieza | Tecnología | Archivo |
| --- | --- | --- |
| Rastreador | Node.js + TypeScript en GitHub Actions | `src/crawl.ts`, `.github/workflows/crawl.yml` |
| Conectores | fetch, cheerio, fast-xml-parser | `src/scrapers/platforms.ts` |
| Criba previa | reglas con palabras clave y zona | `src/lib/prefilter.ts` |
| IA | API de Claude (SDK oficial) | `src/lib/ai.ts` |
| Bot y conversación con herramientas | Vercel Functions + Bot API de Telegram | `api/telegram.ts`, `src/lib/bot.ts` |
| Resumen diario | Vercel Cron | `api/digest.ts`, `src/lib/digest.ts` |
| Aprendizaje del perfil | reescritura del perfil cada pocas opiniones | `src/lib/learn.ts` |
| Candidaturas y borradores | flujo aprobar / pedir cambios / editar | `src/lib/apply.ts` |
| Datos | Supabase (Postgres) | `supabase/schema.sql` |

## Decisiones de diseño

**Coste controlado.** Dos modelos según la tarea: uno pequeño para lo frecuente (puntuar, conversar) y uno mayor solo para redactar y reaprender el perfil. El perfil va en caché de prompt, cada oferta se puntúa una sola vez, hay criba previa sin IA y un tope de ofertas por pasada. El gasto real es de pocos euros al mes, con límite fijado en la consola de la API.

**Seguridad.**
- Ninguna clave en el código: todo va en variables de entorno de Vercel y secretos de GitHub.
- El webhook de Telegram comprueba una cabecera secreta y el bot solo responde a un chat autorizado.
- Todas las tablas tienen Row Level Security sin políticas: solo el servidor, con su clave, puede leer o escribir.
- El endpoint del cron exige un token.
- Los datos personales (perfil, CV) viven solo en la base de datos, nunca en el repositorio.

**El humano decide.** La IA filtra, explica y redacta, pero las candidaturas las envía siempre el usuario tras aprobarlas.

**Fiabilidad.** Cada pasada del rastreador queda registrada, y el resumen diario avisa si la web de alguna empresa lleva días sin poder leerse.

## Puesta en marcha

1. **Supabase:** crea un proyecto y ejecuta `supabase/schema.sql` en el SQL Editor. Opcionalmente, carga empresas de ejemplo con `supabase/seed_companies.sql`. Escribe tu perfil real en la tabla `profile`.
2. **Telegram:** crea un bot con @BotFather.
3. **Vercel:** importa el repositorio y define las variables de `.env.example`.
4. **Webhook:** `npm run set-webhook -- https://tu-proyecto.vercel.app`, y luego escribe `/start` al bot para obtener tu chat id (`TELEGRAM_CHAT_ID`).
5. **GitHub Actions:** añade como secretos `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID`.

Para configurar la web de empleo de una empresa, fija `careers_url`, `platform` y `platform_config` en la tabla `companies`. Puedes probar un conector sin gastar IA:

```bash
npm run test-scraper -- workday '{"host":"empresa.wd3.myworkdayjobs.com","tenant":"empresa","site":"Careers"}'
```

## Comandos del bot

- Botones en cada oferta: **Me interesa**, **Descartar** (con motivo) y **¿Por qué?**
- Borradores: **Aprobar**, **Pedir cambios**, **Lo edito yo** y **Ya la he enviado**.
- `/pausa` y `/seguir` para periodos de exámenes.
- Texto libre para consultar ofertas y candidaturas, añadir empresas o analizar un enlace.

## Licencia

MIT
