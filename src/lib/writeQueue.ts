export function createWriteQueue(write: (name: string, value: unknown) => Promise<void>, report: (message: string) => void) {
  // Serialize each store through durable completion, including retries.
  const writes = new Map<string, Promise<void>>();
  const failed = new Map<string, unknown>();
  const protectedStores = new Set<string>();

  function protectStore(name: string, reason: unknown) {
    protectedStores.add(name);
    report(`Cannot load ${name}. Autosave paused to preserve the original. ${reason}`);
  }

  function saveStore(name: string, value: unknown): Promise<void> {
    if (protectedStores.has(name)) return Promise.resolve();
    const previous = writes.get(name) ?? Promise.resolve();
    const next = previous.then(async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          await write(name, value);
          failed.delete(name);
          return;
        } catch (err) {
          if (attempt >= 2) {
            failed.set(name, value);
            report(`Could not save ${name}: ${err}`);
            return;
          }
          await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
        }
      }
    });
    writes.set(name, next);
    return next;
  }

  async function finishWrites() {
    // Include saves queued while the preceding batch is finishing.
    const drain = async () => {
      for (;;) {
        const batch = [...writes.values()];
        await Promise.all(batch);
        if (batch.length === writes.size && [...writes.values()].every((p, i) => p === batch[i])) return;
      }
    };
    await drain();
    for (const [name, value] of [...failed]) void saveStore(name, value);
    await drain();
    if (failed.size) throw new Error("Unsaved data in " + [...failed.keys()].join(", "));
  }

  return { saveStore, finishWrites, protectStore };
}
