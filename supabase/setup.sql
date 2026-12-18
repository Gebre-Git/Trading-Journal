BEGIN;
-- Fresh install, PostgreSQL 15+. Fail on pre-existing application tables.
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. ACCOUNTS TABLE
CREATE TABLE public.accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  broker_or_firm TEXT NOT NULL DEFAULT '',
  account_type TEXT NOT NULL DEFAULT 'Personal',
  currency TEXT NOT NULL DEFAULT '$',
  initial_balance NUMERIC NOT NULL DEFAULT 0,
  current_balance NUMERIC NOT NULL DEFAULT 0,
  default_risk_percent NUMERIC NOT NULL DEFAULT 1.0,
  daily_loss_limit_percent NUMERIC DEFAULT 0,
  max_drawdown_percent NUMERIC DEFAULT 0,
  consistency_rate_percent NUMERIC DEFAULT 0,
  trading_style TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Active',
  notes TEXT DEFAULT '',
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, id)
);

-- 3. SETUPS TABLE
CREATE TABLE public.setups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  market TEXT DEFAULT '',
  instrument TEXT DEFAULT '',
  timeframes TEXT[] NOT NULL DEFAULT '{}',
  sessions TEXT[] NOT NULL DEFAULT '{}',
  direction TEXT NOT NULL DEFAULT 'Both',
  entry_model TEXT DEFAULT '',
  stop_loss_model TEXT DEFAULT '',
  take_profit_model TEXT DEFAULT '',
  minimum_rr NUMERIC DEFAULT 0,
  default_risk_percent NUMERIC DEFAULT 1.0,
  rules TEXT[] NOT NULL DEFAULT '{}',
  invalid_conditions TEXT[] NOT NULL DEFAULT '{}',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Active',
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, id)
);

-- 4. SETUP CHECKLIST ITEMS TABLE
CREATE TABLE public.setup_checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid(),
  setup_id UUID NOT NULL,
  FOREIGN KEY (user_id, setup_id) REFERENCES public.setups(user_id, id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  required BOOLEAN NOT NULL DEFAULT FALSE,
  order_index INTEGER NOT NULL DEFAULT 1,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. TAGS TABLE
CREATE TABLE public.tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT DEFAULT '#64748b'
);

