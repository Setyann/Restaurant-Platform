-- AI translation: Standard plan, owner with 2FA, 100 requests per day.
BEGIN;

CREATE TABLE IF NOT EXISTS public.ai_usage (
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  day           date NOT NULL DEFAULT current_date,
  used          integer NOT NULL DEFAULT 0,
  PRIMARY KEY (restaurant_id, day)
);
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;   -- no policies: no API access
REVOKE ALL ON public.ai_usage FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_translation(p_restaurant uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_used integer;
BEGIN
  IF NOT public.owner_can_write(p_restaurant) THEN RAISE EXCEPTION 'not_allowed'; END IF;
  IF (SELECT plan FROM public.restaurants WHERE id = p_restaurant) <> 'standard' THEN
    RAISE EXCEPTION 'plan_not_allowed';
  END IF;

  INSERT INTO public.ai_usage (restaurant_id, used) VALUES (p_restaurant, 1)
  ON CONFLICT (restaurant_id, day) DO UPDATE SET used = ai_usage.used + 1
  RETURNING used INTO v_used;

  IF v_used > 100 THEN RAISE EXCEPTION 'rate_limited'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.claim_translation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_translation(uuid) TO authenticated;

COMMIT;
