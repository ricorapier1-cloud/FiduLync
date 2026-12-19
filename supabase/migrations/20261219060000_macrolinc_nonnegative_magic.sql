alter table public.macrolinc_ea_instances add constraint macrolinc_ea_magic_nonnegative check (magic >= 0);
alter table public.macrolinc_governance_rules add constraint macrolinc_rule_magic_nonnegative check (magic is null or magic >= 0);