-- 6. TRADES TABLE
CREATE TABLE public.trades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  account_id UUID NOT NULL,
  FOREIGN KEY (user_id, account_id) REFERENCES public.accounts(user_id, id) ON DELETE CASCADE,
  setup_id UUID,
  FOREIGN KEY (user_id, setup_id) REFERENCES public.setups(user_id, id) ON DELETE SET NULL (setup_id),
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'Long',
  status TEXT NOT NULL DEFAULT 'Draft',
  trade_date DATE NOT NULL DEFAULT CURRENT_DATE,
  trade_time TIME WITHOUT TIME ZONE,
  session TEXT DEFAULT 'London',
  timeframe TEXT DEFAULT '15m',
  market_condition TEXT DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  violations TEXT[] NOT NULL DEFAULT '{}',

  -- Planned Execution
  planned_entry NUMERIC,
  planned_stop_loss NUMERIC,
  planned_take_profit NUMERIC,
  planned_risk_percent NUMERIC,
  planned_risk_amount NUMERIC,
  planned_rr NUMERIC,
  planned_lot_size NUMERIC,
  planned_position_size NUMERIC,
  planned_point_value NUMERIC,
  planned_contract_size NUMERIC,
  planned_leverage NUMERIC,

  -- Actual Execution
  actual_entry NUMERIC,
  actual_exit NUMERIC,
  actual_lot_size NUMERIC,
  actual_position_size NUMERIC,
  actual_fees NUMERIC DEFAULT 0,
  actual_commission NUMERIC DEFAULT 0,
  actual_swap NUMERIC DEFAULT 0,
  actual_slippage NUMERIC DEFAULT 0,
  actual_exit_reason TEXT DEFAULT '',

  -- Results
  result_status TEXT DEFAULT '',
  result_net_pl NUMERIC DEFAULT 0,
  result_gross_pl NUMERIC DEFAULT 0,
  result_r_multiple NUMERIC DEFAULT 0,
  result_holding_time_minutes INTEGER,

  -- Immutable Point-in-Time Checklist Snapshot
  checklist_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Psychology Ratings
  psych_pre_trade_emotion TEXT DEFAULT 'Neutral',
  psych_confidence_rating INTEGER DEFAULT 5,
  psych_focus_rating INTEGER DEFAULT 5,
  psych_stress_rating INTEGER DEFAULT 5,
  psych_patience_rating INTEGER DEFAULT 5,
  psych_energy_rating INTEGER DEFAULT 5,
  psych_post_trade_emotion TEXT,

  -- Quality Scores & Generated Column
  quality_setup INTEGER DEFAULT 0,
  quality_execution INTEGER DEFAULT 0,
  quality_risk_management INTEGER DEFAULT 0,
  quality_psychology INTEGER DEFAULT 0,
  quality_discipline INTEGER DEFAULT 0,
  quality_overall NUMERIC GENERATED ALWAYS AS (
    (COALESCE(quality_setup, 0) + COALESCE(quality_execution, 0) + COALESCE(quality_risk_management, 0) + COALESCE(quality_psychology, 0) + COALESCE(quality_discipline, 0)) / 5.0
  ) STORED,

  -- Journal Entry
  journal_thesis TEXT DEFAULT '',
  journal_what_went_well TEXT DEFAULT '',
  journal_what_went_wrong TEXT DEFAULT '',
  journal_followed_plan TEXT DEFAULT 'Yes',
  journal_interfered_during_trade BOOLEAN NOT NULL DEFAULT FALSE,
  journal_moved_stop_loss BOOLEAN NOT NULL DEFAULT FALSE,
  journal_closed_early BOOLEAN NOT NULL DEFAULT FALSE,
  journal_hesitated_on_entry BOOLEAN NOT NULL DEFAULT FALSE,
  journal_revenge_or_overtraded BOOLEAN NOT NULL DEFAULT FALSE,
  journal_lessons_learned TEXT DEFAULT '',
  journal_what_to_do_differently TEXT DEFAULT '',

  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, id)
);

-- 7. TRADE EXITS TABLE
CREATE TABLE public.trade_exits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid(),
  trade_id UUID NOT NULL,
  FOREIGN KEY (user_id, trade_id) REFERENCES public.trades(user_id, id) ON DELETE CASCADE,
  level_name TEXT NOT NULL,
  exit_price NUMERIC NOT NULL,
  size_percent NUMERIC NOT NULL,
  size_quantity NUMERIC,
  realized_pl NUMERIC DEFAULT 0,
  realized_r NUMERIC DEFAULT 0,
  exit_reason TEXT DEFAULT '',
  exit_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. TRADE SCREENSHOTS TABLE
