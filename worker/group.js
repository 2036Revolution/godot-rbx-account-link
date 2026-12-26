// The roles of a Roblox user in the group. They come from the archive repository, which a GitHub Action keeps
// in sync with Roblox every hour. No Roblox key is needed here.

export const DEFAULT_RANKS_URL = "https://raw.githubusercontent.com/2036Revolution/countryballs-aurora-archive/main/live/ranks.txt";
const STAFF = 49;                  // from this rank on, the list has to be fresh
const STALE = 3 * 24 * 3600;       // seconds. The sync refreshes the list at least every 12 hours

// These take something away, so they count even when the player also has a higher role: Suspended (10) and the
// "Non-... player" roles (3 to 8). Rank 9 (Known/Unknown Alts, Under surveillance) is only a mark: some hosts have it.
const TAKES_AWAY = (rank) => rank === 10 || (rank >= 3 && rank <= 8);

export function rolesFromList(text, userId) {
  const split = text.indexOf("\nmembers\n");
  if (split < 0) return null;
  const names = new Map();
  for (const line of text.slice(0, split).split("\n")) {
    const m = /^role (\d+)\t(\d+)\t(.*)$/.exec(line);
    if (m) names.set(m[1], { rank: Number(m[2]), name: m[3] });
  }
  const updated = Math.floor(Date.parse(/^updated (.*)$/m.exec(text.slice(0, split))?.[1] ?? "") / 1000) || 0;
  const group = /^group (\d+)$/m.exec(text.slice(0, split))?.[1] ?? "";
  const at = text.indexOf(`\n${userId}\t`, split + 8);
  if (at < 0) return { group, updated, member: false, roles: [] };
  const from = at + 2 + String(userId).length;
  const end = text.indexOf("\n", from);
  const roles = text.slice(from, end < 0 ? undefined : end).split(",").map((i) => names.get(i)).filter(Boolean);
  return { group, updated, member: true, roles };
}

/** The one rank and role the game uses. */
export function effective(found, now) {
  if (!found || !found.member) return { rank: 0, role: "Guest" };
  let roles = [...found.roles].sort((a, b) => b.rank - a.rank);
  const less = roles.find((r) => TAKES_AWAY(r.rank));
  if (less) return { rank: less.rank, role: less.name };
  if (now - found.updated > STALE) roles = roles.filter((r) => r.rank < STAFF);
  const best = roles[0] ?? { rank: 1, name: "Member" };
  return { rank: Math.min(best.rank, 254), role: best.name };      // 255 is only for the owner key in the game
}

export async function lookUpGroup(env, userId, now) {
  let found = null;
  try {
    const response = await fetch(env.GROUP_RANKS_URL || DEFAULT_RANKS_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
    if (response.ok) found = rolesFromList(await response.text(), userId);
  } catch (error) {
    console.error("Group list:", error);
  }
  if (found) {
    await env.DB.prepare(
      "INSERT INTO group_answers (roblox_user_id, answer, updated_at) VALUES (?, ?, ?) ON CONFLICT(roblox_user_id) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at"
    ).bind(String(userId), JSON.stringify(found), now).run();
  } else {                           // GitHub does not answer: the last answer, which loses staff ranks when it gets old
    const row = await env.DB.prepare("SELECT answer FROM group_answers WHERE roblox_user_id = ?").bind(String(userId)).first();
    if (row) found = JSON.parse(row.answer);
  }
  return found;
}
