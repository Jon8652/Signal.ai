export function investorUrl(raw: string) {
  const url = new URL(raw.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
    !/^[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/i.test(url.hostname) || /\.(local|internal|localhost)$/i.test(url.hostname))
    throw Error('Enter a public HTTPS investor-relations URL.');
  return url.href;
}

const corporateDomains = ['alibabagroup.com', 'nebius.com', 'coreweave.com', 'aboutamazon.com', 'asml.com', 'bydglobal.com', 'mi.com', 'nvidia.com', 'sap.com', 'atmeta.com', 'broadcom.com', 'sofi.com', 'nio.com', 'iren.com', 'rocketlabcorp.com'];
export function issuerHostMatches(first: string, second: string) {
  if (first.replace(/^www\./, '') === second.replace(/^www\./, '')) return true;
  const belongs = (host: string, domain: string) => host === domain || host.endsWith('.' + domain);
  return corporateDomains.some(domain => belongs(first, domain) && belongs(second, domain));
}
