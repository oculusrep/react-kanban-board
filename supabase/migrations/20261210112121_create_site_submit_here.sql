-- "Create Site Submit Here" (map right-click). Two RPCs:
--   site_submit_here_nearby  — duplicate check: properties at the same address or within ~50 m of the pin.
--                              SECURITY INVOKER, so it only ever returns properties the caller can read.
--   create_site_submit_here  — one transaction: creates the property (unless an existing one is passed) and
--                              the site submit. SECURITY DEFINER because broker_lite has no property INSERT
--                              policy; every check the table policies would make is made here explicitly.
-- Nothing is left half-created: any error rolls back both inserts.

CREATE OR REPLACE FUNCTION public.site_submit_here_nearby(
  p_lat double precision,
  p_lng double precision,
  p_address text DEFAULT NULL,
  p_radius_m double precision DEFAULT 50
)
RETURNS TABLE (id uuid, property_name text, address text, city text, distance_m double precision, same_address boolean)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH p AS (
    SELECT pr.id, pr.property_name, pr.address, pr.city,
           COALESCE(pr.verified_latitude, pr.latitude)::double precision  AS lat,
           COALESCE(pr.verified_longitude, pr.longitude)::double precision AS lng
    FROM public.property pr
  ), scored AS (
    SELECT p.*,
           CASE WHEN p.lat IS NULL OR p.lng IS NULL THEN NULL ELSE
             2 * 6371000 * asin(sqrt(
               power(sin(radians(p.lat - p_lat) / 2), 2) +
               cos(radians(p_lat)) * cos(radians(p.lat)) * power(sin(radians(p.lng - p_lng) / 2), 2)))
           END AS distance_m,
           (nullif(btrim(p_address), '') IS NOT NULL
             AND lower(regexp_replace(btrim(p.address), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_address), '\s+', ' ', 'g'))) AS same_address
    FROM p
    WHERE (p.lat BETWEEN p_lat - 0.01 AND p_lat + 0.01 AND p.lng BETWEEN p_lng - 0.01 AND p_lng + 0.01)
       OR (nullif(btrim(p_address), '') IS NOT NULL
           AND lower(regexp_replace(btrim(p.address), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_address), '\s+', ' ', 'g')))
  )
  SELECT s.id, s.property_name, s.address, s.city, round(s.distance_m::numeric, 1)::double precision, s.same_address
  FROM scored s
  WHERE s.same_address OR s.distance_m <= p_radius_m
  ORDER BY s.same_address DESC, s.distance_m NULLS LAST
  LIMIT 5;
$$;

CREATE OR REPLACE FUNCTION public.create_site_submit_here(
  p_client_id uuid,
  p_submit_stage_id uuid,
  p_property_id uuid DEFAULT NULL,
  p_property_name text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_state text DEFAULT NULL,
  p_zip text DEFAULT NULL,
  p_lat double precision DEFAULT NULL,
  p_lng double precision DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_perms jsonb;
  v_property_id uuid := p_property_id;
  v_property_name text;
  v_client_name text;
  v_site_submit_id uuid;
  v_created boolean := false;
  v_today date := (now() AT TIME ZONE 'America/New_York')::date;
BEGIN
  -- Who is calling. Same roles that may read properties and site submits on the map.
  SELECT u.ovis_role INTO v_role FROM public."user" u WHERE u.auth_user_id = v_uid LIMIT 1;
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('admin', 'broker_full', 'broker_lite', 'va') THEN
    RAISE EXCEPTION 'create_site_submit_here: not allowed for this login' USING ERRCODE = '42501';
  END IF;

  -- Site submit permission: mirrors site_submit_insert_full / site_submit_broker_lite_insert.
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'Pick a client' USING ERRCODE = '22023';
  END IF;
  SELECT c.client_name INTO v_client_name FROM public.client c WHERE c.id = p_client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client not found' USING ERRCODE = '22023';
  END IF;
  IF v_role = 'broker_lite' AND NOT (p_client_id = ANY (public.broker_lite_client_ids())) THEN
    RAISE EXCEPTION 'You can only create site submits for your own clients' USING ERRCODE = '42501';
  END IF;

  IF p_submit_stage_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.submit_stage s WHERE s.id = p_submit_stage_id) THEN
    RAISE EXCEPTION 'Status not found' USING ERRCODE = '22023';
  END IF;

  IF v_property_id IS NOT NULL THEN
    SELECT pr.property_name INTO v_property_name FROM public.property pr WHERE pr.id = v_property_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Property not found' USING ERRCODE = '22023';
    END IF;
  ELSE
    -- New property: the role must carry can_create_properties (admin always does).
    SELECT r.permissions INTO v_perms FROM public.role r WHERE r.name = v_role;
    IF v_role <> 'admin' AND COALESCE((v_perms ->> 'can_create_properties')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'Your role cannot create properties' USING ERRCODE = '42501';
    END IF;
    IF nullif(btrim(p_property_name), '') IS NULL OR nullif(btrim(p_address), '') IS NULL THEN
      RAISE EXCEPTION 'Property name and address are required' USING ERRCODE = '22023';
    END IF;
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'A map location is required' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.property (property_name, address, city, state, zip,
                                 latitude, longitude, verified_latitude, verified_longitude,
                                 created_by_id, updated_by_id, created_at)
    VALUES (btrim(p_property_name), btrim(p_address), nullif(btrim(p_city), ''), nullif(btrim(p_state), ''), nullif(btrim(p_zip), ''),
            p_lat, p_lng, p_lat, p_lng, v_uid, v_uid, now())
    RETURNING id, property_name INTO v_property_id, v_property_name;
    v_created := true;
  END IF;

  -- created_by_id holds the auth user id, as the table's default and creator trigger do; that is also
  -- what lets a broker_lite creator see the row afterwards (site_submit_select_scoped).
  INSERT INTO public.site_submit (property_id, client_id, submit_stage_id, date_submitted,
                                  site_submit_name, created_by_id, updated_by_id, created_at, updated_at)
  VALUES (v_property_id, p_client_id, p_submit_stage_id, v_today,
          concat_ws(' - ', v_property_name, v_client_name), v_uid, v_uid, now(), now())
  RETURNING id INTO v_site_submit_id;

  RETURN jsonb_build_object(
    'property_id', v_property_id,
    'property_created', v_created,
    'site_submit_id', v_site_submit_id,
    'site_submit_name', concat_ws(' - ', v_property_name, v_client_name)
  );
END;
$$;

-- Grants: RPCs are callable by logged-in users only.
REVOKE ALL ON FUNCTION public.site_submit_here_nearby(double precision, double precision, text, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_submit_here_nearby(double precision, double precision, text, double precision) TO authenticated;
REVOKE ALL ON FUNCTION public.create_site_submit_here(uuid, uuid, uuid, text, text, text, text, text, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_site_submit_here(uuid, uuid, uuid, text, text, text, text, text, double precision, double precision) TO authenticated;
