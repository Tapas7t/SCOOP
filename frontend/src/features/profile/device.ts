/** "Chrome on Windows" from a user-agent string, for the signed-in devices list. */
export function describeDevice(userAgent: string | null): { label: string; mobile: boolean } {
  const ua = userAgent ?? '';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('OPR/')
      ? 'Opera'
      : ua.includes('SamsungBrowser/')
        ? 'Samsung Internet'
        : /(Chrome|CriOS)\//.test(ua)
          ? 'Chrome'
          : /(Firefox|FxiOS)\//.test(ua)
            ? 'Firefox'
            : /Version\/.*Safari\//.test(ua)
              ? 'Safari'
              : null;
  const os = ua.includes('iPhone')
    ? 'iPhone'
    : ua.includes('iPad')
      ? 'iPad'
      : ua.includes('Android')
        ? 'Android'
        : ua.includes('Windows')
          ? 'Windows'
          : ua.includes('CrOS')
            ? 'ChromeOS'
            : /Mac OS X|Macintosh/.test(ua)
              ? 'Mac'
              : ua.includes('Linux')
                ? 'Linux'
                : null;
  const mobile = /Mobi|iPhone|Android/.test(ua);
  if (browser && os) return { label: `${browser} on ${os}`, mobile };
  if (browser ?? os) return { label: (browser ?? os) as string, mobile };
  return { label: 'Unknown device', mobile };
}
