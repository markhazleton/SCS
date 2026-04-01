function escapeHTML(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanAddress(address) {
  return String(address || '').replace(/\s+/g, ' ').trim();
}

function formatCurrency(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(numeric);
}

function formatNumber(value, options = {}) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '—';
  return new Intl.NumberFormat('en-US', options).format(numeric);
}

function toFiniteNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function extractPropertyFacts(source) {
  const parcel = source?.enrichment?.parcel || source?.parcel || {};
  const totalSquareFeet = toFiniteNumber(parcel.totalSquareFeet ?? source?.totalSquareFeet);
  const bedrooms = toFiniteNumber(parcel.bedrooms ?? source?.bedrooms);
  const fullBaths = toFiniteNumber(parcel.fullBaths ?? source?.fullBaths);
  const halfBaths = toFiniteNumber(parcel.halfBaths ?? source?.halfBaths);
  const bathrooms = fullBaths === null && halfBaths === null
    ? null
    : (fullBaths ?? 0) + ((halfBaths ?? 0) * 0.5);

  return {
    totalSquareFeet,
    bedrooms,
    fullBaths,
    halfBaths,
    bathrooms,
  };
}

function formatBathroomCount(fullBaths, halfBaths) {
  const bathroomCount = extractPropertyFacts({ fullBaths, halfBaths }).bathrooms;
  if (bathroomCount === null) return '—';
  return formatNumber(bathroomCount, {
    minimumFractionDigits: Number.isInteger(bathroomCount) ? 0 : 1,
    maximumFractionDigits: 1,
  });
}

function formatPropertyFacts(source) {
  const facts = extractPropertyFacts(source);
  const parts = [];

  if (facts.totalSquareFeet !== null) parts.push(`${formatNumber(facts.totalSquareFeet)} sq ft`);
  if (facts.bedrooms !== null) parts.push(`${formatNumber(facts.bedrooms)} bd`);
  if (facts.bathrooms !== null) parts.push(`${formatBathroomCount(facts.fullBaths, facts.halfBaths)} ba`);

  return parts.length ? parts.join(' • ') : '—';
}

function formatSignedPercent(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '—';
  const prefix = numeric > 0 ? '+' : '';
  return `${prefix}${numeric.toFixed(2)}%`;
}

function formatDate(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString();
}

function renderFieldList(elementId, fields) {
  const container = document.getElementById(elementId);
  if (!container) return;

  container.innerHTML = `
    <div class="detail-field-list">
      ${fields.map((field) => `
        <div class="detail-field-item">
          <div class="detail-field-label">${escapeHTML(field.label)}</div>
          <div class="detail-field-value">${escapeHTML(field.value)}</div>
        </div>
      `).join('')}
    </div>
  `;
}

function normalizeAddressForMatch(addr) {
  if (!addr) return '';
  const tokenMap = {
    MT: 'MOUNT',
    ST: 'STREET',
    RD: 'ROAD',
    AVE: 'AVENUE',
    AV: 'AVENUE',
    BLVD: 'BOULEVARD',
    DR: 'DRIVE',
    LN: 'LANE',
    CT: 'COURT',
    PL: 'PLACE',
    PKWY: 'PARKWAY',
  };

  return cleanAddress(addr)
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((token) => tokenMap[token.toUpperCase()] || token.toUpperCase())
    .join(' ')
    .trim();
}

function scoreCompSearchMatch(targetAddress, candidateAddress) {
  const target = normalizeAddressForMatch(targetAddress);
  const candidate = normalizeAddressForMatch(candidateAddress);
  if (!target || !candidate) return 0;

  let score = 0;
  if (target === candidate) score += 60;
  else if (candidate.includes(target) || target.includes(candidate)) score += 35;

  const targetHouse = (target.match(/^(\d+)/) || [])[1] || '';
  const candidateHouse = (candidate.match(/^(\d+)/) || [])[1] || '';
  if (targetHouse && candidateHouse) {
    if (targetHouse === candidateHouse) score += 25;
    else if (Math.abs(Number(targetHouse) - Number(candidateHouse)) <= 2) score += 8;
  }

  const targetStreet = target.replace(/^\d+\s+/, '');
  const candidateStreet = candidate.replace(/^\d+\s+/, '');
  if (targetStreet && candidateStreet) {
    if (targetStreet === candidateStreet) score += 15;
    else if (candidateStreet.includes(targetStreet) || targetStreet.includes(candidateStreet)) score += 8;
  }

  return Math.max(0, Math.min(100, score));
}

