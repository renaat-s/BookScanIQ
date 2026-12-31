-- AgentAssist for every account, switched off until the user turns it on.
-- An account that already has a setting keeps it.
INSERT INTO public.agent_settings (user_id, mode)
SELECT user_id, 'off' FROM public.profiles
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.give_agent_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.agent_settings (user_id, mode) VALUES (NEW.user_id, 'off') ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.give_agent_settings() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS give_agent_settings ON public.profiles;
CREATE TRIGGER give_agent_settings AFTER INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.give_agent_settings();
