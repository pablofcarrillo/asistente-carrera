-- Esquema de la base de datos del asistente de carrera RF.
-- Ejecutar una vez en Supabase: SQL Editor -> pegar -> Run.
-- Todas las tablas tienen RLS activado y ninguna política: solo la
-- service role key (servidor) puede leer y escribir. Nada es público.

create extension if not exists pgcrypto;

-- Empresas y organismos objetivo ------------------------------------------
create table if not exists companies (
  id               uuid primary key default gen_random_uuid(),
  name             text not null unique,
  sector           text,
  location         text,
  size             text check (size in ('grande','mediana','pyme','organismo')) default 'grande',
  careers_url      text,                       -- su propia página de empleo (fuente principal)
  platform         text not null default 'por_verificar'
                   check (platform in ('workday','successfactors','teamtailor','personio',
                                       'greenhouse','lever','html','page_watch','none','por_verificar',
                                       'phenom','oracle','eightfold')),
  platform_config  jsonb not null default '{}'::jsonb,  -- tenant, site, selectores, etc.
  backup_sources   text[] not null default '{}',        -- BOE, DAT ETSIT, portales... (refuerzo)
  priority         text not null default 'normal' check (priority in ('alta','normal','baja')),
  status           text not null default 'activa' check (status in ('activa','propuesta','descartada','pausada')),
  page_hash        text,                       -- para platform = page_watch
  notes            text,
  last_ok_at       timestamptz,
  last_new_offer_at timestamptz,
  created_at       timestamptz not null default now()
);

-- Ofertas detectadas ---------------------------------------------------------
create table if not exists offers (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references companies(id) on delete cascade,
  external_id     text not null,
  title           text not null,
  location        text,
  url             text,
  description     text,
  published_at    timestamptz,
  first_seen_at   timestamptz not null default now(),
  prefilter_pass  boolean not null default true,
  score           int check (score between 0 and 100),
  score_reason    text,
  kind            text,                        -- prácticas / junior / experiencia / desconocido
  decision        text not null default 'pendiente'
                  check (decision in ('pendiente','interesa','descartada')),
  discard_reason  text,
  notified_at     timestamptz,
  in_digest_at    timestamptz,
  unique (company_id, external_id)
);
create index if not exists offers_seen_idx on offers (first_seen_at desc);

-- Candidaturas -------------------------------------------------------------
create table if not exists applications (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies(id) on delete cascade,
  offer_id      uuid references offers(id) on delete set null,   -- null = espontánea
  status        text not null default 'preparando'
                check (status in ('preparando','enviada','entrevista','rechazada','oferta','retirada')),
  applied_at    timestamptz,
  follow_up_at  timestamptz,
  contact       text,
  notes         text,
  created_at    timestamptz not null default now()
);

-- Borradores (cartas, CV, seguimientos). Nunca se envían solos. -------------
create table if not exists drafts (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid references applications(id) on delete cascade,
  kind            text not null check (kind in ('carta','cv','seguimiento','espontanea')),
  content         text not null,
  status          text not null default 'pendiente'
                  check (status in ('pendiente','aprobado','cambios','sustituido')),
  version         int not null default 1,
  created_at      timestamptz not null default now()
);

-- Perfil vivo: lo que buscas y lo que no. Lo usa la IA para puntuar. --------
create table if not exists profile (
  id          int primary key default 1 check (id = 1),
  content     text not null,      -- documento en texto que la IA lee y reescribe
  cv_text     text,               -- tu CV en texto, para las cartas
  updated_at  timestamptz not null default now()
);

-- Opiniones y respuestas: de aquí aprende el perfil -------------------------
create table if not exists feedback (
  id          uuid primary key default gen_random_uuid(),
  offer_id    uuid references offers(id) on delete set null,
  kind        text not null check (kind in ('interesa','descartada','respuesta','nota')),
  text        text,
  applied     boolean not null default false,   -- ya incorporado al perfil
  created_at  timestamptz not null default now()
);

-- Preguntas que el bot te hace cuando duda ----------------------------------
create table if not exists questions (
  id           uuid primary key default gen_random_uuid(),
  offer_id     uuid references offers(id) on delete cascade,
  question     text not null,
  answer       text,
  asked_at     timestamptz not null default now(),
  answered_at  timestamptz
);

-- Historial corto de conversación con el bot --------------------------------
create table if not exists messages (
  id          bigserial primary key,
  role        text not null check (role in ('user','assistant')),
  content     text not null,
  created_at  timestamptz not null default now()
);

-- Registro de cada pasada del rastreador ------------------------------------
create table if not exists crawl_runs (
  id            bigserial primary key,
  company_id    uuid references companies(id) on delete cascade,
  ok            boolean not null,
  offers_found  int not null default 0,
  new_offers    int not null default 0,
  error         text,
  ran_at        timestamptz not null default now()
);

-- Ajustes (zona, umbral, pausa, estado de conversación) ---------------------
create table if not exists settings (
  key    text primary key,
  value  jsonb not null
);

insert into settings (key, value) values
  ('zona', '{"nombre":"Madrid","terminos":["madrid","tres cantos","getafe","alcobendas","torrejón","torrejon","san fernando de henares","leganés","leganes","alcalá de henares","alcala de henares","las rozas","alcorcón","alcorcon","arganda","villanueva de la cañada","barajas","pozuelo","majadahonda","boadilla","san sebastián de los reyes","coslada","móstoles","mostoles","fuenlabrada","remote","remoto","híbrido","hibrido","spain","españa"]}'),
  ('umbral_aviso', '85'),
  ('umbral_resumen', '50'),
  ('pausa', 'false'),
  ('esperando', 'null')
on conflict (key) do nothing;

insert into profile (id, content) values (1,
'# Perfil de búsqueda
(Plantilla: sustitúyela por tu perfil real directamente en la tabla "profile" de Supabase,
 no en este archivo, para que tus datos no queden en el repositorio.)

## Qué busca
- Tipo de puesto, fecha de incorporación, sectores y zona.

## Formación y experiencia
- Estudios, proyectos relevantes y herramientas.

## Reglas aprendidas
(El bot añade aquí lo que aprende de tus respuestas.)
')
on conflict (id) do nothing;

alter table companies    enable row level security;
alter table offers       enable row level security;
alter table applications enable row level security;
alter table drafts       enable row level security;
alter table profile      enable row level security;
alter table feedback     enable row level security;
alter table questions    enable row level security;
alter table messages     enable row level security;
alter table crawl_runs   enable row level security;
alter table settings     enable row level security;