function buildCompSearchQueries(address) {
  const base = cleanAddress(address || '');
  if (!base) return [];

  const set = new Set([base]);
  const parts = base.split(' ').filter(Boolean);
  if (parts.length > 2) set.add(parts.slice(0, -1).join(' '));
  if (parts.length > 3) set.add(parts.slice(0, -2).join(' '));
  return Array.from(set);
}

async function extractComparableSalesReportTextFromPdf(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  const streamRegex = /stream[\r\n]+([\s\S]*?)[\r\n]+endstream/gm;
  let match;
  let text = '';

  async function inflateBinary(binaryChunk) {
    const chunkBytes = Uint8Array.from(binaryChunk, (char) => char.charCodeAt(0));
    const stream = new Blob([chunkBytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    const inflatedBuffer = await new Response(stream).arrayBuffer();
    return Array.from(new Uint8Array(inflatedBuffer), (byte) => String.fromCharCode(byte)).join('');
  }

  while ((match = streamRegex.exec(binary)) !== null) {
    try {
      const inflated = await inflateBinary(match[1]);
      const textMatches = inflated.match(/\((?:[^)(]|\\[)(])*\)/g);
      if (textMatches) {
        text += textMatches.map((item) => item.slice(1, -1).replace(/\\(\(|\))/g, '$1')).join(' ') + '\n';
      }
    } catch {
      // Ignore non-deflate or non-text streams.
    }
  }

  return text;
}

async function fetchComparableSalesFromLiveReport(pin) {
  const response = await fetch(`/api/scrape/report?pin=${encodeURIComponent(pin)}&t=${Date.now()}`);
  if (!response.ok) {
    throw new Error('Comparable PDF could not be loaded.');
  }

  const text = await extractComparableSalesReportTextFromPdf(await response.arrayBuffer());
  const quickRefs = (text.match(/R\d+/g) || []).slice(0, 5);
  const yearBuiltMatch = text.match(/Property ID[\s\S]*?Address\s+((?:\d{4}\s+){5,6})Year Built/);
  const addressMatch = text.match(/Property ID\s+([\s\S]*?)\s+Address/);
  const mktAdjMatch = text.match(/((?:\$?\d{1,3}(?:,\d{3})*\s*)+)MKT Adj Sale Price/);
  const compSalesValueMatch = text.match(/\$?([\d,]+)\s*Comp Sale Value/);

  let addresses = [];
  if (addressMatch) {
    const rawAddresses = addressMatch[1]
      .replace(/\n/g, ' ')
      .replace(/(\d)\s+(?=\d)/g, '$1')
      .trim();
    const matched = rawAddresses.match(/\d+\s+[A-Z][\s\S]*?(?=\s+\d+\s+[A-Z]|$)/g);
    if (matched) addresses = matched.map((value) => cleanAddress(value));
  }

  const years = yearBuiltMatch ? Array.from(yearBuiltMatch[1].matchAll(/\d{4}/g)).map((matchItem) => matchItem[0]) : [];
  const prices = mktAdjMatch
    ? Array.from(mktAdjMatch[1].matchAll(/\$?\d{1,3}(?:,\d{3})*/g))
        .map((matchItem) => parseInt(matchItem[0].replace(/[$,]/g, ''), 10))
        .filter((value) => Number.isFinite(value) && value > 0)
    : [];

  const compCount = prices.length;
  const comps = [];
  for (let index = 0; index < compCount; index += 1) {
    comps.push({
      quickRef: quickRefs[index] || `Comp ${index + 1}`,
      yearBuilt: years[index] || '',
      mktAdjSalePrice: prices[index] || 0,
      address: addresses[index] || 'Unknown Address',
    });
  }

  return {
    comps,
    compSalesValue: compSalesValueMatch ? parseInt(compSalesValueMatch[1].replace(/,/g, ''), 10) : null,
  };
}

function getSortedAppraisals(property) {
  return [...(property?.appraisals || [])]
    .map((row) => ({ ...row, year: Number(row?.year), total: Number(row?.total) }))
    .filter((row) => Number.isFinite(row.year) && Number.isFinite(row.total) && row.total > 0)
    .sort((left, right) => right.year - left.year);
}

function getPeriodAppreciation(property, periodYears) {
  const appraisals = getSortedAppraisals(property);
  if (appraisals.length === 0) return null;

  const latest = appraisals[0];
  const baselineYear = latest.year - periodYears;
  const baseline = appraisals.find((row) => row.year === baselineYear);
  if (!baseline || baseline.total <= 0) {
    return {
      latestPeriodLabel: latest.year ? String(latest.year) : null,
      latestValue: latest.total,
      baselinePeriodLabel: baselineYear ? String(baselineYear) : null,
      baselineValue: null,
      percentIncrease: null,
    };
  }

  return {
    latestPeriodLabel: String(latest.year),
    latestValue: latest.total,
    baselinePeriodLabel: String(baseline.year),
    baselineValue: baseline.total,
    percentIncrease: ((latest.total - baseline.total) / baseline.total) * 100,
  };
}

function getAllAvailableAppreciation(property) {
  const appraisals = getSortedAppraisals(property);
  if (appraisals.length === 0) return null;

  const latest = appraisals[0];
  const baseline = appraisals[appraisals.length - 1];
  if (!baseline || baseline.total <= 0 || baseline.year === latest.year) {
    return {
      latestPeriodLabel: latest.year ? String(latest.year) : null,
      latestValue: latest.total,
      baselinePeriodLabel: baseline?.year ? String(baseline.year) : null,
      baselineValue: baseline?.total ?? null,
      percentIncrease: null,
    };
  }

  return {
    latestPeriodLabel: String(latest.year),
    latestValue: latest.total,
    baselinePeriodLabel: String(baseline.year),
    baselineValue: baseline.total,
    percentIncrease: ((latest.total - baseline.total) / baseline.total) * 100,
  };
}

function sortHomesByPercentDesc(left, right) {
  const leftPercent = Number(left.percentIncrease);
  const rightPercent = Number(right.percentIncrease);
  const leftValid = Number.isFinite(leftPercent);
  const rightValid = Number.isFinite(rightPercent);

  if (leftValid && rightValid && leftPercent !== rightPercent) return rightPercent - leftPercent;
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  return cleanAddress(left.address || '').localeCompare(cleanAddress(right.address || ''));
}

function buildDatasetFromResolutionResults(results, period) {
  const homes = results.map((result) => {
    if (!result.property) {
      return {
        pin: null,
        address: result.address || null,
        totalSquareFeet: null,
        bedrooms: null,
        fullBaths: null,
        halfBaths: null,
        bathrooms: null,
        latestPeriodLabel: null,
        latestValue: null,
        baselinePeriodLabel: null,
        baselineValue: null,
        percentIncrease: null,
      };
    }

    const appreciation = period === 'all'
      ? getAllAvailableAppreciation(result.property)
      : getPeriodAppreciation(result.property, 5);
    const facts = extractPropertyFacts(result.property);

    return {
      pin: result.property.pin || null,
      address: result.property.address || result.address || null,
      totalSquareFeet: facts.totalSquareFeet,
      bedrooms: facts.bedrooms,
      fullBaths: facts.fullBaths,
      halfBaths: facts.halfBaths,
      bathrooms: facts.bathrooms,
      latestPeriodLabel: appreciation?.latestPeriodLabel ?? null,
      latestValue: appreciation?.latestValue ?? null,
      baselinePeriodLabel: appreciation?.baselinePeriodLabel ?? null,
      baselineValue: appreciation?.baselineValue ?? null,
      percentIncrease: appreciation?.percentIncrease ?? null,
    };
  }).sort(sortHomesByPercentDesc);

  return applyStatsFromHomes({
    propertyCount: homes.length,
    homesWithHistory: homes.filter((home) => Number.isFinite(Number(home.percentIncrease))).length,
    min: null,
    max: null,
    mean: null,
    mode: null,
    lowestHome: null,
    highestHome: null,
    latestColumnLabel: 'Latest Appraisal',
    baselineColumnLabel: period === 'all' ? 'Earliest Appraisal' : '5 Years Earlier',
    periodLabel: period === 'all' ? 'All Available' : '5-Year',
    homes,
  });
}

function applyStatsFromHomes(dataset) {
  if (!dataset) return null;

  const validHomes = (dataset.homes || [])
    .filter((home) => Number.isFinite(Number(home.percentIncrease)))
    .sort(sortHomesByPercentDesc);
  const percentages = validHomes.map((home) => Number(home.percentIncrease));
  const counts = new Map();
  for (const value of percentages) {
    const key = value.toFixed(2);
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  let mode = null;
  let highestCount = 1;
  for (const [key, count] of counts.entries()) {
    if (count > highestCount) {
      highestCount = count;
      mode = Number(key);
    }
  }

  return {
    ...dataset,
    min: percentages.length ? Math.min(...percentages) : null,
    max: percentages.length ? Math.max(...percentages) : null,
    mean: percentages.length ? percentages.reduce((sum, value) => sum + value, 0) / percentages.length : null,
    mode,
    lowestHome: validHomes[validHomes.length - 1] || null,
    highestHome: validHomes[0] || null,
  };
}

function renderSummaryCards(property, comparableCount) {
  const container = document.getElementById('appealSummaryGrid');
  if (!container) return;

  const latestAppraisal = getSortedAppraisals(property)[0];
  const subject5Year = getPeriodAppreciation(property, 5);
  const subjectAll = getAllAvailableAppreciation(property);

  const cards = [
    { label: 'Subject PIN', value: property.pin || '—' },
    { label: 'Latest Appraisal', value: formatCurrency(latestAppraisal?.total) },
    { label: 'Subject 5Y Change', value: formatSignedPercent(subject5Year?.percentIncrease) },
    { label: 'Subject All-Data Change', value: formatSignedPercent(subjectAll?.percentIncrease) },
    { label: 'County Comparable Count', value: String(comparableCount) },
    { label: 'Street Evidence Homes', value: String(property.streetAppreciation?.appraisalPeriods?.['5']?.propertyCount || 0) },
  ];

  container.innerHTML = cards.map((card) => `
    <article class="glass detail-summary-card">
      <div class="detail-summary-label">${escapeHTML(card.label)}</div>
      <div class="detail-summary-value">${escapeHTML(card.value)}</div>
    </article>
  `).join('');
}

function renderChecklist(elementId, items) {
  const container = document.getElementById(elementId);
  if (!container) return;

  container.innerHTML = `
    <ol class="appeal-checklist-list">
      ${items.map((item) => `<li>${item}</li>`).join('')}
    </ol>
  `;
}

function renderComparisonSection(elementId, titleLead, dataset) {
  const container = document.getElementById(elementId);
  if (!container) return;

  if (!dataset || dataset.propertyCount === 0) {
    container.innerHTML = '<p class="detail-empty">No usable appraisal history was available for this evidence set.</p>';
    return;
  }

  container.innerHTML = `
    <p class="appeal-section-lead">${escapeHTML(titleLead)}</p>
    <div class="street-comparison-meta">
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Homes Found</span>
        <span class="street-comparison-stat-value">${escapeHTML(String(dataset.propertyCount))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Homes With History</span>
        <span class="street-comparison-stat-value">${escapeHTML(String(dataset.homesWithHistory))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Min Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(dataset.min))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Mean Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(dataset.mean))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Max Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(dataset.max))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Mode Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(dataset.mode === null ? 'No repeat' : formatSignedPercent(dataset.mode))}</span>
      </div>
    </div>
    <div class="appeal-mini-grid">
      <div class="street-comparison-stat street-comparison-stat-wide">
        <span class="street-comparison-stat-label">Highest Increase Home</span>
        <span class="street-comparison-stat-value">${escapeHTML(cleanAddress(dataset.highestHome?.address) || '—')}</span>
        <div class="detail-table-subtext">PIN ${escapeHTML(dataset.highestHome?.pin || '—')} • ${escapeHTML(formatSignedPercent(dataset.highestHome?.percentIncrease))}</div>
      </div>
      <div class="street-comparison-stat street-comparison-stat-wide">
        <span class="street-comparison-stat-label">Lowest Increase Home</span>
        <span class="street-comparison-stat-value">${escapeHTML(cleanAddress(dataset.lowestHome?.address) || '—')}</span>
        <div class="detail-table-subtext">PIN ${escapeHTML(dataset.lowestHome?.pin || '—')} • ${escapeHTML(formatSignedPercent(dataset.lowestHome?.percentIncrease))}</div>
      </div>
    </div>
    <div class="detail-table-wrap">
      <table class="detail-table">
        <thead>
          <tr>
            <th>Address</th>
            <th>PIN</th>
            <th>Property Facts</th>
            <th>${escapeHTML(dataset.latestColumnLabel)}</th>
            <th>${escapeHTML(dataset.baselineColumnLabel)}</th>
            <th>${escapeHTML(dataset.periodLabel)} Change</th>
          </tr>
        </thead>
        <tbody>
          ${dataset.homes.map((home) => `
            <tr>
              <td>${escapeHTML(cleanAddress(home.address) || '—')}</td>
              <td>${escapeHTML(home.pin || '—')}</td>
              <td>${escapeHTML(formatPropertyFacts(home))}</td>
              <td>
                ${escapeHTML(formatCurrency(home.latestValue))}
                <div class="detail-table-subtext">${escapeHTML(home.latestPeriodLabel || '—')}</div>
              </td>
              <td>
                ${escapeHTML(formatCurrency(home.baselineValue))}
                <div class="detail-table-subtext">${escapeHTML(home.baselinePeriodLabel || '—')}</div>
              </td>
              <td class="${Number.isFinite(Number(home.percentIncrease)) ? (Number(home.percentIncrease) >= 0 ? 'detail-positive' : 'detail-negative') : ''}">${escapeHTML(formatSignedPercent(home.percentIncrease))}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderComparableResolution(results) {
  const container = document.getElementById('appealComparableResolution');
  if (!container) return;

  if (!results.length) {
    container.innerHTML = '<p class="detail-empty">No county comparable records were available to resolve.</p>';
    return;
  }

  container.innerHTML = `
    <div class="detail-table-wrap">
      <table class="detail-table">
        <thead>
          <tr>
            <th>Quick Ref</th>
            <th>County Comparable Address</th>
            <th>Resolved Property</th>
            <th>Property Facts</th>
            <th>Match Score</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${results.map((result) => `
            <tr>
              <td>${escapeHTML(result.quickRef || '—')}</td>
              <td>${escapeHTML(cleanAddress(result.address) || '—')}</td>
              <td>${escapeHTML(cleanAddress(result.resolvedAddress) || 'Not resolved')}</td>
              <td>${escapeHTML(result.property ? formatPropertyFacts(result.property) : '—')}</td>
              <td>${escapeHTML(result.matchScore === null ? '—' : String(result.matchScore))}</td>
              <td>${escapeHTML(result.status)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function makeSheetFromRows(XLSX, rows) {
  if (rows.length === 0) {
    return XLSX.utils.aoa_to_sheet([['No data available']]);
  }
  return XLSX.utils.json_to_sheet(rows);
}

function appendSheet(XLSX, workbook, name, rows) {
  const sanitizedName = String(name || 'Sheet')
    .replace(/[\\/*?:\[\]]/g, ' ')
    .slice(0, 31);
  XLSX.utils.book_append_sheet(workbook, makeSheetFromRows(XLSX, rows), sanitizedName || 'Sheet');
}

function buildOverviewRows(property, comparableSales, resolutionResults, streetFiveYearDataset, streetAllDataset, comparableFiveYearDataset, comparableAllDataset) {
  const facts = extractPropertyFacts(property);
  const latestAppraisal = getSortedAppraisals(property)[0];

  return [{
    pin: property.pin || '',
    address: cleanAddress(property.address) || '',
    owner: property.owner || '',
    yearBuilt: toFiniteNumber(property.enrichment?.parcel?.yearBuilt),
    totalSquareFeet: facts.totalSquareFeet,
    bedrooms: facts.bedrooms,
    bathrooms: facts.bathrooms,
    fullBaths: facts.fullBaths,
    halfBaths: facts.halfBaths,
    latestAppraisal: latestAppraisal?.total ?? null,
    lastEnrichedAt: property.enrichment?.status?.lastEnrichedAt || '',
    countyComparableCount: comparableSales.length,
    resolvedCountyComparableCount: resolutionResults.filter((result) => result.status === 'Resolved').length,
    streetFiveYearHomes: streetFiveYearDataset?.propertyCount ?? 0,
    streetFiveYearMeanChange: streetFiveYearDataset?.mean ?? null,
    streetAllHomes: streetAllDataset?.propertyCount ?? 0,
    streetAllMeanChange: streetAllDataset?.mean ?? null,
    countyFiveYearHomes: comparableFiveYearDataset?.propertyCount ?? 0,
    countyFiveYearMeanChange: comparableFiveYearDataset?.mean ?? null,
    countyAllHomes: comparableAllDataset?.propertyCount ?? 0,
    countyAllMeanChange: comparableAllDataset?.mean ?? null,
  }];
}

function buildSubjectAppraisalRows(property) {
  return getSortedAppraisals(property).map((row) => ({
    year: row.year,
    land: toFiniteNumber(row.land),
    improvements: toFiniteNumber(row.improvements),
    total: toFiniteNumber(row.total),
  }));
}

function buildCountyComparableRows(comparableSales) {
  return comparableSales.map((comp) => ({
    quickRef: comp.quickRef || '',
    address: cleanAddress(comp.address) || '',
    yearBuilt: toFiniteNumber(comp.yearBuilt),
    marketAdjustedSalePrice: toFiniteNumber(comp.mktAdjSalePrice),
  }));
}

function buildResolutionRows(results) {
  return results.map((result) => {
    const facts = extractPropertyFacts(result.property);

    return {
      quickRef: result.quickRef || '',
      countyComparableAddress: cleanAddress(result.address) || '',
      resolvedPin: result.property?.pin || '',
      resolvedAddress: cleanAddress(result.resolvedAddress) || '',
      totalSquareFeet: facts.totalSquareFeet,
      bedrooms: facts.bedrooms,
      bathrooms: facts.bathrooms,
      fullBaths: facts.fullBaths,
      halfBaths: facts.halfBaths,
      matchScore: result.matchScore,
      status: result.status || '',
    };
  });
}

function buildDatasetRows(dataset) {
  return (dataset?.homes || []).map((home) => {
    const facts = extractPropertyFacts(home);
    return {
      address: cleanAddress(home.address) || '',
      pin: home.pin || '',
      totalSquareFeet: facts.totalSquareFeet,
      bedrooms: facts.bedrooms,
      bathrooms: facts.bathrooms,
      fullBaths: facts.fullBaths,
      halfBaths: facts.halfBaths,
      latestPeriod: home.latestPeriodLabel || '',
      latestValue: toFiniteNumber(home.latestValue),
      baselinePeriod: home.baselinePeriodLabel || '',
      baselineValue: toFiniteNumber(home.baselineValue),
      percentIncrease: toFiniteNumber(home.percentIncrease),
    };
  });
}

function buildWorkbookFileName(property) {
  const label = cleanAddress(property.address) || property.pin || 'appeal-packet';
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

  return `${slug || 'appeal-packet'}-${property.pin || 'property'}.xlsx`;
}

async function downloadAppealWorkbook(property, comparableSales, resolutionResults, streetFiveYearDataset, streetAllDataset, comparableFiveYearDataset, comparableAllDataset) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();

  appendSheet(XLSX, workbook, 'Overview', buildOverviewRows(
    property,
    comparableSales,
    resolutionResults,
    streetFiveYearDataset,
    streetAllDataset,
    comparableFiveYearDataset,
    comparableAllDataset,
  ));
  appendSheet(XLSX, workbook, 'Subject Appraisals', buildSubjectAppraisalRows(property));
  appendSheet(XLSX, workbook, 'County Report Comps', buildCountyComparableRows(comparableSales));
  appendSheet(XLSX, workbook, 'Comparable Matches', buildResolutionRows(resolutionResults));
  appendSheet(XLSX, workbook, 'Street 5Y', buildDatasetRows(streetFiveYearDataset));
  appendSheet(XLSX, workbook, 'Street All', buildDatasetRows(streetAllDataset));
  appendSheet(XLSX, workbook, 'County 5Y', buildDatasetRows(comparableFiveYearDataset));
  appendSheet(XLSX, workbook, 'County All', buildDatasetRows(comparableAllDataset));

  XLSX.writeFile(workbook, buildWorkbookFileName(property));
}

async function resolveComparableProperty(comp) {
  if (!window.__appealPropertyIndex) {
    const indexResponse = await fetch(`/api/admin/data?t=${Date.now()}`);
    const indexPayload = await indexResponse.json();
    window.__appealPropertyIndex = indexResponse.ok && Array.isArray(indexPayload.properties)
      ? indexPayload.properties.filter((candidate) => candidate?.pin && candidate?.address)
      : [];
  }

  const queries = buildCompSearchQueries(comp.address);
  const matchesByPin = new Map();

  for (const candidate of window.__appealPropertyIndex) {
    if (!candidate?.pin || !candidate?.address) continue;
    matchesByPin.set(candidate.pin, candidate);
  }

  for (const query of queries) {
    const response = await fetch(`/api/scrape/search?address=${encodeURIComponent(query)}&mode=exact&t=${Date.now()}`);
    const payload = await response.json();
    for (const candidate of payload.properties || []) {
      if (candidate?.pin && !matchesByPin.has(candidate.pin)) {
        matchesByPin.set(candidate.pin, candidate);
      }
    }
  }

  const ranked = [...matchesByPin.values()]
    .map((candidate) => ({ candidate, score: scoreCompSearchMatch(comp.address, candidate.address) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);

  const best = ranked[0];
  if (!best || best.score < 55) {
    return {
      quickRef: comp.quickRef,
      address: comp.address,
      resolvedAddress: null,
      matchScore: best?.score ?? null,
      status: 'Not resolved',
      property: null,
    };
  }

  const propertyResponse = await fetch(`/api/admin/data?pin=${encodeURIComponent(best.candidate.pin)}&t=${Date.now()}`);
  const propertyPayload = await propertyResponse.json();
  if (!propertyResponse.ok || propertyPayload.error || !propertyPayload.property) {
    return {
      quickRef: comp.quickRef,
      address: comp.address,
      resolvedAddress: best.candidate.address,
      matchScore: best.score,
      status: 'Match failed to load',
      property: null,
    };
  }

  return {
    quickRef: comp.quickRef,
    address: comp.address,
    resolvedAddress: propertyPayload.property.address,
    matchScore: best.score,
    status: 'Resolved',
    property: propertyPayload.property,
  };
}

async function loadAppealPage() {
  const params = new URLSearchParams(window.location.search);
  const pin = params.get('pin');
  const statusEl = document.getElementById('appealStatus');
  const exportButton = document.getElementById('appealExportWorkbookButton');

  if (exportButton) {
    exportButton.disabled = true;
    exportButton.textContent = 'Preparing Excel...';
  }

  if (!pin) {
    if (statusEl) statusEl.textContent = 'Missing PIN.';
    document.getElementById('appealTitle').textContent = 'Missing property PIN';
    document.getElementById('appealSubtitle').textContent = 'Open this page from an existing property details record.';
    return;
  }

  try {
    if (statusEl) statusEl.textContent = `Loading appeal packet for ${pin}...`;
    const response = await fetch(`/api/admin/data?pin=${encodeURIComponent(pin)}&t=${Date.now()}`);
    const payload = await response.json();
    if (!response.ok || payload.error || !payload.property) {
      throw new Error(payload.error || 'Property not found.');
    }

    const property = payload.property;
    document.title = `${cleanAddress(property.address) || property.pin} | Appeal Packet`;
    document.getElementById('appealTitle').textContent = cleanAddress(property.address) || `PIN ${property.pin}`;
    document.getElementById('appealSubtitle').textContent = `PIN ${property.pin} • Owner ${property.owner || 'Unknown'} • Compare same-street evidence against county-selected comparables.`;
    document.getElementById('appealCountyLink').href = `https://ssc.sedgwickcounty.org/propertytax/realpropertyvalues.aspx?pin=${encodeURIComponent(property.pin)}`;
    document.getElementById('appealPdfLink').href = `/api/scrape/report?pin=${encodeURIComponent(property.pin)}`;
    document.getElementById('appealDetailLink').href = `/admin/property-details.html?pin=${encodeURIComponent(property.pin)}`;
    document.getElementById('appealBackLink').href = `/admin/property-details.html?pin=${encodeURIComponent(property.pin)}`;

    const subjectFacts = extractPropertyFacts(property);

    renderFieldList('appealSubjectFields', [
      { label: 'PIN', value: property.pin || '—' },
      { label: 'Address', value: cleanAddress(property.address) || '—' },
      { label: 'Owner', value: property.owner || '—' },
      { label: 'Year Built', value: formatNumber(property.enrichment?.parcel?.yearBuilt) },
      { label: 'Total Square Feet', value: formatNumber(subjectFacts.totalSquareFeet) },
      { label: 'Bedrooms', value: formatNumber(subjectFacts.bedrooms) },
      { label: 'Bathrooms', value: formatBathroomCount(subjectFacts.fullBaths, subjectFacts.halfBaths) },
      { label: 'Full Baths', value: formatNumber(subjectFacts.fullBaths) },
      { label: 'Half Baths', value: formatNumber(subjectFacts.halfBaths) },
      { label: 'Latest Appraisal', value: formatCurrency(getSortedAppraisals(property)[0]?.total) },
      { label: 'Last Enriched', value: formatDate(property.enrichment?.status?.lastEnrichedAt) },
    ]);

    renderChecklist('appealPositioning', [
      '<strong>Lead with market value, not taxes.</strong> Keep the hearing focused on whether the county overstated the market value of the home.',
      '<strong>Use street evidence as your reality check.</strong> If your own street appreciated less than the county comparables, call that out directly.',
      '<strong>Use county comparables against the county.</strong> Show whether the homes they relied on appreciated differently from your immediate street context.',
      '<strong>Document property-specific issues.</strong> Condition, deferred maintenance, dated finishes, roof age, and needed repairs matter if the county assumes average condition.',
    ]);

    const streetFiveYearSource = property.streetAppreciation?.appraisalPeriods?.['5'];
    const streetAllSource = property.streetAppreciation?.appraisalPeriods?.all;
    const streetFiveYearDataset = applyStatsFromHomes(streetFiveYearSource ? {
      propertyCount: streetFiveYearSource.propertyCount || 0,
      homesWithHistory: streetFiveYearSource.homesWithHistory || streetFiveYearSource.homesWithFiveYearHistory || 0,
      min: null,
      max: null,
      mean: streetFiveYearSource.averagePercentIncrease ?? null,
      mode: null,
      lowestHome: null,
      highestHome: null,
      latestColumnLabel: streetFiveYearSource.latestColumnLabel,
      baselineColumnLabel: streetFiveYearSource.baselineColumnLabel,
      periodLabel: '5-Year',
      homes: [...(streetFiveYearSource.homes || [])],
    } : null);

    const streetAllDataset = applyStatsFromHomes(streetAllSource ? {
      propertyCount: streetAllSource.propertyCount || 0,
      homesWithHistory: streetAllSource.homesWithHistory || 0,
      min: null,
      max: null,
      mean: streetAllSource.averagePercentIncrease ?? null,
      mode: null,
      lowestHome: null,
      highestHome: null,
      latestColumnLabel: streetAllSource.latestColumnLabel,
      baselineColumnLabel: streetAllSource.baselineColumnLabel,
      periodLabel: 'All Available',
      homes: [...(streetAllSource.homes || [])],
    } : null);

    renderComparisonSection('appealStreetFiveYear', 'Use this to show how your immediate block or street behaved over the last five years.', streetFiveYearDataset);
    renderComparisonSection('appealStreetAll', 'Use this to show the longest available same-street trend, from the earliest stored appraisal through the latest year.', streetAllDataset);

    let comparableSales;
    try {
      comparableSales = await fetchComparableSalesFromLiveReport(property.pin);
    } catch {
      comparableSales = property.comparableSales || { comps: [] };
    }

    const comps = comparableSales?.comps || [];
    renderSummaryCards(property, comps.length);
    if (statusEl) statusEl.textContent = `Resolving ${comps.length} county comparables...`;
    const resolutionResults = await Promise.all(comps.map((comp) => resolveComparableProperty(comp)));

    const comparableFiveYearDataset = buildDatasetFromResolutionResults(resolutionResults, '5');
    const comparableAllDataset = buildDatasetFromResolutionResults(resolutionResults, 'all');

    renderComparisonSection('appealComparableFiveYear', 'This shows how the county-selected comparable homes actually changed over five years when matched back to stored property histories.', comparableFiveYearDataset);
    renderComparisonSection('appealComparableAll', 'This shows the full available appraisal trend for the same county-selected comparable homes.', comparableAllDataset);
    renderComparableResolution(resolutionResults);

    if (exportButton) {
      exportButton.disabled = false;
      exportButton.textContent = 'Download Excel';
      exportButton.onclick = async () => {
        const readyStatus = `Appeal packet ready for ${property.pin}`;
        try {
          if (statusEl) statusEl.textContent = `Building workbook for ${property.pin}...`;
          await downloadAppealWorkbook(
            property,
            comps,
            resolutionResults,
            streetFiveYearDataset,
            streetAllDataset,
            comparableFiveYearDataset,
            comparableAllDataset,
          );
          if (statusEl) statusEl.textContent = `Workbook downloaded for ${property.pin}`;
          window.setTimeout(() => {
            if (statusEl) statusEl.textContent = readyStatus;
          }, 1800);
        } catch (error) {
          if (statusEl) statusEl.textContent = `Excel export failed for ${property.pin}`;
          console.error(error);
        }
      };
    }

    renderChecklist('appealChecklist', [
      '<strong>1. Check for Data Errors:</strong> Ensure the county has the correct square footage, bedroom/bathroom counts, and basement finish percentage. If the county data is wrong, bring floor plans or measurements.',
      '<strong>2. Analyze Comparable Sales:</strong> Compare the county comps in this packet against your own street. If the county comps appreciated more or are materially nicer, older, newer, or better located, say so plainly.',
      '<strong>3. Document Maintenance Issues:</strong> Bring photos, contractor bids, and notes for roof age, HVAC issues, foundation concerns, water damage, or dated interiors.',
      '<strong>4. Bring an Independent Appraisal:</strong> A recent refinance or purchase appraisal can be strong outside evidence if it is recent and relevant.',
      '<strong>5. Export Your Data:</strong> Print this packet, the comparable PDF, and any supporting photos or contractor estimates so the hearing officer can review them quickly.',
      '<strong>6. The Process:</strong> Be concise, factual, and respectful. The issue is market value, not whether taxes in general feel too high.',
    ]);

    if (statusEl) statusEl.textContent = `Appeal packet ready for ${property.pin}`;
  } catch (error) {
    if (exportButton) {
      exportButton.disabled = true;
      exportButton.textContent = 'Download Excel';
    }
    if (statusEl) statusEl.textContent = 'Load failed';
    document.getElementById('appealTitle').textContent = 'Appeal packet unavailable';
    document.getElementById('appealSubtitle').textContent = error.message || 'Failed to build the appeal page.';
  }
}

loadAppealPage();