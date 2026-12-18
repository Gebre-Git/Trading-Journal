-- Recompute even on direct edits to the initial or current balance.
CREATE FUNCTION public.calculate_balance() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  SELECT NEW.initial_balance + COALESCE(sum(result_net_pl), 0)
    INTO NEW.current_balance
    FROM public.trades
    WHERE user_id = NEW.user_id AND account_id = NEW.id
      AND status = 'Closed' AND NOT is_archived;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.calculate_balance() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER calculate_balance
BEFORE INSERT OR UPDATE OF initial_balance, current_balance ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.calculate_balance();

CREATE FUNCTION public.update_account_current_balance() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Touch both accounts on transfer. The account trigger computes the value.
  UPDATE public.accounts
    SET current_balance = DEFAULT, updated_at = now()
    WHERE user_id = COALESCE(NEW.user_id, OLD.user_id)
      AND id IN (OLD.account_id, NEW.account_id);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.update_account_current_balance() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_recalculate_account_balance
AFTER INSERT OR UPDATE OR DELETE ON public.trades
FOR EACH ROW EXECUTE FUNCTION public.update_account_current_balance();

-- Only Auth registration can provision a profile. Metadata is display-only.
CREATE FUNCTION public.provision_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
    VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data ->> 'full_name',
                             NEW.raw_user_meta_data ->> 'name', ''));
  INSERT INTO public.settings (user_id) VALUES (NEW.id);
  INSERT INTO public.accounts (
    user_id, name, broker_or_firm, initial_balance, daily_loss_limit_percent,
    max_drawdown_percent, trading_style, notes
  ) VALUES (
    NEW.id, 'Main Trading Account', 'Primary Broker', 10000, 3,
    6, 'Day Trading', 'Primary active account'
  );
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.provision_journal() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER provision_journal
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.provision_journal();
