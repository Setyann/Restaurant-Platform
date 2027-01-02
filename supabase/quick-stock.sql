-- "available / low / out" in one tap, without publishing the menu.
BEGIN;

CREATE OR REPLACE FUNCTION public.set_stock(p_restaurant uuid, p_source_id text, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_staff_of(p_restaurant) THEN RAISE EXCEPTION 'not_allowed'; END IF;
  IF (SELECT plan FROM public.restaurants WHERE id = p_restaurant) = 'free' THEN
    RAISE EXCEPTION 'plan_feature';
  END IF;
  IF p_status NOT IN ('available', 'low', 'out') THEN RAISE EXCEPTION 'invalid_request'; END IF;

  -- published menu and draft together, so the next publish keeps the status
  UPDATE public.menu_items i
     SET stock_status = p_status, is_available = (p_status <> 'out')
    FROM public.menus m
   WHERE m.id = i.menu_id AND m.restaurant_id = p_restaurant
     AND m.status IN ('published', 'draft') AND i.source_id = p_source_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.set_stock(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_stock(uuid, text, text) TO authenticated;

COMMIT;