CREATE TABLE public.trade_screenshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid(),
  trade_id UUID NOT NULL,
  FOREIGN KEY (user_id, trade_id) REFERENCES public.trades(user_id, id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'Other',
  caption TEXT DEFAULT '',
  storage_path TEXT NOT NULL CHECK (
    storage_path LIKE user_id::text || '/_%'
    AND storage_path !~ '(^|/)[.]{1,2}(/|$)'
  ),
  preview_url TEXT,
  order_index INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. TRADE TIMELINE EVENTS TABLE
CREATE TABLE public.trade_timeline_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid(),
  trade_id UUID NOT NULL,
  FOREIGN KEY (user_id, trade_id) REFERENCES public.trades(user_id, id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  description TEXT DEFAULT '',
  event_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. TRADING DAYS TABLE
CREATE TABLE public.trading_days (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  did_trade BOOLEAN NOT NULL DEFAULT FALSE,
  trade_count INTEGER NOT NULL DEFAULT 0,
  daily_pl NUMERIC NOT NULL DEFAULT 0,
  daily_r NUMERIC NOT NULL DEFAULT 0,
  no_trade_reason TEXT,
  no_trade_notes TEXT,
  emotional_state TEXT,
  energy_rating INTEGER,
  focus_rating INTEGER,
  discipline_score INTEGER,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_user_day UNIQUE(user_id, day)
);

-- 11. SETTINGS TABLE
CREATE TABLE public.settings (
  user_id UUID DEFAULT auth.uid() PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'Light',
  currency TEXT NOT NULL DEFAULT '$',
  date_format TEXT NOT NULL DEFAULT 'YYYY-MM-DD',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  default_account_id UUID,
  FOREIGN KEY (user_id, default_account_id) REFERENCES public.accounts(user_id, id) ON DELETE SET NULL (default_account_id),
  default_setup_id UUID,
  FOREIGN KEY (user_id, default_setup_id) REFERENCES public.setups(user_id, id) ON DELETE SET NULL (default_setup_id),
  default_risk_percent NUMERIC NOT NULL DEFAULT 1.0,
  normal_risk_max_percent NUMERIC DEFAULT 1.5,
  warning_risk_max_percent NUMERIC DEFAULT 3.0,
  critical_risk_max_percent NUMERIC DEFAULT 5.0,
  autosave_interval_ms INTEGER NOT NULL DEFAULT 2000,
  autosave_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  hard_checklist_enforcement BOOLEAN NOT NULL DEFAULT FALSE,
  hard_risk_warnings BOOLEAN NOT NULL DEFAULT TRUE,
  no_trade_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  storage_persisted BOOLEAN DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX trades_account ON public.trades (user_id, account_id);
CREATE INDEX trades_setup ON public.trades (user_id, setup_id);
CREATE INDEX trades_date ON public.trades (user_id, trade_date);
CREATE INDEX tags_owner ON public.tags (user_id);
CREATE INDEX checklist_setup ON public.setup_checklist_items (user_id, setup_id);
CREATE INDEX exits_trade ON public.trade_exits (user_id, trade_id);
CREATE INDEX screenshots_trade ON public.trade_screenshots (user_id, trade_id);
CREATE INDEX events_trade ON public.trade_timeline_events (user_id, trade_id);

-- Remove Supabase default grants, including TRUNCATE, which bypasses RLS.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (display_name) ON public.profiles TO authenticated;
CREATE POLICY own_profile ON public.profiles TO authenticated
  USING (id = (SELECT auth.uid())) WITH CHECK (id = (SELECT auth.uid()));

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'accounts', 'setups', 'setup_checklist_items', 'tags', 'trades',
    'trade_exits', 'trade_screenshots', 'trade_timeline_events', 'trading_days', 'settings'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO authenticated', t);
    IF t <> 'settings' THEN
      EXECUTE format('GRANT DELETE ON public.%I TO authenticated', t);
    END IF;
    EXECUTE format('CREATE POLICY own_rows ON public.%I TO authenticated
      USING (user_id = (SELECT auth.uid()))
      WITH CHECK (user_id = (SELECT auth.uid()))', t);
  END LOOP;
END;
$$;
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
-- Supabase manages RLS on storage.objects. Use <auth.uid()>/<filename>.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('trade-screenshots', 'trade-screenshots', false, 52428800,
        ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);

CREATE POLICY own_trade_screenshots ON storage.objects FOR ALL TO authenticated
USING (
  bucket_id = 'trade-screenshots'
  AND owner_id = (SELECT auth.uid())::text
  AND name LIKE (SELECT auth.uid())::text || '/_%'
)
WITH CHECK (
  bucket_id = 'trade-screenshots'
  AND owner_id = (SELECT auth.uid())::text
  AND name LIKE (SELECT auth.uid())::text || '/_%'
  AND name !~ '(^|/)[.]{1,2}(/|$)'
);
COMMIT;
