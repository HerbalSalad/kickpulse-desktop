// src/lib/commandToggle.ts — what to send when only switching a command on
// or off.
//
// PUT /commands/:id is NOT a partial update for its core fields: anything
// left out of this list is reset (permission back to 'everyone', a timer's
// interval to nothing, a counter action to 'none'). So a toggle has to send
// the row's own current values back. The remaining fields (name, message,
// actions, phrases, sound…) are left alone when they're missing, and are
// left out on purpose so the server doesn't re-check them.
export function commandTogglePayload(row: any, enabled: boolean): Record<string, any> {
  return {
    enabled,
    type: row.type,
    platform: row.platform,
    permission: row.permission,
    action: row.action,
    action_target: row.action_target ?? null,
    action_value: row.action_value ?? null,
    target_username: row.target_username ?? null,
    trigger_type: row.trigger_type ?? null,
    timer_minutes: row.timer_minutes ?? null,
    offline_interval_minutes: row.offline_interval_minutes ?? null,
    min_chat_activity: row.min_chat_activity ?? null,
    walkon_username: row.walkon_username ?? null,
    walkon_skip_if_personal: !!row.walkon_skip_if_personal,
  };
}
