// node scripts/test-limits.mjs — checks usage-limit parsing against the agents' real wording.
import assert from "node:assert/strict";
const { parseLimit } = await import("../src/terminal/limits.ts");

const now = new Date(2026, 11, 5, 14, 0, 0); // 5 Dec 2026, 2:00 PM local
const at = (y, mo, d, h, mi) => new Date(y, mo, d, h, mi, 0, 0).getTime();

// Codex
assert.equal(parseLimit(["■ You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at 3:05 PM."], now).resetAt, at(2026, 11, 5, 15, 5));
assert.equal(parseLimit(["You've hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at 1:30 PM."], now).resetAt, at(2026, 11, 6, 13, 30)); // already past today → tomorrow
assert.equal(parseLimit(["You've hit your usage limit. or try again at 9:00 AM on 7 Dec 2026."], now).resetAt, at(2026, 11, 7, 9, 0));
assert.equal(parseLimit(["You've hit your usage limit. Try again in 2 hours 14 minutes."], now).resetAt, now.getTime() + (2 * 60 + 14) * 60_000);
// Claude Code
assert.equal(parseLimit(["Claude usage limit reached. Your limit will reset at 7pm (Asia/Kolkata)."], now).resetAt, at(2026, 11, 5, 19, 0));
assert.equal(parseLimit(["5-hour limit reached ∙ resets 3am"], now).resetAt, at(2026, 11, 6, 3, 0));
// A limit with no time it can read: still a limit, just no reset time
assert.deepEqual(parseLimit(["You've hit your usage limit. To get more access now, send a request to your admin."], now), {});
// Not limits
assert.equal(parseLimit(["⏺ I'll add rate limiting to the API.", "The rate limit resets every minute"], now), null);
assert.equal(parseLimit(["Remaining usage on the 5-hour usage limit"], now), null);
// An old message that has scrolled above the last 12 lines doesn't count
assert.equal(parseLimit(["You've hit your usage limit. try again at 3:05 PM.", ...Array(14).fill("› continue")], now), null);
// Labels
assert.match(parseLimit(["You’ve hit your usage limit. try again at 3:05 PM."], now)?.label ?? "", /3:05/);
console.log("limits: all cases pass");
