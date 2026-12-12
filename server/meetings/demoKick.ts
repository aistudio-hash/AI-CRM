/**
 * The API routes whose success can create, move, reassign or cancel a Business Associate demo. After one of them succeeds, the Google
 * Calendar sync runs at once (in the background, after the response), so the Meet link reaches the BA and the client in seconds instead of at
 * the next scheduled run. The scheduled run stays the safety net: this kick only shortens the wait, and failing quietly is fine.
 */
const DEMO_PATHS: RegExp[] = [
  /^\/demo-pipeline\/leads\/[^/]+\/book$/,
  /^\/demo-pipeline\/demos\/[^/]+\/(start|end|client-no-show|hand-back)$/,
  /^\/ba\/demos(\/[^/]+)?$/,
  /^\/ba\/demos\/[^/]+\/status$/,
  /^\/ba\/contacts\/[^/]+\/(demo-status|reassign)$/,
  /^\/telecaller\/leads\/[^/]+\/demo-required$/,
  /^\/crocodial\/leads\/[^/]+\/demo-required$/
];

export function changesDemos(method: string, path: string): boolean {
  return method !== 'GET' && DEMO_PATHS.some(rx => rx.test(path));
}
