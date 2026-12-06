/**
 * Several parts of one screen that ask for the same list at the same moment share one download.
 *
 * The ticket and task hooks are mounted many times on some dashboards (a counter here, a list there, a profile panel), and each instance
 * used to download the whole list for itself, at sign-in and again on every live change. With this, instances that ask while a download
 * for the same key is under way receive that download's result; each still keeps its own state.
 *
 * Nothing is kept after the download ends, so nothing can go stale and nothing outlives a sign-out. `fresh` is for a reload that follows
 * the person's own change: it never joins a download that started before the change, so the screen shows the change.
 */
const underWay = new Map<string, Promise<unknown>>();

export function sharedLoad<T>(key: string, load: () => Promise<T>, fresh = false): Promise<T> {
  if (!fresh) {
    const running = underWay.get(key);
    if (running) return running as Promise<T>;
  }
  const mine: Promise<T> = load().finally(() => {
    if (underWay.get(key) === mine) underWay.delete(key);
  });
  underWay.set(key, mine);
  return mine;
}
