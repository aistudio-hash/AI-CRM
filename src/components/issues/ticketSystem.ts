import type { DevBugEnvironment } from '../../../shared/contracts';

/**
 * Phase 3a: the "More details" of a ticket start from what the browser already knows (the reporter can change or clear them).
 * Only the kind of device and the browser / system names and major versions: never the full user-agent string.
 */
export interface TicketSystemGuess { device: string; browser: string; os: string; environment: DevBugEnvironment }

const major = (ua: string, re: RegExp) => { const m = ua.match(re); return m ? ` ${m[1]}` : ''; };

export function guessTicketSystem(ua: string, host: string): TicketSystemGuess {
  const browser =
    /Edg\//.test(ua) ? `Edge${major(ua, /Edg\/(\d+)/)}`
    : /OPR\//.test(ua) ? `Opera${major(ua, /OPR\/(\d+)/)}`
    : /SamsungBrowser\//.test(ua) ? `Samsung Internet${major(ua, /SamsungBrowser\/(\d+)/)}`
    : /Firefox\//.test(ua) ? `Firefox${major(ua, /Firefox\/(\d+)/)}`
    : /CriOS\//.test(ua) ? `Chrome${major(ua, /CriOS\/(\d+)/)}`
    : /Chrome\//.test(ua) ? `Chrome${major(ua, /Chrome\/(\d+)/)}`
    : /Safari\//.test(ua) ? `Safari${major(ua, /Version\/(\d+)/)}`
    : '';
  const os =
    /Windows NT/.test(ua) ? 'Windows'
    : /Android/.test(ua) ? `Android${major(ua, /Android (\d+)/)}`
    : /iPhone|iPad|iPod/.test(ua) ? `iOS${major(ua, /OS (\d+)_/)}`
    : /Mac OS X/.test(ua) ? 'macOS'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Linux/.test(ua) ? 'Linux'
    : '';
  const device = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'Tablet' : /Mobi|iPhone|Android/.test(ua) ? 'Phone' : ua ? 'Computer' : '';
  // the testing site is test.amuwacorporation.com (docs/TESTING_ENVIRONMENT.md); a developer's own machine is "somewhere else"
  const h = host.toLowerCase();
  const environment: DevBugEnvironment = h.startsWith('test.') ? 'TESTING' : h === 'localhost' || h === '127.0.0.1' || h.endsWith('.local') ? 'OTHER' : 'PRODUCTION';
  return { device, browser, os, environment };
}
