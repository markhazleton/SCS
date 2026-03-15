const TRAILING_LOCATION_WORDS = new Set([
  'KS', 'KANSAS', 'USA', 'US',
  'SEDGWICK', 'COUNTY',
  'MULVANE', 'WICHITA', 'DERBY', 'HAYSVILLE', 'GODDARD', 'MAIZE',
  'ANDALE', 'CHENEY', 'CLEARWATER', 'COLWICH', 'GARDEN', 'PLAIN',
  'MOUNT', 'HOPE', 'PARK', 'VALLEY', 'CENTER', 'BEL', 'AIRE'
]);

const TOKEN_MAP = new Map([
  ['MT', 'MOUNT'],
  ['ST', 'STREET'],
  ['RD', 'ROAD'],
  ['AVE', 'AVENUE'],
  ['AV', 'AVENUE'],
  ['BLVD', 'BOULEVARD'],
  ['DR', 'DRIVE'],
  ['LN', 'LANE'],
  ['CT', 'COURT'],
  ['PL', 'PLACE'],
  ['PKWY', 'PARKWAY'],
  ['HWY', 'HIGHWAY']
]);

const SEDGWICK_BOUNDS = {
  minLat: 37.4,
  maxLat: 38.0,
  minLng: -97.8,
  maxLng: -97.1
};

export function normalizeWhitespace(value) {
  return (value || '').replace(/\s+/g, ' ').trim();
}

export function stripTrailingLocation(value) {
  const text = normalizeWhitespace(value);
  if (!text) return '';

  const tokens = text.split(' ');
  while (tokens.length > 1) {
    const last = (tokens[tokens.length - 1] || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!last) {
      tokens.pop();
      continue;
    }

    if (TRAILING_LOCATION_WORDS.has(last) || /^\d{5}(?:-\d{4})?$/.test(last)) {
      tokens.pop();
      continue;
    }

    break;
  }

  return tokens.join(' ').trim();
}

export function normalizeAddress(value) {
  const cleaned = normalizeWhitespace(value)
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const tokens = cleaned.split(' ').map((token) => {
    const upper = token.toUpperCase();
    return TOKEN_MAP.get(upper) || upper;
  });

  return tokens.join(' ').trim();
}

export function getHouseNumber(value) {
  const normalized = normalizeAddress(value);
  const match = normalized.match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

export function getAddressKey(value) {
  return normalizeAddress(stripTrailingLocation(value)).replace(/[^A-Z0-9 ]/g, '').trim();
}

export function getStreetKey(value) {
  const key = getAddressKey(value);
  return key.replace(/^\d+\s+/, '').trim();
}

export function isLikelySedgwickCoord(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (
    lat >= SEDGWICK_BOUNDS.minLat &&
    lat <= SEDGWICK_BOUNDS.maxLat &&
    lng >= SEDGWICK_BOUNDS.minLng &&
    lng <= SEDGWICK_BOUNDS.maxLng
  );
}

export function scoreAddressMatch(inputAddress, candidateAddress) {
  const inputKey = getAddressKey(inputAddress);
  const candidateKey = getAddressKey(candidateAddress);

  if (!inputKey || !candidateKey) return 0;

  let score = 0;

  if (inputKey === candidateKey) score += 60;
  else if (candidateKey.includes(inputKey) || inputKey.includes(candidateKey)) score += 35;

  const inputHouse = getHouseNumber(inputAddress);
  const candidateHouse = getHouseNumber(candidateAddress);
  if (inputHouse && candidateHouse) {
    if (inputHouse === candidateHouse) score += 20;
    else if (Math.abs(inputHouse - candidateHouse) <= 2) score += 8;
  }

  const inputStreet = getStreetKey(inputAddress);
  const candidateStreet = getStreetKey(candidateAddress);
  if (inputStreet && candidateStreet) {
    if (inputStreet === candidateStreet) score += 15;
    else if (candidateStreet.includes(inputStreet) || inputStreet.includes(candidateStreet)) score += 8;
  }

  return Math.max(0, Math.min(100, score));
}

export function deriveAddressSearchQueries(value) {
  const original = normalizeWhitespace(value);
  if (!original) return [];

  const set = new Set();
  set.add(original);

  let stripped = stripTrailingLocation(original);
  if (stripped && stripped !== original) set.add(stripped);

  const parts = stripped ? stripped.split(' ') : [];
  if (parts.length > 2) {
    set.add(parts.slice(0, -1).join(' '));
  }

  if (parts.length > 3) {
    set.add(parts.slice(0, -2).join(' '));
  }

  return Array.from(set).filter(Boolean);
}

export function scoreGeocodeCandidate(inputAddress, candidateAddress, lat, lng, source, metadata = {}) {
  let score = scoreAddressMatch(inputAddress, candidateAddress);

  if (isLikelySedgwickCoord(lat, lng)) score += 20;
  else score -= 25;

  const county = (metadata.county || '').toUpperCase();
  if (county.includes('SEDGWICK')) score += 10;

  const state = (metadata.state || '').toUpperCase();
  if (state === 'KS' || state === 'KANSAS') score += 5;

  if (source === 'census') score += 5;

  return Math.max(0, Math.min(100, score));
}
