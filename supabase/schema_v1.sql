-- =====================================================================
-- Restaurant Platform: schema v1
--
-- Roles
--   guest  (anon, no account): reads the published menu, places orders,
--          tracks its own order and cancels it with the order secret,
--          leaves reviews.
--   staff  (account, role 'staff'): sees orders, moves statuses, cancels
--          with a reason.
--   owner  (account, role 'owner'): menu, tables, staff, restaurant info.
--          Menu writes and publishing need a 2FA session (aal2) while
--          restaurants.require_mfa is true.
--
-- Use: fresh Supabase project, SQL Editor, run once.
-- For the live database apply only the differences, never this whole file.
--
-- Settings made by hand in the Supabase dashboard (not in SQL):
--   Authentication -> Sign In / Providers:
--     "Allow new users to sign up"   OFF  (accounts are created by the platform admin)
--     "Allow anonymous sign-ins"     OFF
--     "Confirm email"                ON
--   Authentication -> Attack Protection:
--     Captcha                        OFF  (until it is wired into the login forms)
--   Email provider:
--     Minimum password length        12
--     Leaked password protection     not available on the Free plan (accepted risk)
-- =====================================================================
BEGIN;

-- 0. Extensions and private settings ----------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.private_settings (
  key   text PRIMARY KEY,
  value text NOT NULL
);
ALTER TABLE public.private_settings ENABLE ROW LEVEL SECURITY;   -- no policies: no API access
INSERT INTO public.private_settings (key, value)
VALUES ('rate_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
ON CONFLICT (key) DO NOTHING;

-- 1. Restaurants --------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.restaurants (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  name                jsonb NOT NULL CHECK (jsonb_typeof(name) = 'object'),
  description         jsonb NOT NULL DEFAULT '{}'::jsonb,
  primary_language    text NOT NULL CHECK (primary_language IN ('hy', 'ru', 'en')),
  supported_languages text[] NOT NULL CHECK (cardinality(supported_languages) BETWEEN 1 AND 3),
  accent_color        text NOT NULL DEFAULT '#386641' CHECK (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  currency            text NOT NULL DEFAULT 'AMD' CHECK (currency ~ '^[A-Z]{3}$'),
  info                jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(info) = 'object'),
  plan                text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'standard')),
  require_mfa         boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (primary_language = ANY (supported_languages))
);

CREATE TABLE IF NOT EXISTS public.restaurant_members (
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('owner', 'staff')),
  PRIMARY KEY (restaurant_id, user_id)
);

-- A table is a label plus a QR token. No limits on tables or devices.
CREATE TABLE IF NOT EXISTS public.restaurant_tables (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  label         text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 20),
  token         text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, label)
);

