const BAD_WORDS_REGEX =
  /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|dick\w*|cunt\w*|slut\w*|whore\w*|nigg\w*|fagg\w*)\b/gi;

const BLOCKED_KEY = 'fivecards_blocked_players';
const MUTED_VOICE_KEY = 'fivecards_muted_voice_peers';
const REPORTED_KEY = 'fivecards_reported_players';

export function maskProfanity(text: string): string {
  return text.replace(BAD_WORDS_REGEX, (match) => '*'.repeat(match.length));
}

function readIdSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function writeIdSet(key: string, set: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage quota errors
  }
}

export function getBlockedPlayers(): Set<string> {
  return readIdSet(BLOCKED_KEY);
}

export function setPlayerBlocked(playerId: string, blocked: boolean): Set<string> {
  const next = readIdSet(BLOCKED_KEY);
  if (blocked) next.add(playerId);
  else next.delete(playerId);
  writeIdSet(BLOCKED_KEY, next);
  return next;
}

export function getMutedVoicePeers(): Set<string> {
  return readIdSet(MUTED_VOICE_KEY);
}

export function setPeerVoiceMuted(peerId: string, muted: boolean): Set<string> {
  const next = readIdSet(MUTED_VOICE_KEY);
  if (muted) next.add(peerId);
  else next.delete(peerId);
  writeIdSet(MUTED_VOICE_KEY, next);
  return next;
}

export function recordPlayerReport(playerId: string, playerName: string, reason: string): void {
  try {
    const raw = localStorage.getItem(REPORTED_KEY);
    const list: Array<{ playerId: string; playerName: string; reason: string; date: string }> =
      raw ? JSON.parse(raw) : [];
    list.unshift({ playerId, playerName, reason, date: new Date().toISOString() });
    localStorage.setItem(REPORTED_KEY, JSON.stringify(list.slice(0, 50)));
  } catch {
    // ignore
  }
}
