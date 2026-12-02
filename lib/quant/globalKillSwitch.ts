import 'server-only';

import { getSupabaseAdmin } from '@/lib/serverSupabase';

export type GlobalKillSwitchState = {
  active: boolean;
  reason: string | null;
  updatedAtUtc: string;
};

export async function getGlobalKillSwitchState(): Promise<GlobalKillSwitchState> {
  const { data, error } = await getSupabaseAdmin()
    .from('macrolinc_governance_controls')
    .select('enabled,reason,updated_at')
    .eq('control_key', 'global_kill_switch')
    .maybeSingle();
  if (error) throw new Error(`Could not read global kill-switch state: ${error.message}`);
  if (!data || typeof data.enabled !== 'boolean' || typeof data.updated_at !== 'string'
    || !Number.isFinite(Date.parse(data.updated_at))) {
    throw new Error('Global kill-switch state is missing or invalid; governance must remain locked.');
  }
  return {
    active: data.enabled,
    reason: typeof data.reason === 'string' ? data.reason : null,
    updatedAtUtc: data.updated_at,
  };
}
