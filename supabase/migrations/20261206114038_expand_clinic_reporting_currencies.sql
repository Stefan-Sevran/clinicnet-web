-- Amounts use each currency's minor unit. JPY and VND are recorded in whole units.
alter table public.clinic_rescue_settings
  drop constraint clinic_rescue_settings_currency_check,
  add constraint clinic_rescue_settings_currency_check
    check (currency in ('PHP', 'THB', 'USD', 'SGD', 'MYR', 'VND', 'JPY'));

alter table public.clinic_visit_completions
  drop constraint clinic_visit_completions_currency_check,
  add constraint clinic_visit_completions_currency_check
    check (currency in ('PHP', 'THB', 'USD', 'SGD', 'MYR', 'VND', 'JPY'));
