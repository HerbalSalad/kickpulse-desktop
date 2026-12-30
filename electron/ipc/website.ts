// electron/ipc/website.ts — page calls that go straight to the KickPulse
// website (electron/api.ts) with the signed-in account's key.
import { ipcMain } from 'electron';
import {
  listPulseRules, createPulseRule, updatePulseRule, deletePulseRule, listPulseJobs, skipPulseJob,
  cancelPulseJob, getKickRewards, getTwitchRewards, getPointsRewards, getCounters, getTtsVoices,
  searchStreamCategories, runPulseAction, listStreamInfoPresets, createStreamInfoPreset,
  deleteStreamInfoPreset, applyStreamInfoPreset, listCommands, createCommand, updateCommand, deleteCommand,
  testSendCommand, listCountersFull, createCounter, adjustCounter, deleteCounter, getSpamFilter,
  saveSpamFilter, getChatbotSettings, saveChatbotSettings, testSendChatAlert, testSendLevelUp,
  getModerationPending, resolveSongRequest, resolveRedemption, approveDonation, dismissDonation,
  moderationAction, deleteChatMessage, getChatSettings, setChatMode, getCommunityBanList, applyCommunityBans,
  unbanCommunityBanEntry, unbanAllCommunityBans, getCommunityBanSettings, setCommunityBanSettings,
  getViewerFlags, addViewerFlag, removeViewerFlag, getBanSquads, createBanSquad, joinBanSquad, leaveBanSquad,
  getClipSettings, setClipSettings, getDiscordSettings, saveDiscordSettings, testDiscordWebhook,
} from '../api';
import { loadConfig } from '../store';
import { attempt } from './attempt';

/** Looked up for every call, so signing in to another account needs no restart. */
export function requireApiKey(): string {
  const key = loadConfig().apiKey;
  if (!key) throw new Error('Not connected — add your API key on the Settings tab first');
  return key;
}

/** Answers `channel` with `fn(apiKey, ...whatever the page sent)`. */
function call(channel: string, fn: (apiKey: string, ...args: any[]) => unknown): void {
  ipcMain.handle(channel, (_e, ...args) => fn(requireApiKey(), ...args));
}

export function registerWebsiteIpc(): void {
  // Pulse Engine rules, waiting jobs, and the lists its editor offers
  call('pulse:list', listPulseRules);
  call('pulse:create', createPulseRule);
  call('pulse:update', updatePulseRule);
  call('pulse:delete', deletePulseRule);
  call('pulse:jobs-list', listPulseJobs);
  call('pulse:jobs-skip', skipPulseJob);
  call('pulse:jobs-cancel', cancelPulseJob);
  call('pulse:kick-rewards', getKickRewards);
  call('pulse:twitch-rewards', getTwitchRewards);
  call('pulse:points-rewards', getPointsRewards);
  call('pulse:counters', getCounters);
  call('pulse:tts-voices', getTtsVoices);
  call('pulse:search-categories', searchStreamCategories);
  call('pulse:run-action', runPulseAction);

  // Stream info presets
  call('stream-info:list-presets', listStreamInfoPresets);
  call('stream-info:create-preset', createStreamInfoPreset);
  call('stream-info:delete-preset', deleteStreamInfoPreset);
  call('stream-info:apply-preset', applyStreamInfoPreset);

  // Chat bot
  call('chatbot:commands-list', listCommands);
  call('chatbot:commands-create', createCommand);
  call('chatbot:commands-update', updateCommand);
  call('chatbot:commands-delete', deleteCommand);
  call('chatbot:commands-test-send', testSendCommand);
  call('chatbot:counters-list', listCountersFull);
  call('chatbot:counters-create', createCounter);
  call('chatbot:counters-adjust', adjustCounter);
  call('chatbot:counters-delete', deleteCounter);
  call('chatbot:spam-filter-get', getSpamFilter);
  call('chatbot:spam-filter-save', saveSpamFilter);
  call('chatbot:settings-get', getChatbotSettings);
  call('chatbot:settings-save', saveChatbotSettings);

  // Chat alerts
  call('chat-alerts:test-send', testSendChatAlert);
  call('chat-alerts:test-send-level-up', testSendLevelUp);

  // Moderation
  call('moderation:pending', getModerationPending);
  call('moderation:resolve-song-request', resolveSongRequest);
  call('moderation:resolve-redemption', resolveRedemption);
  call('moderation:approve-donation', approveDonation);
  call('moderation:dismiss-donation', dismissDonation);
  call('moderation:action', moderationAction);
  ipcMain.handle('moderation:delete-message', (_e, platform: 'kick' | 'twitch', messageId: string) =>
    // This app marks Twitch message ids with 'tw-'; Kick's are kept as they come.
    attempt(() => deleteChatMessage(requireApiKey(), platform, platform === 'twitch' ? messageId.replace(/^tw-/, '') : messageId), 'Failed to delete message'));
  call('moderation:get-chat-settings', getChatSettings);
  call('moderation:set-chat-mode', setChatMode);

  // Community Bans
  call('community-bans:list', getCommunityBanList);
  call('community-bans:apply', applyCommunityBans);
  call('community-bans:unban', unbanCommunityBanEntry);
  call('community-bans:unban-all', unbanAllCommunityBans);
  call('community-bans:get-settings', getCommunityBanSettings);
  call('community-bans:set-settings', setCommunityBanSettings);
  call('community-bans:get-flags', getViewerFlags);
  call('community-bans:add-flag', addViewerFlag);
  call('community-bans:remove-flag', removeViewerFlag);
  call('community-bans:get-squads', getBanSquads);
  call('community-bans:create-squad', createBanSquad);
  call('community-bans:join-squad', joinBanSquad);
  call('community-bans:leave-squad', leaveBanSquad);

  // Clip settings
  call('clip-settings:get', getClipSettings);
  call('clip-settings:set', setClipSettings);

  // Discord
  call('settings:discord-get', getDiscordSettings);
  call('settings:discord-save', saveDiscordSettings);
  call('settings:discord-test', testDiscordWebhook);
}
