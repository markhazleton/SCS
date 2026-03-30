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

function formatPercent(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '—';
  return `${numeric.toFixed(2)}%`;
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
  return parsed.toLocaleString();
}

function formatValue(value, type = 'text') {
  if (value === null || value === undefined || value === '') return '—';
  if (type === 'currency') return formatCurrency(value);
  if (type === 'number') return formatNumber(value);
  if (type === 'percent') return formatPercent(value);
  if (type === 'date') return formatDate(value);
  if (type === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function renderFieldList(elementId, fields) {
  const container = document.getElementById(elementId);
  if (!container) return;

  container.innerHTML = `
    <div class="detail-field-list">
      ${fields.map((field) => `
        <div class="detail-field-item">
          <div class="detail-field-label">${escapeHTML(field.label)}</div>
          <div class="detail-field-value">${escapeHTML(formatValue(field.value, field.type))}</div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderSummary(property) {
  const summaryGrid = document.getElementById('detailSummaryGrid');
  if (!summaryGrid) return;

  const latestAppraisal = [...(property.appraisals || [])]
    .sort((left, right) => Number(right.year) - Number(left.year))[0];
  const taxAmount = property.taxBill?.amount;
  const compCount = property.comparableSales?.comps?.length || 0;
  const sources = property.enrichment?.status?.sources || {};
  const healthySources = Object.values(sources).filter((item) => item && item.ok).length;
  const activeStreetSource = getActiveStreetSource(property.streetAppreciation);
  const streetPropertyCount = activeStreetSource?.source?.propertyCount;
  const streetAverageIncrease = activeStreetSource?.source?.averagePercentIncrease;
  const streetAverageLabel = activeStreetSource?.source?.label ? `Street 5Y ${activeStreetSource.source.label} Avg` : 'Street 5Y Avg';

  const cards = [
    { label: 'PIN', value: property.pin || '—' },
    { label: 'Latest Appraisal', value: formatCurrency(latestAppraisal?.total) },
    { label: 'Current Tax Bill', value: formatCurrency(taxAmount) },
    { label: 'Comparable Sales', value: String(compCount) },
    { label: 'Homes On Street', value: Number.isFinite(Number(streetPropertyCount)) ? String(streetPropertyCount) : '—' },
    { label: streetAverageLabel, value: formatSignedPercent(streetAverageIncrease) },
    { label: 'Healthy Enrichment Sources', value: String(healthySources) },
    { label: 'Last Enriched', value: formatDate(property.enrichment?.status?.lastEnrichedAt) },
  ];

  summaryGrid.innerHTML = cards.map((card) => `
    <article class="glass detail-summary-card">
      <div class="detail-summary-label">${escapeHTML(card.label)}</div>
      <div class="detail-summary-value">${escapeHTML(card.value)}</div>
    </article>
  `).join('');
}

function renderAppraisalHistory(property) {
  const container = document.getElementById('appraisalHistory');
  if (!container) return;

  const appraisals = [...(property.appraisals || [])].sort((left, right) => Number(right.year) - Number(left.year));
  if (appraisals.length === 0) {
    container.innerHTML = '<p class="detail-empty">No appraisal history is stored for this property.</p>';
    return;
  }

  container.innerHTML = `
    <div class="detail-table-wrap">
      <table class="detail-table">
        <thead>
          <tr>
            <th>Year</th>
            <th>Land</th>
            <th>Improvements</th>
            <th>Total</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          ${appraisals.map((row) => `
            <tr>
              <td>${escapeHTML(row.year)}</td>
              <td>${escapeHTML(formatCurrency(row.land))}</td>
              <td>${escapeHTML(formatCurrency(row.improvements))}</td>
              <td>${escapeHTML(formatCurrency(row.total))}</td>
              <td>${escapeHTML(row.change || '—')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderComparableSales(property) {
  const container = document.getElementById('comparableSalesFields');
  if (!container) return;

  const comps = property.comparableSales?.comps || [];
  if (comps.length === 0) {
    container.innerHTML = '<p class="detail-empty">No comparable sales payload is available for this property.</p>';
    return;
  }

  container.innerHTML = `
    <div class="detail-stack-meta">
      <div><strong>Average Market Adjusted Sale Price:</strong> ${escapeHTML(formatCurrency(property.comparableSales?.avgMktAdjSalePrice))}</div>
      <div><strong>Total Comparable Records:</strong> ${escapeHTML(String(comps.length))}</div>
    </div>
    <div class="detail-table-wrap">
      <table class="detail-table">
        <thead>
          <tr>
            <th>Ref</th>
            <th>Address</th>
            <th>Year Built</th>
            <th>Market Adjusted Sale</th>
          </tr>
        </thead>
        <tbody>
          ${comps.map((comp) => `
            <tr>
              <td>${escapeHTML(comp.quickRef || '—')}</td>
              <td>${escapeHTML(cleanAddress(comp.address) || '—')}</td>
              <td>${escapeHTML(formatValue(comp.yearBuilt, 'number'))}</td>
              <td>${escapeHTML(formatCurrency(comp.mktAdjSalePrice))}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function getActiveStreetSource(streetAppreciation) {
  if (!streetAppreciation?.sources) return null;

  const availableSourceKeys = streetAppreciation.availableSources?.length
    ? streetAppreciation.availableSources
    : Object.keys(streetAppreciation.sources).filter((key) => streetAppreciation.sources[key]);

  const selected = streetAppreciation.selectedSource;
  if (selected && streetAppreciation.sources[selected]) {
    return { key: selected, source: streetAppreciation.sources[selected], availableSourceKeys };
  }

  const defaultKey = streetAppreciation.defaultSource;
  if (defaultKey && streetAppreciation.sources[defaultKey]) {
    return { key: defaultKey, source: streetAppreciation.sources[defaultKey], availableSourceKeys };
  }

  const fallbackKey = availableSourceKeys[0];
  if (!fallbackKey || !streetAppreciation.sources[fallbackKey]) return null;
  return { key: fallbackKey, source: streetAppreciation.sources[fallbackKey], availableSourceKeys };
}

function getStreetSourceStats(source) {
  const homesWithValues = (source?.homes || [])
    .filter((home) => Number.isFinite(Number(home.percentIncrease)));

  if (homesWithValues.length === 0) {
    return {
      min: null,
      max: null,
      mean: null,
      mode: null,
      lowestHome: null,
      highestHome: null,
    };
  }

  const percentValues = homesWithValues.map((home) => Number(home.percentIncrease));
  const min = Math.min(...percentValues);
  const max = Math.max(...percentValues);
  const mean = percentValues.reduce((sum, value) => sum + value, 0) / percentValues.length;

  const counts = new Map();
  for (const value of percentValues) {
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

  const sortedHomes = [...homesWithValues].sort((left, right) => Number(left.percentIncrease) - Number(right.percentIncrease));

  return {
    min,
    max,
    mean,
    mode,
    lowestHome: sortedHomes[0] || null,
    highestHome: sortedHomes[sortedHomes.length - 1] || null,
  };
}

function renderStreetHomeSummaryCard(label, home) {
  if (!home) {
    return `
      <div class="street-comparison-stat street-comparison-stat-wide">
        <span class="street-comparison-stat-label">${escapeHTML(label)}</span>
        <span class="street-comparison-stat-value">—</span>
      </div>
    `;
  }

  return `
    <div class="street-comparison-stat street-comparison-stat-wide">
      <span class="street-comparison-stat-label">${escapeHTML(label)}</span>
      <span class="street-comparison-stat-value">${escapeHTML(cleanAddress(home.address) || '—')}</span>
      <div class="detail-table-subtext">PIN ${escapeHTML(home.pin || '—')} • ${escapeHTML(formatSignedPercent(home.percentIncrease))}</div>
    </div>
  `;
}

function renderStreetPeriodSection(container, source, streetLabel, periodLabel) {
  if (!container) return;
  if (!source) {
    container.innerHTML = `<p class="detail-empty">No same-street ${escapeHTML(periodLabel)} appraisal comparison data is available for this property.</p>`;
    return;
  }

  const stats = getStreetSourceStats(source);
  container.innerHTML = `
    <div class="street-comparison-toolbar">
      <div>
        <div><strong>Street:</strong> ${escapeHTML(streetLabel || '—')}</div>
        <div class="street-comparison-description">${escapeHTML(periodLabel)} appraisal change for homes on the same street.</div>
      </div>
    </div>
    <div class="street-comparison-meta">
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Homes Found</span>
        <span class="street-comparison-stat-value">${escapeHTML(String(source.propertyCount || 0))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Homes With ${escapeHTML(periodLabel)} History</span>
        <span class="street-comparison-stat-value">${escapeHTML(String(source.homesWithHistory || 0))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Min ${escapeHTML(periodLabel)} Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(stats.min))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Mean ${escapeHTML(periodLabel)} Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(stats.mean))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Max ${escapeHTML(periodLabel)} Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(stats.max))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Mode ${escapeHTML(periodLabel)} Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(stats.mode === null ? 'No repeat' : formatSignedPercent(stats.mode))}</span>
      </div>
      ${renderStreetHomeSummaryCard(`Lowest ${periodLabel} Increase Home`, stats.lowestHome)}
      ${renderStreetHomeSummaryCard(`Highest ${periodLabel} Increase Home`, stats.highestHome)}
    </div>
    <div class="detail-table-wrap">
      <table class="detail-table">
        <thead>
          <tr>
            <th>Address</th>
            <th>PIN</th>
            <th>${escapeHTML(source.latestColumnLabel)}</th>
            <th>${escapeHTML(source.baselineColumnLabel)}</th>
            <th>${escapeHTML(periodLabel)} Change</th>
          </tr>
        </thead>
        <tbody>
          ${source.homes.map((home) => `
            <tr class="${home.isSubject ? 'detail-table-row-subject' : ''}">
              <td>
                ${escapeHTML(cleanAddress(home.address) || '—')}
                ${home.isSubject ? '<span class="detail-row-tag">Subject</span>' : ''}
              </td>
              <td>${escapeHTML(home.pin || '—')}</td>
              <td>
                ${escapeHTML(formatCurrency(home.latestValue))}
                <div class="detail-table-subtext">${escapeHTML(home.latestPeriodLabel || source.periodLabel)}</div>
              </td>
              <td>
                ${escapeHTML(formatCurrency(home.baselineValue))}
                <div class="detail-table-subtext">${escapeHTML(home.baselinePeriodLabel || source.periodLabel)}</div>
              </td>
              <td class="${Number.isFinite(Number(home.percentIncrease)) ? (Number(home.percentIncrease) >= 0 ? 'detail-positive' : 'detail-negative') : ''}">${escapeHTML(formatSignedPercent(home.percentIncrease))}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderStreetAppreciation(property) {
  const container = document.getElementById('streetAppreciationFields');
  if (!container) return;

  const streetAppreciation = property.streetAppreciation;
  const activeSource = getActiveStreetSource(streetAppreciation);
  if (!activeSource?.source) {
    container.innerHTML = '<p class="detail-empty">No same-street 5-year comparison data is available for this property.</p>';
    return;
  }

  const { key, source, availableSourceKeys } = activeSource;
  const stats = getStreetSourceStats(source);
  const toggleHtml = availableSourceKeys.length > 1
    ? `
      <div class="street-source-toggle-group" role="tablist" aria-label="Street comparison source">
        ${availableSourceKeys.map((sourceKey) => {
          const toggleSource = streetAppreciation.sources[sourceKey];
          if (!toggleSource) return '';
          return `
            <button type="button" class="street-source-toggle ${sourceKey === key ? 'is-active' : ''}" data-street-source="${sourceKey}">
              ${escapeHTML(toggleSource.label)}
            </button>
          `;
        }).join('')}
      </div>
    `
    : '';

  container.innerHTML = `
    <div class="street-comparison-toolbar">
      <div>
        <div><strong>Street:</strong> ${escapeHTML(streetAppreciation.streetLabel || '—')}</div>
        <div class="street-comparison-description">5-year ${escapeHTML(source.label.toLowerCase())} change for homes on the same street.</div>
      </div>
      ${toggleHtml}
    </div>
    <div class="street-comparison-meta">
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Homes Found</span>
        <span class="street-comparison-stat-value">${escapeHTML(String(source.propertyCount || 0))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Homes With 5Y History</span>
        <span class="street-comparison-stat-value">${escapeHTML(String(source.homesWithFiveYearHistory || 0))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Min 5Y Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(stats.min))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Mean 5Y Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(stats.mean))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Max 5Y Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(stats.max))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Mode 5Y Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(stats.mode === null ? 'No repeat' : formatSignedPercent(stats.mode))}</span>
      </div>
      ${renderStreetHomeSummaryCard('Lowest 5Y Increase Home', stats.lowestHome)}
      ${renderStreetHomeSummaryCard('Highest 5Y Increase Home', stats.highestHome)}
    </div>
    <div class="detail-table-wrap">
      <table class="detail-table">
        <thead>
          <tr>
            <th>Address</th>
            <th>PIN</th>
            <th>${escapeHTML(source.latestColumnLabel)}</th>
            <th>${escapeHTML(source.baselineColumnLabel)}</th>
            <th>5Y Change</th>
          </tr>
        </thead>
        <tbody>
          ${source.homes.map((home) => `
            <tr class="${home.isSubject ? 'detail-table-row-subject' : ''}">
              <td>
                ${escapeHTML(cleanAddress(home.address) || '—')}
                ${home.isSubject ? '<span class="detail-row-tag">Subject</span>' : ''}
              </td>
              <td>${escapeHTML(home.pin || '—')}</td>
              <td>
                ${escapeHTML(formatCurrency(home.latestValue))}
                <div class="detail-table-subtext">${escapeHTML(home.latestPeriodLabel || source.periodLabel)}</div>
              </td>
              <td>
                ${escapeHTML(formatCurrency(home.baselineValue))}
                <div class="detail-table-subtext">${escapeHTML(home.baselinePeriodLabel || source.periodLabel)}</div>
              </td>
              <td class="${Number.isFinite(Number(home.percentIncrease)) ? (Number(home.percentIncrease) >= 0 ? 'detail-positive' : 'detail-negative') : ''}">${escapeHTML(formatSignedPercent(home.percentIncrease))}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  container.querySelectorAll('[data-street-source]').forEach((button) => {
    button.addEventListener('click', () => {
      property.streetAppreciation.selectedSource = button.getAttribute('data-street-source');
      renderSummary(property);
      renderStreetAppreciation(property);
    });
  });

  renderStreetPeriodSection(
    document.getElementById('streetAppreciationFieldsAll'),
    property.streetAppreciation?.appraisalPeriods?.all,
    property.streetAppreciation?.streetLabel,
    'All Available'
  );
}

function renderJson(elementId, payload, emptyText) {
  const element = document.getElementById(elementId);
  if (!element) return;
  if (!payload) {
    element.textContent = emptyText;
    return;
  }
  element.textContent = JSON.stringify(payload, null, 2);
}

function renderStatusFields(status) {
  const container = document.getElementById('statusFields');
  if (!container) return;

  if (!status) {
    container.innerHTML = '<p class="detail-empty">No enrichment status row is available for this property.</p>';
    return;
  }

  const sourceRows = Object.entries(status.sources || {});
  container.innerHTML = `
    <div class="detail-stack-meta">
      <div><strong>Version:</strong> ${escapeHTML(status.version || '—')}</div>
      <div><strong>Last Enriched:</strong> ${escapeHTML(formatDate(status.lastEnrichedAt))}</div>
    </div>
    ${sourceRows.length === 0 ? '<p class="detail-empty">No source-level status details are present.</p>' : `
      <div class="detail-table-wrap">
        <table class="detail-table">
          <thead>
            <tr>
              <th>Source</th>
              <th>Status</th>
              <th>Refreshed At</th>
              <th>Error</th>
            </tr>
          </thead>
          <tbody>
            ${sourceRows.map(([name, row]) => `
              <tr>
                <td>${escapeHTML(name)}</td>
                <td>${escapeHTML(row?.ok ? 'OK' : 'Error')}</td>
                <td>${escapeHTML(formatDate(row?.refreshedAt))}</td>
                <td>${escapeHTML(row?.error || '—')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `}
  `;
}

async function loadPropertyDetails() {
  const params = new URLSearchParams(window.location.search);
  const pin = params.get('pin');
  const statusEl = document.getElementById('detailStatus');

  if (!pin) {
    if (statusEl) statusEl.textContent = 'Missing PIN.';
    document.getElementById('detailTitle').textContent = 'Missing property PIN';
    document.getElementById('detailSubtitle').textContent = 'Open this page from the admin properties table using a DETAILS link.';
    return;
  }

  try {
    if (statusEl) statusEl.textContent = `Loading PIN ${pin}...`;
    const response = await fetch(`/api/admin/data?pin=${encodeURIComponent(pin)}&t=${Date.now()}`);
    const payload = await response.json();
    if (!response.ok || payload.error || !payload.property) {
      throw new Error(payload.error || 'Property not found.');
    }

    const property = payload.property;
    document.title = `${cleanAddress(property.address) || property.pin} | Property Details`;
    document.getElementById('detailTitle').textContent = cleanAddress(property.address) || `PIN ${property.pin}`;
    document.getElementById('detailSubtitle').textContent = `PIN ${property.pin} • Owner ${property.owner || 'Unknown'} • All joined enrichment data available in D1.`;
    document.getElementById('detailCountyLink').href = `https://ssc.sedgwickcounty.org/propertytax/realpropertyvalues.aspx?pin=${encodeURIComponent(property.pin)}`;
    document.getElementById('detailPdfLink').href = `/api/scrape/report?pin=${encodeURIComponent(property.pin)}`;
    document.getElementById('detailAppealLink').href = `/admin/property-details-appeal.html?pin=${encodeURIComponent(property.pin)}`;
    if (statusEl) statusEl.textContent = `Loaded ${property.pin}`;

    renderSummary(property);
    renderFieldList('basePropertyFields', [
      { label: 'PIN', value: property.pin },
      { label: 'Address', value: cleanAddress(property.address) },
      { label: 'Owner', value: property.owner },
      { label: 'Appraisal Records', value: property.appraisals?.length, type: 'number' },
      { label: 'Comparable Records', value: property.comparableSales?.comps?.length, type: 'number' },
      { label: 'Average Comparable Sale', value: property.comparableSales?.avgMktAdjSalePrice, type: 'currency' },
    ]);
    renderFieldList('geocodeFields', [
      { label: 'Latitude', value: property.coordinates?.lat, type: 'number' },
      { label: 'Longitude', value: property.coordinates?.lng, type: 'number' },
      { label: 'Geocode Status', value: property.geocode?.status },
      { label: 'Geocode Source', value: property.geocode?.source },
      { label: 'Confidence', value: property.geocode?.confidence, type: 'number' },
      { label: 'Candidate Address', value: property.geocode?.candidateAddress },
      { label: 'Evaluated At', value: property.geocode?.evaluatedAt, type: 'date' },
    ]);
    renderFieldList('taxBillFields', [
      { label: 'Tax Year', value: property.taxBill?.year },
      { label: 'Total Tax', value: property.taxBill?.amount, type: 'currency' },
      { label: 'General Tax', value: property.taxBill?.genTax, type: 'currency' },
      { label: 'Specials', value: property.taxBill?.specials, type: 'currency' },
      { label: 'Monthly Equivalent', value: property.taxBill?.amount ? property.taxBill.amount / 12 : null, type: 'currency' },
    ]);
    renderFieldList('parcelFields', [
      { label: 'Situs Address', value: property.enrichment?.parcel?.situsAddress },
      { label: 'Owner Name', value: property.enrichment?.parcel?.ownerName },
      { label: 'Tax Unit', value: property.enrichment?.parcel?.taxUnit },
      { label: 'Neighborhood Code', value: property.enrichment?.parcel?.neighborhoodCode },
      { label: 'Acreage', value: property.enrichment?.parcel?.acreage, type: 'number' },
      { label: 'Lot Square Feet', value: property.enrichment?.parcel?.lotSquareFeet, type: 'number' },
      { label: 'Year Built', value: property.enrichment?.parcel?.yearBuilt, type: 'number' },
      { label: 'Bedrooms', value: property.enrichment?.parcel?.bedrooms, type: 'number' },
      { label: 'Full Baths', value: property.enrichment?.parcel?.fullBaths, type: 'number' },
      { label: 'Half Baths', value: property.enrichment?.parcel?.halfBaths, type: 'number' },
      { label: 'Total Square Feet', value: property.enrichment?.parcel?.totalSquareFeet, type: 'number' },
      { label: 'Land Value', value: property.enrichment?.parcel?.landValue, type: 'currency' },
      { label: 'Improvement Value', value: property.enrichment?.parcel?.improvementValue, type: 'currency' },
      { label: 'Total Value', value: property.enrichment?.parcel?.totalValue, type: 'currency' },
      { label: 'Last Sale Year', value: property.enrichment?.parcel?.lastSaleYear, type: 'number' },
      { label: 'Source Updated', value: property.enrichment?.parcel?.sourceUpdatedAt, type: 'date' },
    ]);
    renderFieldList('demographicsFields', [
      { label: 'Census GEOID', value: property.enrichment?.demographics?.censusGeoid },
      { label: 'Dataset Year', value: property.enrichment?.demographics?.datasetYear, type: 'number' },
      { label: 'Population', value: property.enrichment?.demographics?.populationTotal, type: 'number' },
      { label: 'Households', value: property.enrichment?.demographics?.householdsTotal, type: 'number' },
      { label: 'Median Household Income', value: property.enrichment?.demographics?.medianHouseholdIncome, type: 'currency' },
      { label: 'Owner Occupied %', value: property.enrichment?.demographics?.ownerOccupiedPct, type: 'percent' },
      { label: 'Median Home Value', value: property.enrichment?.demographics?.medianHomeValue, type: 'currency' },
      { label: 'Median Year Built', value: property.enrichment?.demographics?.medianYearBuilt, type: 'number' },
      { label: 'Bachelor Degree %', value: property.enrichment?.demographics?.bachelorDegreePct, type: 'percent' },
      { label: 'Poverty %', value: property.enrichment?.demographics?.povertyPct, type: 'percent' },
      { label: 'Source Updated', value: property.enrichment?.demographics?.sourceUpdatedAt, type: 'date' },
    ]);
    renderFieldList('floodFields', [
      { label: 'Flood Zone', value: property.enrichment?.flood?.floodZone },
      { label: 'Subtype', value: property.enrichment?.flood?.floodZoneSubtype },
      { label: 'Effective Date', value: property.enrichment?.flood?.effectiveDate, type: 'date' },
      { label: 'Panel ID', value: property.enrichment?.flood?.panelId },
      { label: 'Map Number', value: property.enrichment?.flood?.mapNumber },
      { label: 'Special Flood Hazard Area', value: property.enrichment?.flood?.inSpecialFloodHazardArea, type: 'boolean' },
      { label: 'Source Updated', value: property.enrichment?.flood?.sourceUpdatedAt, type: 'date' },
    ]);
    renderFieldList('wichitaFields', [
      { label: 'Inside Wichita', value: property.enrichment?.wichita?.insideWichita, type: 'boolean' },
      { label: 'Zoning Code', value: property.enrichment?.wichita?.zoningCode },
      { label: 'Zoning Label', value: property.enrichment?.wichita?.zoningLabel },
      { label: 'Neighborhood Name', value: property.enrichment?.wichita?.neighborhoodName },
      { label: 'Neighborhood Number', value: property.enrichment?.wichita?.neighborhoodNumber, type: 'number' },
      { label: 'Crime Incidents (90d)', value: property.enrichment?.wichita?.crimeIncidents90d, type: 'number' },
      { label: 'Violent Crime (90d)', value: property.enrichment?.wichita?.violentCrime90d, type: 'number' },
      { label: 'Property Crime (90d)', value: property.enrichment?.wichita?.propertyCrime90d, type: 'number' },
      { label: 'Nearest Crime Distance (m)', value: property.enrichment?.wichita?.nearestCrimeDistanceM, type: 'number' },
      { label: 'Source Updated', value: property.enrichment?.wichita?.sourceUpdatedAt, type: 'date' },
    ]);
    renderAppraisalHistory(property);
    renderStreetAppreciation(property);
    renderComparableSales(property);
    renderStatusFields(property.enrichment?.status);
    renderJson('parcelRaw', property.enrichment?.parcel?.raw, 'No parcel raw payload.');
    renderJson('demographicsRaw', property.enrichment?.demographics?.raw, 'No demographics raw payload.');
    renderJson('floodRaw', property.enrichment?.flood?.raw, 'No flood raw payload.');
    renderJson('wichitaRaw', property.enrichment?.wichita?.raw, 'No Wichita raw payload.');
    renderJson('fullPropertyRaw', property, 'No property payload.');
  } catch (error) {
    if (statusEl) statusEl.textContent = 'Load failed';
    document.getElementById('detailTitle').textContent = 'Property details unavailable';
    document.getElementById('detailSubtitle').textContent = error.message || 'Failed to load property details.';
    renderJson('fullPropertyRaw', { error: error.message || String(error) }, 'Failed to load property payload.');
  }
}

loadPropertyDetails();