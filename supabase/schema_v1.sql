CREATE TABLE public.restaurants (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  name                jsonb NOT NULL,                        -- {"hy":..,"ru":..,"en":..}
  description         jsonb NOT NULL DEFAULT '{}'::jsonb,
  primary_language    text NOT NULL CHECK (primary_language IN ('hy', 'ru', 'en')),
  supported_languages text[] NOT NULL CHECK (cardinality(supported_languages) BETWEEN 1 AND 3),
  accent_color        text NOT NULL DEFAULT '#386641' CHECK (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  info                jsonb NOT NULL DEFAULT '{}'::jsonb,    -- address, hours, phone, email, website, about
  currency            text NOT NULL DEFAULT 'AMD' CHECK (currency ~ '^[A-Z]{3}$'),
  plan                text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'standard')),
  require_mfa         boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (primary_language = ANY (supported_languages))
);