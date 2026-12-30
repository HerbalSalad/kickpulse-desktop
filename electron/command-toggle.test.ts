import { describe, expect, it } from 'vitest';
import { commandTogglePayload } from '../src/lib/commandToggle';

describe('switching a command on or off', () => {
  it('sends back the settings the server would otherwise reset', () => {
    const payload = commandTogglePayload({
      id: '1', name: '!ban', message: 'bye', type: 'variable', platform: 'kick', permission: 'moderator',
      action: 'increment', action_target: 'bans', action_value: '1', target_username: 'someone', enabled: true,
    }, false);
    expect(payload).toMatchObject({
      enabled: false, type: 'variable', platform: 'kick', permission: 'moderator',
      action: 'increment', action_target: 'bans', action_value: '1', target_username: 'someone',
    });
  });

  it("keeps a timer's schedule", () => {
    const payload = commandTogglePayload({
      type: 'timed', trigger_type: 'interval', timer_minutes: 15, offline_interval_minutes: 60, min_chat_activity: 5,
    }, true);
    expect(payload).toMatchObject({ enabled: true, trigger_type: 'interval', timer_minutes: 15, offline_interval_minutes: 60, min_chat_activity: 5 });
  });

  it('leaves out fields the server keeps by itself', () => {
    const payload = commandTogglePayload({ type: 'keyword', name: 'x', actions: [{}], keyword_phrases: ['hi'] }, true);
    expect(payload).not.toHaveProperty('name');
    expect(payload).not.toHaveProperty('actions');
    expect(payload).not.toHaveProperty('keyword_phrases');
  });
});
