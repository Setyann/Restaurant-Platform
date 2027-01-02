-- Lite plan and Free limits. Existing dishes are never deleted.
BEGIN;

ALTER TABLE public.restaurants DROP CONSTRAINT IF EXISTS restaurants_plan_check;
ALTER TABLE public.restaurants DROP CONSTRAINT IF EXISTS restaurants_plan_chk;
ALTER TABLE public.restaurants
  ADD CONSTRAINT restaurants_plan_check CHECK (plan IN ('free', 'lite', 'standard'));

-- Applies to direct API writes only, so copying the published menu to a draft
-- keeps all dishes of a restaurant that moved down to Free.
CREATE OR REPLACE FUNCTION public.plan_limits()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user <> 'authenticated'
     OR (SELECT plan FROM public.restaurants WHERE id = public.menu_restaurant(NEW.menu_id)) <> 'free' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF (SELECT count(*) FROM public.menu_items WHERE menu_id = NEW.menu_id) >= 15 THEN
      RAISE EXCEPTION 'item_limit';
    END IF;
    IF NEW.stock_status <> 'available' THEN RAISE EXCEPTION 'plan_feature'; END IF;
  ELSIF NEW.stock_status IS DISTINCT FROM OLD.stock_status AND NEW.stock_status <> 'available' THEN
    RAISE EXCEPTION 'plan_feature';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS plan_limits ON public.menu_items;
CREATE TRIGGER plan_limits BEFORE INSERT OR UPDATE ON public.menu_items
  FOR EACH ROW EXECUTE FUNCTION public.plan_limits();

COMMIT;
