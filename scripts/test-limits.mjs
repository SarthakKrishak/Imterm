// node scripts/test-limits.mjs — checks usage-limit parsing against the agents' real wording.
import assert from "node:assert/strict";
const { LimitWatch, parseLimit } = await import("../src/terminal/limits.ts");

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

// The message stays on screen and is read again and again: one limit, one wait.
const later = (min) => new Date(now.getTime() + min * 60_000);
{
  const line = ["You've hit your usage limit. Try again in 2 hours 14 minutes."];
  const watch = new LimitWatch();
  assert.ok(watch.isNew(parseLimit(line, now)));
  watch.start(parseLimit(line, now));
  assert.ok(!watch.isNew(parseLimit(line, later(5))), "the same message started the wait over");
  assert.ok(watch.isNew(parseLimit(["You've hit your usage limit. Try again in 4 hours."], later(5))), "a different wait is a new limit");
}
{
  const line = ["You've hit your usage limit. try again at 3:05 PM."];
  const watch = new LimitWatch();
  watch.start(parseLimit(line, now));
  // A minute after it reset, before Termium continues: still today's.
  assert.equal(parseLimit(line, later(66)).resetAt, at(2026, 11, 5, 15, 5));
  assert.ok(!watch.isNew(parseLimit(line, later(66))));
  // Continued, with the old message still on screen: not tomorrow's limit.
  watch.finish();
  assert.ok(!watch.isNew(parseLimit(line, later(67))), "a limit already dealt with was scheduled again");
  // It scrolls away; the same words tomorrow are a new limit.
  watch.gone();
  assert.ok(watch.isNew(parseLimit(line, later(24 * 60))));
}
assert.ok(!new LimitWatch().isNew({}), "a limit with no time can't be waited for");
console.log("limits: all cases pass");