-- 2. Menu ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.menus (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  version       integer NOT NULL DEFAULT 1 CHECK (version > 0),
  status        text NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft', 'published', 'archived')),
  published_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id    uuid NOT NULL REFERENCES public.menus(id) ON DELETE CASCADE,
  source_id  text,
  name       jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.subcategories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id     uuid NOT NULL REFERENCES public.menus(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  source_id   text,
  name        jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order  integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.menu_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id        uuid NOT NULL REFERENCES public.menus(id) ON DELETE CASCADE,
  category_id    uuid NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  subcategory_id uuid REFERENCES public.subcategories(id) ON DELETE SET NULL,
  source_id      text,
  name           jsonb NOT NULL DEFAULT '{}'::jsonb,
  description    jsonb NOT NULL DEFAULT '{}'::jsonb,
  price          numeric,
  currency       text NOT NULL DEFAULT 'AMD',
  image          text,
  is_available   boolean NOT NULL DEFAULT true,
  stock_status   text NOT NULL DEFAULT 'available'
                 CHECK (stock_status IN ('available', 'low', 'out')),
  sort_order     integer NOT NULL DEFAULT 0
);

-- Existing rows (if any) take their status from is_available.
UPDATE public.menu_items
   SET stock_status = CASE WHEN is_available THEN 'available' ELSE 'out' END
 WHERE stock_status IS NULL;

CREATE TABLE IF NOT EXISTS public.item_variants (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id    uuid NOT NULL REFERENCES public.menus(id) ON DELETE CASCADE,
  item_id    uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
  source_id  text,
  name       jsonb NOT NULL DEFAULT '{}'::jsonb,
  price      numeric NOT NULL,
  currency   text NOT NULL DEFAULT 'AMD',
  sort_order integer NOT NULL DEFAULT 0
);

-- Change journal for menu, tables and staff. Tokens never enter it.
CREATE TABLE IF NOT EXISTS public.menu_audit (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id uuid,
  user_id       uuid,
  table_name    text NOT NULL,
  action        text NOT NULL,
  row_id        text,
  old_row       jsonb,
  new_row       jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS menu_audit_restaurant_idx
  ON public.menu_audit (restaurant_id, created_at DESC);

-- 3. Orders, history, reviews ------------------------------------------
CREATE TABLE IF NOT EXISTS public.orders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  order_number  integer NOT NULL,
  table_id      uuid REFERENCES public.restaurant_tables(id) ON DELETE SET NULL,
  table_label   text NOT NULL CHECK (char_length(table_label) BETWEEN 1 AND 20),
  fulfillment   text NOT NULL CHECK (fulfillment IN ('dine_in', 'takeaway')),
  status        text NOT NULL DEFAULT 'new'
                CHECK (status IN ('new', 'preparing', 'ready', 'served', 'cancelled')),
  note          text CHECK (note IS NULL OR char_length(note) <= 300),
  currency      text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total         numeric(12, 2) NOT NULL CHECK (total >= 0),
  secret_hash   text NOT NULL,               -- sha256 of the guest secret; the secret itself is never stored
  request_id    uuid,                        -- makes a retry safe
  client_hash   text,                        -- keyed hash of the caller, for anti-spam
  cancel_reason text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 300),
  cancelled_by  text CHECK (cancelled_by IN ('guest', 'staff')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, order_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS orders_request_uidx
  ON public.orders (restaurant_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_board_idx  ON public.orders (restaurant_id, status, created_at);
CREATE INDEX IF NOT EXISTS orders_table_idx  ON public.orders (table_id, created_at);
CREATE INDEX IF NOT EXISTS orders_client_idx ON public.orders (restaurant_id, client_hash, created_at);

CREATE TABLE IF NOT EXISTS public.order_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  item_source_id text NOT NULL,
  name           jsonb NOT NULL,             -- snapshot: later menu edits do not rewrite history
  variant_name   jsonb,
  unit_price     numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
  quantity       integer NOT NULL CHECK (quantity BETWEEN 1 AND 20)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON public.order_items (order_id);

-- Every status change, with who and why. Kept with the order for 90 days.
CREATE TABLE IF NOT EXISTS public.order_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id    uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  from_status text,
  to_status   text NOT NULL,
  actor       text NOT NULL CHECK (actor IN ('guest', 'staff', 'system')),
  actor_user  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reason      text CHECK (reason IS NULL OR char_length(reason) <= 300),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_order_idx ON public.order_events (order_id, created_at);

-- Restaurant review: goes to the restaurant, stored with the order.
CREATE TABLE IF NOT EXISTS public.restaurant_reviews (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  rating     smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text       text CHECK (text IS NULL OR char_length(text) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Menu review: published on our site, only after moderation.
CREATE TABLE IF NOT EXISTS public.menu_reviews (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  rating     smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text       text CHECK (text IS NULL OR char_length(text) <= 1000),
  published  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Helper functions ----------------------------------------------------
-- Used inside RLS policies and triggers. Not part of the public API:
-- anon is revoked below (section 11).
CREATE OR REPLACE FUNCTION public.is_owner_of(p_restaurant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.restaurant_members m
                 WHERE m.restaurant_id = p_restaurant AND m.user_id = auth.uid() AND m.role = 'owner')
$$;

CREATE OR REPLACE FUNCTION public.is_staff_of(p_restaurant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.restaurant_members m
                 WHERE m.restaurant_id = p_restaurant AND m.user_id = auth.uid()
                   AND m.role IN ('owner', 'staff'))
$$;

-- Owner AND, while require_mfa is on, a 2FA session (aal2).
-- A stolen password alone cannot change the menu.
CREATE OR REPLACE FUNCTION public.owner_can_write(p_restaurant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_owner_of(p_restaurant)
     AND ( NOT coalesce((SELECT r.require_mfa FROM public.restaurants r WHERE r.id = p_restaurant), true)
           OR coalesce(auth.jwt() ->> 'aal', '') = 'aal2' )
$$;

CREATE OR REPLACE FUNCTION public.menu_restaurant(p_menu uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT restaurant_id FROM public.menus WHERE id = p_menu
$$;

CREATE OR REPLACE FUNCTION public.menu_published(p_menu uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.menus WHERE id = p_menu AND status = 'published')
$$;

-- i18n JSON: {"hy": "...", "ru": "...", "en": "..."}, strings only
CREATE OR REPLACE FUNCTION public.valid_i18n(v jsonb, p_max integer, p_required boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT v IS NOT NULL
     AND jsonb_typeof(v) = 'object'
     AND char_length(v::text) <= p_max
     AND NOT EXISTS (SELECT 1 FROM jsonb_each(v) e
                     WHERE e.key NOT IN ('hy', 'ru', 'en') OR jsonb_typeof(e.value) <> 'string')
     AND ( NOT p_required
           OR EXISTS (SELECT 1 FROM jsonb_each_text(v) e WHERE btrim(e.value) <> '') )
$$;

-- Allowed status changes. Mirrors src/utils/orderStatus.js: change both together.
CREATE OR REPLACE FUNCTION public.allowed_transition(p_from text, p_to text, p_actor text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_actor = 'guest' THEN
         p_to = 'cancelled' AND p_from IN ('new', 'preparing')
    WHEN p_actor = 'staff' THEN
         (p_from = 'new'       AND p_to IN ('preparing', 'cancelled'))
      OR (p_from = 'preparing' AND p_to IN ('ready', 'cancelled'))
      OR (p_from = 'ready'     AND p_to IN ('served', 'cancelled'))
    ELSE false
  END
$$;

-- Checks the guest secret. A missing order and a wrong secret give the same
-- error, so nobody can probe which order ids exist.
CREATE OR REPLACE FUNCTION public.check_guest(p_order uuid, p_secret text)
RETURNS public.orders LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE o public.orders;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order;
  IF NOT FOUND OR o.secret_hash <> encode(digest(coalesce(p_secret, ''), 'sha256'), 'hex') THEN
    RAISE EXCEPTION 'not_found';
  END IF;
  RETURN o;
END $$;

-- 5. Triggers ------------------------------------------------------------
-- Staff and guests cannot change identity, plan or the 2FA switch.
CREATE OR REPLACE FUNCTION public.protect_restaurant()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated')
     AND ( NEW.id IS DISTINCT FROM OLD.id OR NEW.slug IS DISTINCT FROM OLD.slug
        OR NEW.plan IS DISTINCT FROM OLD.plan
        OR NEW.require_mfa IS DISTINCT FROM OLD.require_mfa ) THEN
    RAISE EXCEPTION 'restricted_column';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_restaurant ON public.restaurants;
CREATE TRIGGER protect_restaurant BEFORE UPDATE ON public.restaurants
  FOR EACH ROW EXECUTE FUNCTION public.protect_restaurant();

-- The token is created by the database and changed only by rotate_table_token().
CREATE OR REPLACE FUNCTION public.guard_table_token()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.token := replace(gen_random_uuid()::text, '-', '');
    NEW.label := btrim(NEW.label);
  ELSIF NEW.token IS DISTINCT FROM OLD.token
        AND coalesce(current_setting('app.rotating', true), '') <> 'on' THEN
    NEW.token := OLD.token;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_table_token ON public.restaurant_tables;
CREATE TRIGGER guard_table_token BEFORE INSERT OR UPDATE ON public.restaurant_tables
  FOR EACH ROW EXECUTE FUNCTION public.guard_table_token();

CREATE OR REPLACE FUNCTION public.log_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_new  jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  v_old  jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  v_rest uuid;
BEGIN
  IF TG_TABLE_NAME IN ('restaurant_tables', 'restaurant_members') THEN
    v_rest := coalesce(v_new ->> 'restaurant_id', v_old ->> 'restaurant_id')::uuid;
  ELSE
    v_rest := public.menu_restaurant(coalesce(v_new ->> 'menu_id', v_old ->> 'menu_id')::uuid);
  END IF;

  IF TG_TABLE_NAME = 'restaurant_tables' THEN
    v_new := v_new - 'token';
    v_old := v_old - 'token';
  END IF;

  INSERT INTO public.menu_audit (restaurant_id, user_id, table_name, action, row_id, old_row, new_row)
  VALUES (v_rest, auth.uid(), TG_TABLE_NAME, TG_OP,
          coalesce(v_new ->> 'id', v_old ->> 'id'), v_old, v_new);
  RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categories', 'subcategories', 'menu_items', 'item_variants',
                           'restaurant_tables', 'restaurant_members'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS log_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER log_change AFTER INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.log_change()', t);
  END LOOP;
END $$;

-- 6. Data validation (NOT VALID: applies to new and changed rows only) ----
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('categories',    'chk_categories_name',    'public.valid_i18n(name, 300, true)'),
    ('subcategories', 'chk_subcategories_name', 'public.valid_i18n(name, 300, true)'),
    ('menu_items',    'chk_items_name',         'public.valid_i18n(name, 300, true)'),
    ('menu_items',    'chk_items_description',  'description IS NULL OR public.valid_i18n(description, 1500, false)'),
    ('menu_items',    'chk_items_price',        'price IS NULL OR (price >= 0 AND price <= 100000000)'),
    ('menu_items',    'chk_items_currency',     $c$currency ~ '^[A-Z]{3}$'$c$),
    ('menu_items',    'chk_items_image',        $c$image IS NULL OR (image ~ '^https://' AND char_length(image) <= 500)$c$),
    ('item_variants', 'chk_variants_name',      'public.valid_i18n(name, 300, true)'),
    ('item_variants', 'chk_variants_price',     'price >= 0 AND price <= 100000000'),
    ('item_variants', 'chk_variants_currency',  $c$currency ~ '^[A-Z]{3}$'$c$)
  ) AS v(tbl, cname, expr)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = c.cname AND conrelid = ('public.' || c.tbl)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID', c.tbl, c.cname, c.expr);
    END IF;
  END LOOP;
END $$;

-- 7. Guest: place, read, cancel, review ----------------------------------
-- The only way a guest creates an order. Prices come from the database; the
-- response contains the guest secret exactly once.
CREATE OR REPLACE FUNCTION public.place_order(
  p_slug text, p_table_token text, p_fulfillment text, p_note text,
  p_items jsonb, p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  r          record;
  t          record;
  ex         record;
  v_menu     uuid;
  v_num      integer;
  v_order    uuid;
  v_secret   text := encode(gen_random_bytes(24), 'hex');
  v_total    numeric(12, 2) := 0;
  v_lines    jsonb := '[]'::jsonb;
  line       jsonb;
  mi         record;
  vr         record;
  v_qty      integer;
  v_price    numeric;
  v_cur      text;
  v_vname    jsonb;
  v_headers  jsonb;
  v_ip       text;
  v_client   text;
BEGIN
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'invalid_request'; END IF;
  IF p_fulfillment NOT IN ('dine_in', 'takeaway') THEN RAISE EXCEPTION 'invalid_request'; END IF;

  SELECT id, currency, plan INTO r FROM public.restaurants WHERE slug = p_slug;
  IF NOT FOUND THEN RAISE EXCEPTION 'restaurant_not_found'; END IF;
  IF r.plan <> 'standard' THEN RAISE EXCEPTION 'plan_not_allowed'; END IF;

  -- one order at a time per restaurant: consistent limits and numbering
  PERFORM pg_advisory_xact_lock(hashtext(r.id::text));

  -- a retry of the same submission returns the same order, without a new secret
  SELECT o.id, o.order_number, o.total, o.currency, o.table_label INTO ex
    FROM public.orders o WHERE o.restaurant_id = r.id AND o.request_id = p_request_id;
  IF FOUND THEN
    RETURN jsonb_build_object('order_id', ex.id, 'order_number', ex.order_number,
      'total', ex.total, 'currency', ex.currency, 'table_label', ex.table_label,
      'already_placed', true);
  END IF;

  -- the table comes from the QR token, never from free text
  SELECT id, label INTO t FROM public.restaurant_tables
   WHERE restaurant_id = r.id AND token = p_table_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_table_token'; END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'invalid_items';
  END IF;

  -- caller fingerprint: keyed hash, best effort
  BEGIN
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  EXCEPTION WHEN others THEN
    v_headers := '{}'::jsonb;
  END;
  v_ip := coalesce(nullif(v_headers ->> 'cf-connecting-ip', ''),
                   nullif(btrim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
                   'unknown');
  v_client := md5(v_ip || coalesce((SELECT value FROM public.private_settings WHERE key = 'rate_secret'), ''));

  -- anti-spam limits
  IF (SELECT count(*) FROM public.orders
       WHERE table_id = t.id AND status IN ('new', 'preparing', 'ready')) >= 3 THEN
    RAISE EXCEPTION 'table_busy';
  END IF;
  IF (SELECT count(*) FROM public.orders
       WHERE table_id = t.id AND created_at > now() - interval '1 hour') >= 12 THEN
    RAISE EXCEPTION 'rate_limited';
  END IF;
  IF (SELECT count(*) FROM public.orders
       WHERE restaurant_id = r.id AND client_hash = v_client
         AND created_at > now() - interval '10 minutes') >= 40 THEN
    RAISE EXCEPTION 'rate_limited';
  END IF;
  IF (SELECT count(*) FROM public.orders WHERE restaurant_id = r.id AND status = 'new') >= 60 THEN
    RAISE EXCEPTION 'restaurant_busy';
  END IF;

  SELECT id INTO v_menu FROM public.menus
   WHERE restaurant_id = r.id AND status = 'published'
   ORDER BY version DESC LIMIT 1;
  IF v_menu IS NULL THEN RAISE EXCEPTION 'menu_not_published'; END IF;

  FOR line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    BEGIN
      v_qty := (line ->> 'qty')::integer;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'invalid_items';
    END;
    IF v_qty IS NULL OR v_qty NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'invalid_items'; END IF;

    SELECT * INTO mi FROM public.menu_items
    WHERE menu_id = v_menu AND source_id = (line ->> 'item');
    IF NOT FOUND OR mi.stock_status = 'out' THEN RAISE EXCEPTION 'item_unavailable'; END IF;

    IF nullif(line ->> 'variant', '') IS NOT NULL THEN
      SELECT * INTO vr FROM public.item_variants
       WHERE menu_id = v_menu AND item_id = mi.id AND source_id = (line ->> 'variant');
      IF NOT FOUND THEN RAISE EXCEPTION 'item_unavailable'; END IF;
      v_price := vr.price; v_cur := vr.currency; v_vname := vr.name;
    ELSE
      IF EXISTS (SELECT 1 FROM public.item_variants WHERE item_id = mi.id) THEN
        RAISE EXCEPTION 'invalid_items';
      END IF;
      IF mi.price IS NULL THEN RAISE EXCEPTION 'invalid_items'; END IF;
      v_price := mi.price; v_cur := mi.currency; v_vname := NULL;
    END IF;

    IF v_cur IS DISTINCT FROM r.currency THEN RAISE EXCEPTION 'invalid_items'; END IF;

    v_total := v_total + v_price * v_qty;
    v_lines := v_lines || jsonb_build_object(
      'item_source_id', mi.source_id, 'name', mi.name, 'variant_name', v_vname,
      'unit_price', v_price, 'quantity', v_qty);
  END LOOP;

  SELECT coalesce(max(o.order_number), 0) + 1 INTO v_num
    FROM public.orders o WHERE o.restaurant_id = r.id;

  INSERT INTO public.orders (restaurant_id, order_number, table_id, table_label, fulfillment,
                             status, note, currency, total, secret_hash, request_id, client_hash)
  VALUES (r.id, v_num, t.id, t.label, p_fulfillment, 'new',
          nullif(left(btrim(coalesce(p_note, '')), 300), ''),
          r.currency, v_total,
          encode(digest(v_secret, 'sha256'), 'hex'), p_request_id, v_client)
  RETURNING id INTO v_order;

  INSERT INTO public.order_items (order_id, item_source_id, name, variant_name, unit_price, quantity)
  SELECT v_order, x.item_source_id, x.name, x.variant_name, x.unit_price, x.quantity
    FROM jsonb_to_recordset(v_lines) AS x(
      item_source_id text, name jsonb, variant_name jsonb, unit_price numeric, quantity integer);

  INSERT INTO public.order_events (order_id, from_status, to_status, actor)
  VALUES (v_order, NULL, 'new', 'guest');

  RETURN jsonb_build_object('order_id', v_order, 'order_number', v_num,
    'total', v_total, 'currency', r.currency, 'table_label', t.label,
    'guest_secret', v_secret);
END $$;

-- Order details for the guest. Requires the secret.
CREATE OR REPLACE FUNCTION public.get_guest_order(p_order uuid, p_secret text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE o public.orders;
BEGIN
  o := public.check_guest(p_order, p_secret);
  RETURN jsonb_build_object(
    'order_number', o.order_number,
    'table_label', o.table_label,
    'fulfillment', o.fulfillment,
    'status', o.status,
    'total', o.total,
    'currency', o.currency,
    'cancel_reason', o.cancel_reason,
    'cancelled_by', o.cancelled_by,
    'can_cancel', public.allowed_transition(o.status, 'cancelled', 'guest'),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'name', i.name, 'variant', i.variant_name,
                 'unit_price', i.unit_price, 'quantity', i.quantity)
                 ORDER BY i.id), '[]'::jsonb)
                FROM public.order_items i WHERE i.order_id = o.id),
    'updated_at', o.updated_at);
END $$;

-- Guest cancels their own order. The reason is required.
CREATE OR REPLACE FUNCTION public.guest_cancel_order(p_order uuid, p_secret text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  o     public.orders;
  v_why text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
BEGIN
  PERFORM public.check_guest(p_order, p_secret);
  SELECT * INTO o FROM public.orders WHERE id = p_order FOR UPDATE;

  IF v_why IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF NOT public.allowed_transition(o.status, 'cancelled', 'guest') THEN
    RAISE EXCEPTION 'cancel_not_allowed';
  END IF;

  UPDATE public.orders
     SET status = 'cancelled', cancelled_by = 'guest', cancel_reason = v_why, updated_at = now()
   WHERE id = p_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor, reason)
  VALUES (p_order, o.status, 'cancelled', 'guest', v_why);
END $$;

-- Guest reviews, after the order is served or cancelled. One review of each kind per order.
CREATE OR REPLACE FUNCTION public.submit_reviews(
  p_order uuid, p_secret text,
  p_restaurant_rating integer, p_restaurant_text text,
  p_menu_rating integer, p_menu_text text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE o public.orders;
BEGIN
  o := public.check_guest(p_order, p_secret);
  IF o.status NOT IN ('served', 'cancelled') THEN RAISE EXCEPTION 'review_not_allowed'; END IF;

  IF p_restaurant_rating IS NOT NULL THEN
    INSERT INTO public.restaurant_reviews (order_id, rating, text)
    VALUES (p_order, p_restaurant_rating, nullif(left(btrim(coalesce(p_restaurant_text, '')), 1000), ''));
  END IF;

  IF p_menu_rating IS NOT NULL THEN
    INSERT INTO public.menu_reviews (order_id, rating, text)
    VALUES (p_order, p_menu_rating, nullif(left(btrim(coalesce(p_menu_text, '')), 1000), ''));
  END IF;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'already_reviewed';
END $$;

-- 8. Staff: order status and history --------------------------------------
-- Staff move an order forward. Cancelling requires a reason.
CREATE OR REPLACE FUNCTION public.set_order_status(p_order uuid, p_to text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o     public.orders;
  v_why text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND OR NOT public.is_staff_of(o.restaurant_id) THEN RAISE EXCEPTION 'not_allowed'; END IF;

  IF p_to = 'cancelled' AND v_why IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF NOT public.allowed_transition(o.status, p_to, 'staff') THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;

  UPDATE public.orders
     SET status = p_to,
         cancel_reason = CASE WHEN p_to = 'cancelled' THEN v_why ELSE NULL END,
         cancelled_by  = CASE WHEN p_to = 'cancelled' THEN 'staff' ELSE NULL END,
         updated_at = now()
   WHERE id = p_order;

  INSERT INTO public.order_events (order_id, from_status, to_status, actor, actor_user, reason)
  VALUES (p_order, o.status, p_to, 'staff', auth.uid(), v_why);
END $$;

-- Deletes orders older than 90 days (their history goes with them).
-- Called by pg_cron as the database owner; not callable by API roles.
CREATE OR REPLACE FUNCTION public.purge_old_orders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  DELETE FROM public.orders WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- 9. Owner: staff, tables, menu, restaurant info ----------------------------
CREATE OR REPLACE FUNCTION public.list_staff(p_restaurant uuid)
RETURNS TABLE (user_id uuid, email text, role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_owner_of(p_restaurant) THEN RAISE EXCEPTION 'not_allowed'; END IF;
  RETURN QUERY
    SELECT m.user_id, u.email::text, m.role
      FROM public.restaurant_members m
      JOIN auth.users u ON u.id = m.user_id
     WHERE m.restaurant_id = p_restaurant
     ORDER BY m.role, u.email;
END $$;

CREATE OR REPLACE FUNCTION public.add_staff(p_restaurant uuid, p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid;
BEGIN
  IF NOT public.owner_can_write(p_restaurant) THEN RAISE EXCEPTION 'not_allowed'; END IF;
  SELECT id INTO v_user FROM auth.users WHERE lower(email) = lower(btrim(p_email));
  IF v_user IS NULL THEN RAISE EXCEPTION 'user_not_found'; END IF;
  IF EXISTS (SELECT 1 FROM public.restaurant_members
              WHERE restaurant_id = p_restaurant AND user_id = v_user) THEN
    RAISE EXCEPTION 'already_member';
  END IF;
  INSERT INTO public.restaurant_members (restaurant_id, user_id, role)
  VALUES (p_restaurant, v_user, 'staff');
END $$;

CREATE OR REPLACE FUNCTION public.remove_staff(p_restaurant uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.owner_can_write(p_restaurant) THEN RAISE EXCEPTION 'not_allowed'; END IF;
  DELETE FROM public.restaurant_members
   WHERE restaurant_id = p_restaurant AND user_id = p_user AND role = 'staff';
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.rotate_table_token(p_table uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_rest  uuid;
  v_token text := replace(gen_random_uuid()::text, '-', '');
BEGIN
  SELECT restaurant_id INTO v_rest FROM public.restaurant_tables WHERE id = p_table;
  IF v_rest IS NULL OR NOT public.owner_can_write(v_rest) THEN RAISE EXCEPTION 'not_allowed'; END IF;
  PERFORM set_config('app.rotating', 'on', true);
  UPDATE public.restaurant_tables SET token = v_token WHERE id = p_table;
  PERFORM set_config('app.rotating', 'off', true);
  RETURN v_token;
END $$;

-- Publishing: owner with 2FA (owner_can_write), draft menus only.
-- The previously published menu of the restaurant is archived, so there is
-- never more than one published menu.
CREATE OR REPLACE FUNCTION public.publish_menu(p_menu_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_restaurant_id uuid;
  v_status        text;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT m.restaurant_id, m.status
    INTO v_restaurant_id, v_status
    FROM public.menus AS m
   WHERE m.id = p_menu_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Menu not found';
  END IF;

  IF NOT public.owner_can_write(v_restaurant_id) THEN
    RAISE EXCEPTION 'Owner permission required';
  END IF;

  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft menus can be published';
  END IF;

  UPDATE public.menus
     SET status = 'archived'
   WHERE restaurant_id = v_restaurant_id
     AND status = 'published';

  UPDATE public.menus
     SET status = 'published',
         published_at = now()
   WHERE id = p_menu_id;
END $$;

-- Draft menu: create one, or copy the published menu into it (once).
CREATE OR REPLACE FUNCTION public.create_draft_menu(p_restaurant uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id      uuid;
  v_version integer;
BEGIN
  IF NOT public.owner_can_write(p_restaurant) THEN RAISE EXCEPTION 'not_allowed'; END IF;

  SELECT id INTO v_id FROM public.menus
   WHERE restaurant_id = p_restaurant AND status = 'draft'
   ORDER BY version DESC LIMIT 1;
  IF FOUND THEN RETURN v_id; END IF;

  SELECT coalesce(max(version), 0) + 1 INTO v_version
    FROM public.menus WHERE restaurant_id = p_restaurant;

  INSERT INTO public.menus (restaurant_id, version, status)
  VALUES (p_restaurant, v_version, 'draft')
  RETURNING id INTO v_id;

  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.copy_menu_to_draft(p_restaurant uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_draft    uuid;
  v_src      uuid;
  c          record;
  s          record;
  i          record;
  v_new_cat  uuid;
  v_new_sub  uuid;
  v_new_item uuid;
BEGIN
  v_draft := public.create_draft_menu(p_restaurant);

  IF EXISTS (SELECT 1 FROM public.categories WHERE menu_id = v_draft) THEN
    RETURN v_draft;
  END IF;

  SELECT id INTO v_src FROM public.menus
   WHERE restaurant_id = p_restaurant AND status = 'published'
   ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN RETURN v_draft; END IF;

  FOR c IN SELECT * FROM public.categories WHERE menu_id = v_src ORDER BY sort_order LOOP
    INSERT INTO public.categories (menu_id, source_id, name, sort_order)
    VALUES (v_draft, c.source_id, c.name, c.sort_order)
    RETURNING id INTO v_new_cat;

    FOR s IN SELECT * FROM public.subcategories
              WHERE menu_id = v_src AND category_id = c.id ORDER BY sort_order LOOP
      INSERT INTO public.subcategories (menu_id, category_id, source_id, name, sort_order)
      VALUES (v_draft, v_new_cat, s.source_id, s.name, s.sort_order)
      RETURNING id INTO v_new_sub;

      FOR i IN SELECT * FROM public.menu_items
                WHERE menu_id = v_src AND subcategory_id = s.id ORDER BY sort_order LOOP
        INSERT INTO public.menu_items (menu_id, category_id, subcategory_id, source_id, name,
                                       description, price, currency, image, is_available, stock_status, sort_order)
        VALUES (v_draft, v_new_cat, v_new_sub, i.source_id, i.name, i.description, i.price,
                i.currency, i.image, i.is_available, i.stock_status, i.sort_order)
        RETURNING id INTO v_new_item;

        INSERT INTO public.item_variants (menu_id, item_id, source_id, name, price, currency, sort_order)
        SELECT v_draft, v_new_item, v.source_id, v.name, v.price, v.currency, v.sort_order
          FROM public.item_variants v WHERE v.item_id = i.id;
      END LOOP;
    END LOOP;

    FOR i IN SELECT * FROM public.menu_items
              WHERE menu_id = v_src AND category_id = c.id AND subcategory_id IS NULL ORDER BY sort_order LOOP
      INSERT INTO public.menu_items (menu_id, category_id, subcategory_id, source_id, name,
                                     description, price, currency, image, is_available, stock_status, sort_order)
      VALUES (v_draft, v_new_cat, NULL, i.source_id, i.name, i.description, i.price,
              i.currency, i.image, i.is_available, i.stock_status, i.sort_order)
      RETURNING id INTO v_new_item;

      INSERT INTO public.item_variants (menu_id, item_id, source_id, name, price, currency, sort_order)
      SELECT v_draft, v_new_item, v.source_id, v.name, v.price, v.currency, v.sort_order
        FROM public.item_variants v WHERE v.item_id = i.id;
    END LOOP;
  END LOOP;

  RETURN v_draft;
END $$;

-- Restaurant info for the guest footer. Validated field by field.
CREATE OR REPLACE FUNCTION public.update_restaurant_info(p_restaurant uuid, p_info jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  k     text;
  v     jsonb;
  clean jsonb := '{}'::jsonb;
  s     text;
BEGIN
  IF NOT public.owner_can_write(p_restaurant) THEN RAISE EXCEPTION 'not_allowed'; END IF;
  IF p_info IS NULL OR jsonb_typeof(p_info) <> 'object' THEN RAISE EXCEPTION 'invalid_info'; END IF;

  FOR k, v IN SELECT key, value FROM jsonb_each(p_info) LOOP
    IF k = 'about' THEN
      IF v IS NULL OR jsonb_typeof(v) = 'null' THEN CONTINUE; END IF;
      IF NOT public.valid_i18n(v, 1500, false) THEN RAISE EXCEPTION 'invalid_info'; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v) e WHERE btrim(e.value) <> '') THEN
        clean := clean || jsonb_build_object('about',
          (SELECT jsonb_object_agg(e.key, btrim(e.value))
             FROM jsonb_each_text(v) e WHERE btrim(e.value) <> ''));
      END IF;
      CONTINUE;
    END IF;

    IF k NOT IN ('address', 'hours', 'phone', 'email', 'website') THEN RAISE EXCEPTION 'invalid_info'; END IF;
    IF v IS NULL OR jsonb_typeof(v) = 'null' THEN CONTINUE; END IF;
    IF jsonb_typeof(v) <> 'string' THEN RAISE EXCEPTION 'invalid_info'; END IF;

    s := btrim(v #>> '{}');
    IF s = '' THEN CONTINUE; END IF;

    CASE k
      WHEN 'address', 'hours' THEN
        IF char_length(s) > 200 THEN RAISE EXCEPTION 'invalid_info'; END IF;
      WHEN 'phone' THEN
        IF s !~ '^\+?[0-9 ()-]{5,25}$' THEN RAISE EXCEPTION 'invalid_info'; END IF;
      WHEN 'email' THEN
        IF char_length(s) > 120 OR s !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
          RAISE EXCEPTION 'invalid_info';
        END IF;
      WHEN 'website' THEN
        IF char_length(s) > 200 OR s !~ '^https://[^[:space:]]+$' THEN RAISE EXCEPTION 'invalid_info'; END IF;
    END CASE;

    clean := clean || jsonb_build_object(k, s);
  END LOOP;

  UPDATE public.restaurants SET info = clean, updated_at = now() WHERE id = p_restaurant;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
END $$;

-- 10. Row Level Security ---------------------------------------------------
ALTER TABLE public.restaurants         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_members  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_tables   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menus               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subcategories       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_variants       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_audit          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_events        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_reviews  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_reviews        ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS restaurants_read ON public.restaurants;
CREATE POLICY restaurants_read ON public.restaurants
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS members_read ON public.restaurant_members;
CREATE POLICY members_read ON public.restaurant_members
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner_of(restaurant_id));

DROP POLICY IF EXISTS menus_read_published ON public.menus;
CREATE POLICY menus_read_published ON public.menus
  FOR SELECT TO anon, authenticated USING (status = 'published');

DROP POLICY IF EXISTS menus_read_owner ON public.menus;
CREATE POLICY menus_read_owner ON public.menus
  FOR SELECT TO authenticated USING (public.is_owner_of(restaurant_id));

-- Menu content: everyone reads published menus; only a 2FA-verified owner writes.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categories', 'subcategories', 'menu_items', 'item_variants'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_read_published', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO anon, authenticated
                    USING (public.menu_published(menu_id))', t || '_read_published', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_read_owner', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
                    USING (public.is_owner_of(public.menu_restaurant(menu_id)))', t || '_read_owner', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated
                    WITH CHECK (public.owner_can_write(public.menu_restaurant(menu_id)))', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated
                    USING (public.owner_can_write(public.menu_restaurant(menu_id)))
                    WITH CHECK (public.owner_can_write(public.menu_restaurant(menu_id)))', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated
                    USING (public.owner_can_write(public.menu_restaurant(menu_id)))', t || '_delete', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS tables_read ON public.restaurant_tables;
CREATE POLICY tables_read ON public.restaurant_tables
  FOR SELECT TO authenticated USING (public.is_owner_of(restaurant_id));
DROP POLICY IF EXISTS tables_insert ON public.restaurant_tables;
CREATE POLICY tables_insert ON public.restaurant_tables
  FOR INSERT TO authenticated WITH CHECK (public.owner_can_write(restaurant_id));
DROP POLICY IF EXISTS tables_update ON public.restaurant_tables;
CREATE POLICY tables_update ON public.restaurant_tables
  FOR UPDATE TO authenticated
  USING (public.owner_can_write(restaurant_id)) WITH CHECK (public.owner_can_write(restaurant_id));
DROP POLICY IF EXISTS tables_delete ON public.restaurant_tables;
CREATE POLICY tables_delete ON public.restaurant_tables
  FOR DELETE TO authenticated USING (public.owner_can_write(restaurant_id));

DROP POLICY IF EXISTS audit_read ON public.menu_audit;
CREATE POLICY audit_read ON public.menu_audit
  FOR SELECT TO authenticated USING (public.is_owner_of(restaurant_id));

DROP POLICY IF EXISTS orders_read ON public.orders;
CREATE POLICY orders_read ON public.orders
  FOR SELECT TO authenticated USING (public.is_staff_of(restaurant_id));

DROP POLICY IF EXISTS order_items_read ON public.order_items;
CREATE POLICY order_items_read ON public.order_items
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o
                 WHERE o.id = order_items.order_id AND public.is_staff_of(o.restaurant_id)));

DROP POLICY IF EXISTS order_events_read ON public.order_events;
CREATE POLICY order_events_read ON public.order_events
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o
                 WHERE o.id = order_events.order_id AND public.is_staff_of(o.restaurant_id)));

DROP POLICY IF EXISTS restaurant_reviews_read ON public.restaurant_reviews;
CREATE POLICY restaurant_reviews_read ON public.restaurant_reviews
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o
                 WHERE o.id = restaurant_reviews.order_id AND public.is_owner_of(o.restaurant_id)));

DROP POLICY IF EXISTS menu_reviews_read_published ON public.menu_reviews;
CREATE POLICY menu_reviews_read_published ON public.menu_reviews
  FOR SELECT TO anon, authenticated USING (published);

-- 11. Privileges (RLS applies on top of these) ------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

GRANT SELECT ON public.restaurants, public.menus, public.categories, public.subcategories,
               public.menu_items, public.item_variants, public.menu_reviews TO anon;

GRANT SELECT ON public.restaurants, public.restaurant_members, public.restaurant_tables,
               public.menus, public.categories, public.subcategories, public.menu_items,
               public.item_variants, public.menu_audit, public.orders, public.order_items,
               public.order_events, public.restaurant_reviews, public.menu_reviews TO authenticated;

GRANT INSERT, UPDATE, DELETE ON public.categories, public.subcategories, public.menu_items,
               public.item_variants, public.restaurant_tables TO authenticated;

-- Function privileges: the API roles get only the functions the apps call.
REVOKE ALL ON FUNCTION public.place_order(text, text, text, text, jsonb, uuid)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_guest_order(uuid, text)                             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guest_cancel_order(uuid, text, text)                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_reviews(uuid, text, integer, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_guest(uuid, text)                                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_order_status(uuid, text, text)                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purge_old_orders()                                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_staff(uuid)                                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.add_staff(uuid, text)                                   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_staff(uuid, uuid)                                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rotate_table_token(uuid)                                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.publish_menu(uuid)                                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_restaurant_info(uuid, jsonb)                     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_draft_menu(uuid)                                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.copy_menu_to_draft(uuid)                                FROM PUBLIC, anon, authenticated;

-- Helper functions used by policies and triggers: no direct API access from anon.
REVOKE EXECUTE ON FUNCTION public.is_owner_of(uuid)     FROM anon;
REVOKE EXECUTE ON FUNCTION public.is_staff_of(uuid)     FROM anon;
REVOKE EXECUTE ON FUNCTION public.owner_can_write(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.menu_restaurant(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.menu_published(uuid)  FROM anon;
REVOKE EXECUTE ON FUNCTION public.log_change()          FROM anon;

-- Supabase's own helper, present only on some projects.
DO $$ BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM anon, authenticated;
  END IF;
END $$;

GRANT EXECUTE ON FUNCTION public.create_draft_menu(uuid)                              TO authenticated;
GRANT EXECUTE ON FUNCTION public.copy_menu_to_draft(uuid)                             TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_order(text, text, text, text, jsonb, uuid)     TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_guest_order(uuid, text)                          TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_cancel_order(uuid, text, text)                 TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_reviews(uuid, text, integer, text, integer, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_order_status(uuid, text, text)                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_staff(uuid)                                     TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_staff(uuid, text)                                TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_staff(uuid, uuid)                             TO authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_table_token(uuid)                             TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_menu(uuid)                                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_restaurant_info(uuid, jsonb)                  TO authenticated;

COMMIT;

-- =====================================================================
-- After running:
--   Standard plan:  UPDATE public.restaurants SET plan = 'standard' WHERE slug = 'demo';
--   Make an owner:  INSERT INTO public.restaurant_members (restaurant_id, user_id, role)
--                   SELECT r.id, u.id, 'owner' FROM public.restaurants r, auth.users u
--                   WHERE r.slug = 'demo' AND u.email = 'owner@example.com';
--   Auto-purge (enable pg_cron in Dashboard first, then run once):
--                   SELECT cron.schedule('purge-old-orders', '15 3 * * *',
--                                        'SELECT public.purge_old_orders()');
-- Validation constraints above are NOT VALID. Check existing rows with
--   ALTER TABLE public.menu_items VALIDATE CONSTRAINT chk_items_name;   (and so on)
-- =====================================================================