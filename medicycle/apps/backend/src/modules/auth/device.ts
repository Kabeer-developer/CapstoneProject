export interface DeviceInfo {
  browser: string;
  os: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown';
}

const BROWSERS: Array<[RegExp, string]> = [
  [/Edg(e|A|iOS)?\/\d+/, 'Edge'],
  [/OPR\/\d+|Opera/, 'Opera'],
  [/SamsungBrowser\/\d+/, 'Samsung Internet'],
  [/Firefox\/\d+|FxiOS\/\d+/, 'Firefox'],
  [/CriOS\/\d+|Chrome\/\d+/, 'Chrome'],
  [/Version\/\d+.*Safari\//, 'Safari'],
];

const SYSTEMS: Array<[RegExp, string]> = [
  [/Windows NT/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
];

/** Coarse, privacy-friendly device label for the "Active sessions" list. No versions or fingerprints. */
export function parseUserAgent(userAgent: string | undefined): DeviceInfo {
  const ua = (userAgent ?? '').slice(0, 512);
  if (!ua) return { browser: 'Unknown browser', os: 'Unknown OS', deviceType: 'unknown' };

  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Unknown browser';
  const os = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Unknown OS';

  let deviceType: DeviceInfo['deviceType'] = 'desktop';
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) deviceType = 'tablet';
  else if (/Mobi|iPhone|iPod/.test(ua)) deviceType = 'mobile';
  else if (os === 'Unknown OS') deviceType = 'unknown';

  return { browser, os, deviceType };
}
