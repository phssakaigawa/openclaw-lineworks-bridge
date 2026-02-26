import { getAccessToken } from './oauth.js';
import { config } from '../config.js';

const LW_API_BASE = 'https://www.worksapis.com/v1.0';

// Cache user info to avoid repeated API calls
const userCache = new Map();
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes

/**
 * Check if a user is allowed to interact with the bot.
 * Returns true if access control is disabled or the user is allowed.
 */
export async function isUserAllowed(userId) {
  if (!config.accessControl.enabled) {
    return true;
  }

  // Check user ID allowlist first (no API call needed)
  if (config.accessControl.allowedUserIds.length > 0) {
    if (config.accessControl.allowedUserIds.includes(userId)) {
      return true;
    }
  }

  // Check title-based filter
  if (config.accessControl.allowedTitles.length > 0) {
    const userInfo = await getUserInfo(userId);
    if (userInfo) {
      const userTitle = userInfo.levelName || userInfo.positionName || '';
      const allowed = config.accessControl.allowedTitles.some(title =>
        userTitle.includes(title)
      );
      if (allowed) {
        console.log(`[access] User ${userId} allowed (title: ${userTitle})`);
        return true;
      }
      console.log(`[access] User ${userId} denied (title: "${userTitle}", allowed: [${config.accessControl.allowedTitles.join(', ')}])`);
    }
  }

  // If only userIds are configured and user is not in the list
  if (config.accessControl.allowedUserIds.length > 0 && config.accessControl.allowedTitles.length === 0) {
    console.log(`[access] User ${userId} denied (not in allowedUserIds)`);
    return false;
  }

  return false;
}

/**
 * Get LINE WORKS user info (with caching).
 */
async function getUserInfo(userId) {
  // Check cache
  const cached = userCache.get(userId);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL) {
    return cached.data;
  }

  try {
    const token = await getAccessToken();
    const url = `${LW_API_BASE}/users/${userId}`;

    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${token}` },
    });

    if (!res.ok) {
      console.error(`[user-check] Failed to get user info: ${res.status}`);
      return null;
    }

    const data = await res.json();
    userCache.set(userId, { data, fetchedAt: Date.now() });
    console.log(`[user-check] User ${userId}: name=${data.userName?.lastName}${data.userName?.firstName}, level=${data.levelName}, position=${data.positionName}`);
    return data;
  } catch (err) {
    console.error(`[user-check] Error fetching user info:`, err.message);
    return null;
  }
}
