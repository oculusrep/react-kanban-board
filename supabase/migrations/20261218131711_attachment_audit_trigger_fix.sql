-- attachment's audit trigger used the shared set_audit_fields(), which writes
-- NEW.created_by. attachment has no created_by column (its author column is
-- uploaded_by), so every INSERT failed with 42703 "record new has no field
-- created_by". The table has never held a row.
--
-- Give attachment its own trigger function with the same behaviour, mapped to its
-- columns: uploaded_by defaults to the caller, created_at / last_modified_* as before.

CREATE OR REPLACE FUNCTION public.set_attachment_audit_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.uploaded_by := COALESCE(NEW.uploaded_by, auth.uid());
    NEW.created_at := now();
    NEW.last_modified_by := auth.uid();
    NEW.last_modified_at := now();
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.last_modified_by := auth.uid();
    NEW.last_modified_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

-- Trigger-only function: nobody calls it directly.
REVOKE ALL ON FUNCTION public.set_attachment_audit_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_attachment_audit ON public.attachment;
CREATE TRIGGER trg_attachment_audit
  BEFORE INSERT OR UPDATE ON public.attachment
  FOR EACH ROW EXECUTE FUNCTION public.set_attachment_audit_fields();
