-- Contacts on a comp (listing broker, owner, tenant rep …), the comp twin of property_contact.
-- One row per (comp, contact); deleting either side removes the link.

CREATE TABLE public.comp_property_contact (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comp_property_id uuid NOT NULL REFERENCES public.comp_property(id) ON DELETE CASCADE,
  contact_id       uuid NOT NULL REFERENCES public.contact(id) ON DELETE CASCADE,
  role             text CHECK (role IN ('listing_broker', 'owner', 'tenant_rep', 'other')),
  created_by_id    uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (comp_property_id, contact_id)
);

CREATE INDEX comp_property_contact_contact_idx ON public.comp_property_contact (contact_id);

-- Same gate as every other comp table.
ALTER TABLE public.comp_property_contact ENABLE ROW LEVEL SECURITY;
CREATE POLICY comp_property_contact_internal_all ON public.comp_property_contact
  FOR ALL TO authenticated USING (is_internal_user()) WITH CHECK (is_internal_user());

-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON public.comp_property_contact FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.comp_property_contact TO authenticated;
