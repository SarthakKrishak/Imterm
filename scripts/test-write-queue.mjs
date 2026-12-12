import assert from "node:assert/strict";
import { createWriteQueue } from "../src/lib/writeQueue.ts";

const saved = [];
const errors = [];
let offline = false;
const first = Promise.withResolvers();
const queue = createWriteQueue(async (key, value) => {
  if (value === 1) await first.promise;
  if (offline) throw new Error("test write failure");
  saved.push([key, value]);
}, (message) => errors.push(message));

void queue.saveStore("session", 1);
const flushed = queue.finishWrites();
void queue.saveStore("session", 2);
await queue.saveStore("settings", 3);
assert.deepEqual(saved, [["settings", 3]]);
first.resolve();
await flushed;
assert.deepEqual(saved.slice(1), [["session", 1], ["session", 2]]);

offline = true;
await queue.saveStore("session", 4);
await assert.rejects(queue.finishWrites(), /session/);
offline = false;
await queue.saveStore("session", 5);
await queue.finishWrites();
assert.deepEqual(saved.at(-1), ["session", 5]);
assert.equal(saved.length, 4);

queue.protectStore("settings", "unreadable");
await queue.saveStore("settings", 6);
assert.equal(saved.length, 4);
assert.match(errors.at(-1), /Autosave paused/);
console.log("Write ordering, shutdown, recovery and protected-store checks passed.");
