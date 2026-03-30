// ==========================================
// Cedar Brook Tax Appraisal Dashboard
// ==========================================

let data = null;
let sortColumn = 'total2026';
let sortDirection = 'desc';
let detailChart = null;
let detailBreakdownChart = null;
let trendChartInstance = null;
let distChartInstance = null;
let mapInstance = null;
let detailMapInstance = null;
let activePropertyPin = null;
let activePropertyAddress = '';
let neighborhoodCandidates = [];
const propertyDetailRequests = new Map();
const BUILD_REVISION = __BUILD_REVISION__;

// ---- Utilities ----

function escapeHTML(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function obfuscateName(name) {
  if (!name || name === 'Redacted' || name === 'Unknown Owner') return name;
  return name.split(' ').map(word => {
    if (word.length <= 1 || word === '&') return word;
    return word[0] + '*'.repeat(word.length - 1);
  }).join(' ');
}

function shouldShowFullOwnerName() {
  return window.location.pathname.includes('/admin/properties');
}

function displayOwnerName(name) {
  if (shouldShowFullOwnerName()) {
    return name;
  }
  return obfuscateName(name);
}

function formatCurrency(val) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(val);
}

function formatSignedPercent(value, fractionDigits = 2) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '—';
  const prefix = numeric > 0 ? '+' : '';
  return `${prefix}${numeric.toFixed(fractionDigits)}%`;
}

function parseChangeNum(changeStr) {
  if (!changeStr) return 0;
  const match = changeStr.match(/([+-]?\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

function getLatestAppraisal(property, year = 2026) {
  return property.appraisals.find(a => a.year === year);
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function cleanAddress(addr) {
  return addr.replace(/\s+/g, ' ').trim();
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

  const cleaned = cleanAddress(addr)
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned
    .split(' ')
    .map((token) => tokenMap[token.toUpperCase()] || token.toUpperCase())
    .join(' ')
    .replace(/\s+/g, ' ')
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
  let parts = base.split(' ').filter(Boolean);

  if (parts.length > 2) {
    set.add(parts.slice(0, -1).join(' '));
  }

  if (parts.length > 3) {
    set.add(parts.slice(0, -2).join(' '));
  }

  return Array.from(set);
}

function isPropertyFullyLoaded(property) {
  return Boolean(
    property &&
    Array.isArray(property.appraisals) && property.appraisals.length > 0 &&
    property.taxBill && typeof property.taxBill.amount === 'number' &&
    property.comparableSales && Array.isArray(property.comparableSales.comps) && property.comparableSales.comps.length > 0
  );
}

function upsertPropertyRecord(property) {
  if (!property?.pin) return;

  const existingIndex = data.properties.findIndex((candidate) => candidate.pin === property.pin);
  if (existingIndex !== -1) {
    data.properties[existingIndex] = property;
  } else {
    data.properties.push(property);
    data.totalProperties = data.properties.length;
  }

  const trendPropCount = document.getElementById('trendPropertyCount');
  if (trendPropCount) trendPropCount.textContent = data.totalProperties;
}

function getPropertyDetailEndpoint() {
  return window.location.pathname.includes('/admin/') ? '/api/admin/data' : '/api/data';
}

async function hydratePropertyInsights(pin) {
  const existing = data?.properties?.find((candidate) => candidate.pin === pin);
  if (existing?.streetAppreciation?.sources) {
    return existing;
  }

  if (propertyDetailRequests.has(pin)) {
    return propertyDetailRequests.get(pin);
  }

  const requestPromise = fetch(`${getPropertyDetailEndpoint()}?pin=${encodeURIComponent(pin)}&t=${Date.now()}`)
    .then(async (response) => {
      const payload = await response.json();
      if (!response.ok || payload.error || !payload.property) {
        throw new Error(payload.error || 'Failed to load full property details.');
      }

      upsertPropertyRecord(payload.property);
      return payload.property;
    })
    .finally(() => {
      propertyDetailRequests.delete(pin);
    });

  propertyDetailRequests.set(pin, requestPromise);
  return requestPromise;
}

function getActiveStreetComparisonSource(streetAppreciation) {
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

function renderStreetComparison(property, prefix) {
  const container = document.getElementById(`${prefix}StreetComparisonSection`);
  if (!container) return;

  if (!property.streetAppreciation) {
    container.style.display = 'block';
    container.innerHTML = `
      <h3>Street Comparison</h3>
      <p class="street-comparison-loading">Loading same-street 5-year comparisons...</p>
    `;

    hydratePropertyInsights(property.pin)
      .then(() => {
        if (activePropertyPin === property.pin) {
          renderPropertyDetails(property.pin);
        }
      })
      .catch((error) => {
        if (activePropertyPin !== property.pin) return;
        container.style.display = 'block';
        container.innerHTML = `
          <h3>Street Comparison</h3>
          <p class="street-comparison-loading">${escapeHTML(error.message || 'Unable to load same-street comparisons.')}</p>
        `;
      });
    return;
  }

  const activeSource = getActiveStreetComparisonSource(property.streetAppreciation);
  if (!activeSource?.source) {
    container.style.display = 'block';
    container.innerHTML = `
      <h3>Street Comparison</h3>
      <p class="street-comparison-loading">No same-street 5-year comparison data is available for this property.</p>
    `;
    return;
  }

  const { key, source, availableSourceKeys } = activeSource;
  const toggleHtml = availableSourceKeys.length > 1
    ? `
      <div class="street-source-toggle-group" role="tablist" aria-label="Street comparison source">
        ${availableSourceKeys.map((sourceKey) => {
          const toggleSource = property.streetAppreciation.sources[sourceKey];
          if (!toggleSource) return '';
          return `
            <button type="button" class="street-source-toggle ${sourceKey === key ? 'is-active' : ''}" data-prefix="${prefix}" data-source="${sourceKey}">
              ${escapeHTML(toggleSource.label)}
            </button>
          `;
        }).join('')}
      </div>
    `
    : '';

  container.style.display = 'block';
  container.innerHTML = `
    <div class="street-comparison-toolbar">
      <div>
        <h3>Street Comparison</h3>
        <p class="street-comparison-description">${escapeHTML(property.streetAppreciation.streetLabel || 'Same Street')} 5-year ${escapeHTML(source.label.toLowerCase())} change for homes on the same street.</p>
      </div>
      ${toggleHtml}
    </div>
    <div class="street-comparison-meta">
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Street</span>
        <span class="street-comparison-stat-value">${escapeHTML(property.streetAppreciation.streetLabel || '—')}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Homes Found</span>
        <span class="street-comparison-stat-value">${escapeHTML(String(source.propertyCount || 0))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Homes With 5Y History</span>
        <span class="street-comparison-stat-value">${escapeHTML(String(source.homesWithFiveYearHistory || 0))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Average 5Y Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(source.averagePercentIncrease))}</span>
      </div>
      <div class="street-comparison-stat">
        <span class="street-comparison-stat-label">Median 5Y Change</span>
        <span class="street-comparison-stat-value">${escapeHTML(formatSignedPercent(source.medianPercentIncrease))}</span>
      </div>
    </div>
    <div class="modal-table-wrapper">
      <table class="modal-table">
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
                ${escapeHTML(cleanAddress(home.address || '')) || '—'}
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

  container.querySelectorAll('.street-source-toggle').forEach((button) => {
    button.addEventListener('click', () => {
      const selectedProperty = data.properties.find((candidate) => candidate.pin === property.pin);
      if (!selectedProperty?.streetAppreciation?.sources?.[button.dataset.source]) return;
      selectedProperty.streetAppreciation.selectedSource = button.dataset.source;
      renderStreetComparison(selectedProperty, prefix);
    });
  });
}

async function resolvePropertyMatchByAddress(address) {
  const localCandidates = (data?.properties || []).filter((candidate) => candidate?.pin && candidate?.address);
  const dedupByPin = new Map();

  localCandidates.forEach((candidate) => {
    if (!dedupByPin.has(candidate.pin)) {
      dedupByPin.set(candidate.pin, candidate);
    }
  });

  const searchQueries = buildCompSearchQueries(address);
  for (const query of searchQueries) {
    const searchRes = await fetch(`/api/scrape/search?address=${encodeURIComponent(query)}&mode=exact`);
    const searchData = await searchRes.json();
    if (searchData.error || !searchData.properties || searchData.properties.length === 0) {
      continue;
    }

    searchData.properties.forEach((candidate) => {
      if (!candidate?.pin || dedupByPin.has(candidate.pin)) return;
      dedupByPin.set(candidate.pin, candidate);
    });
  }

  const ranked = Array.from(dedupByPin.values())
    .map((candidate) => ({
      candidate,
      score: scoreCompSearchMatch(address, candidate.address)
    }))
    .sort((a, b) => b.score - a.score);

  const match = ranked[0]?.candidate;
  if (!match || (ranked[0]?.score || 0) < 55) {
    throw new Error(`No confident match found for comp address: ${address}`);
  }

  return match;
}

async function fetchFullPropertyRecord(match) {
  const streamUrl = `/api/scrape/stream?pin=${match.pin}&address=${encodeURIComponent(match.address)}&owner=${encodeURIComponent(match.owner || '')}&t=${Date.now()}`;
  const scrapeRes = await fetch(streamUrl);
  const text = await scrapeRes.text();

  let completedProperty = null;
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;

    const payload = JSON.parse(line.substring(6));
    if (payload.error) {
      throw new Error(payload.error);
    }
    if (payload.complete && payload.property) {
      completedProperty = payload.property;
    }
  }

  if (!completedProperty) {
    throw new Error(`Property fetch did not complete for ${match.address}`);
  }

  upsertPropertyRecord(completedProperty);
  populateSummaryCards();
  renderTrendChart();
  renderDistributionChart();
  renderMap();
  renderPropertyTable(document.getElementById('searchInput')?.value || '');
  return completedProperty;
}

async function openComparableSalesReport(comp) {
  const reportWindow = window.open('about:blank', '_blank');
  const useCurrentTab = !reportWindow;

  const compScrapeProgress = document.getElementById('compScrapeProgress');
  try {
    if (compScrapeProgress) {
      compScrapeProgress.style.display = 'block';
      compScrapeProgress.textContent = `Resolving comparable report for ${comp.address}...`;
    }

    const match = await resolvePropertyMatchByAddress(comp.address);
    const existingProperty = data.properties.find((property) => property.pin === match.pin);

    if (!isPropertyFullyLoaded(existingProperty)) {
      if (compScrapeProgress) {
        compScrapeProgress.textContent = `Fetching full property data for ${match.address} before opening the report...`;
      }
      await fetchFullPropertyRecord(match);
    }

    const reportUrl = `/api/scrape/report?pin=${encodeURIComponent(match.pin)}`;
    if (useCurrentTab) {
      window.location.assign(reportUrl);
    } else {
      reportWindow.location.replace(reportUrl);
    }

    if (compScrapeProgress) {
      compScrapeProgress.style.display = 'none';
      compScrapeProgress.textContent = 'Auto-importing comparable histories...';
    }
  } catch (error) {
    if (reportWindow && !reportWindow.closed) {
      reportWindow.close();
    }
    if (compScrapeProgress) {
      compScrapeProgress.style.display = 'block';
      compScrapeProgress.textContent = error.message || String(error);
    }
    throw error;
  }
}

function renderNeighborCandidates(results, startDetailedScrape) {
  const neighborResults = document.getElementById('neighborResults');
  const neighborStatus = document.getElementById('neighborStatus');

  if (!neighborResults || !neighborStatus) return;

  neighborhoodCandidates = results;
  if (results.length === 0) {
    neighborResults.style.display = 'none';
    neighborResults.innerHTML = '';
    neighborStatus.textContent = 'No nearby homes found for this anchor address.';
    return;
  }

  const rows = results.map((p, idx) => {
    const exists = data.properties.some(existing => existing.pin === p.pin);
    const action = exists
      ? `<button class="btn btn-small btn-secondary neighbor-action-btn" data-action="view" data-index="${idx}">View</button>`
      : `<button class="btn btn-small neighbor-action-btn" data-action="fetch" data-index="${idx}">Fetch Details</button>`;

    return `
      <tr>
        <td>${escapeHTML(cleanAddress(p.address || 'Unknown Address'))}</td>
        <td>${escapeHTML(obfuscateName(p.owner) || 'Unknown Owner')}</td>
        <td>${escapeHTML(p.pin || '—')}</td>
        <td>${action}</td>
      </tr>
    `;
  }).join('');

  neighborResults.innerHTML = `
    <table class="modal-table">
      <thead>
        <tr>
          <th>Address</th>
          <th>Owner</th>
          <th>PIN</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
  neighborResults.style.display = 'block';
  neighborStatus.textContent = `${results.length} nearby home${results.length === 1 ? '' : 's'} found.`;

  neighborResults.querySelectorAll('.neighbor-action-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const index = parseInt(btn.dataset.index || '-1', 10);
      if (index < 0 || index >= neighborhoodCandidates.length) return;
      const candidate = neighborhoodCandidates[index];
      if (!candidate || !candidate.pin) return;

      if (btn.dataset.action === 'view') {
        renderPropertyDetails(candidate.pin);
        return;
      }

      startDetailedScrape(candidate.pin, candidate.address || '', candidate.owner || '');
    });
  });
}

// ---- Data Loading & Processing ----

async function loadData() {
  try {
    const isPropertiesPage = window.location.pathname.includes('properties') || window.location.pathname.includes('admin');
    const endpoint = isPropertiesPage ? '/api/admin/data' : '/api/data';
    
    const res = await fetch(`${endpoint}?t=${new Date().getTime()}`);
    
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        console.error('Authentication required. Cloudflare Access might not be configured correctly, or your session expired.');
        if (isPropertiesPage) {
          // Cloudflare Access will usually handle redirects, but just in case
          document.body.innerHTML = '<div style="padding: 2rem; text-align: center; color: white;"><h2>Access Denied</h2><p>You must be authenticated via Cloudflare Access to view this page. Please refresh to log in.</p></div>';
        }
        return;
      }
      throw new Error(`Failed to load data: ${res.statusText}`);
    }

    data = await res.json();

    const trendPropCount = document.getElementById('trendPropertyCount');
    if (trendPropCount) {
      trendPropCount.textContent = data.totalProperties;
    }

    populateSummaryCards();
    renderTrendChart();
    renderDistributionChart();
    renderMap();
    renderPropertyTable();
    setupEventListeners();
  } catch (err) {
    console.error('Error loading data:', err);
  }
}

function populateSummaryCards() {
  if (!document.getElementById('avgAppraisal')) return;

  const latestYear = 2026;
  const totals = data.properties
    .map(p => getLatestAppraisal(p, latestYear))
    .filter(a => a && a.total > 0)
    .map(a => a.total);

  if (totals.length === 0) return;

  const avg = totals.reduce((s, v) => s + v, 0) / totals.length;
  const changes = data.properties
    .map(p => getLatestAppraisal(p, latestYear))
    .filter(Boolean)
    .map(a => parseChangeNum(a.change));

  const totalIndexedEl = document.getElementById('totalIndexed');
  if (totalIndexedEl) totalIndexedEl.textContent = data.properties.length.toLocaleString();

  document.getElementById('avgAppraisal').textContent = formatCurrency(avg);
  document.getElementById('medianChange').textContent = `+${median(changes)}%`;
  document.getElementById('highestAppraisal').textContent = formatCurrency(Math.max(...totals));
  document.getElementById('lowestAppraisal').textContent = formatCurrency(Math.min(...totals));

  // Calculate Average Improvement vs Land split
  const propertiesWithTotals = data.properties.map(p => getLatestAppraisal(p, latestYear)).filter(a => a && a.total > 0);
  if (propertiesWithTotals.length > 0) {
    const totalImpr = propertiesWithTotals.reduce((sum, a) => sum + (a.improvements || 0), 0);
    const totalAppraisal = propertiesWithTotals.reduce((sum, a) => sum + a.total, 0);
    const imprPercent = Math.round((totalImpr / totalAppraisal) * 100);
    const landPercent = 100 - imprPercent;
    document.getElementById('avgImprovementRatio').textContent = `${imprPercent}% / ${landPercent}%`;
  }

  // Find year with biggest average YoY jump
  if (data.properties[0] && data.properties[0].appraisals) {
    const years = [...new Set(data.properties[0].appraisals.map(a => a.year))].sort();
    let biggestJump = { year: null, avg: 0 };
    for (let i = 1; i < years.length; i++) {
      const yr = years[i];
      const prevYr = years[i - 1];
      const diffs = data.properties.map(p => {
        const cur = p.appraisals.find(a => a.year === yr);
        const prev = p.appraisals.find(a => a.year === prevYr);
        if (cur && prev && prev.total > 0) return ((cur.total - prev.total) / prev.total) * 100;
        return null;
      }).filter(v => v !== null && v <= 50);
      
      if (diffs.length > 0) {
        const avgChange = diffs.reduce((s, v) => s + v, 0) / diffs.length;
        if (avgChange > biggestJump.avg) {
          biggestJump = { year: yr, avg: avgChange };
        }
      }
    }
    if (biggestJump.year) {
      document.getElementById('biggestJumpYear').textContent = biggestJump.year;
      document.getElementById('biggestJumpLabel').textContent =
        `Biggest YoY Jump (+${Math.round(biggestJump.avg)}% avg)`;
    }
  }
}

// ---- Charts ----

function renderTrendChart() {
  if (!document.getElementById('trendChart')) return;
  if (!data.properties[0] || !data.properties[0].appraisals) return;

  const years = [...new Set(data.properties[0].appraisals.map(a => a.year))].sort();

  const avgByYear = years.map(year => {
    const totals = data.properties
      .map(p => p.appraisals.find(a => a.year === year))
      .filter(Boolean)
      .map(a => a.total);
    if (totals.length === 0) return 0;
    return totals.reduce((s, v) => s + v, 0) / totals.length;
  });

  if (trendChartInstance) trendChartInstance.destroy();
  const ctx = document.getElementById('trendChart').getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, 320);
  gradient.addColorStop(0, 'rgba(45, 212, 191, 0.2)');
  gradient.addColorStop(1, 'rgba(45, 212, 191, 0)');

  trendChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: years,
      datasets: [{
        label: 'Avg Appraisal',
        data: avgByYear,
        borderColor: '#2dd4bf',
        backgroundColor: gradient,
        fill: true,
        tension: 0.4,
        pointRadius: 5,
        pointHoverRadius: 8,
        pointBackgroundColor: '#2dd4bf',
        pointBorderColor: '#0a0e1a',
        pointBorderWidth: 2,
        borderWidth: 2.5,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(26, 34, 54, 0.95)',
          titleColor: '#f1f5f9',
          bodyColor: '#94a3b8',
          borderColor: 'rgba(255, 255, 255, 0.1)',
          borderWidth: 1,
          cornerRadius: 8,
          padding: 12,
          callbacks: {
            label: (ctx) => `Average: ${formatCurrency(ctx.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.04)' },
          ticks: { color: '#64748b', font: { size: 12 } },
        },
        y: {
          grid: { color: 'rgba(255, 255, 255, 0.04)' },
          ticks: {
            color: '#64748b',
            font: { size: 12 },
            callback: (v) => formatCurrency(v),
          },
        },
      },
    },
  });
}

function renderDistributionChart() {
  if (!document.getElementById('distributionChart')) return;

  const changes = data.properties
    .map(p => {
      const a = getLatestAppraisal(p, 2026);
      return a ? parseChangeNum(a.change) : null;
    })
    .filter(v => v !== null);

  const buckets = {};
  changes.forEach(c => {
    const key = `+${c}%`;
    buckets[key] = (buckets[key] || 0) + 1;
  });

  const sortedKeys = Object.keys(buckets).sort((a, b) => parseChangeNum(a) - parseChangeNum(b));
  const colors = sortedKeys.map(k => {
    const val = parseChangeNum(k);
    if (val >= 20) return '#d32f2f'; // Dark red for big increases
    if (val >= 10) return '#ff5500'; // Squeeze Orange
    if (val >= 0) return '#facc15'; // Yellow for 0-9% increases
    return '#2e7d32'; // Forest green for negative changes
  });

  if (distChartInstance) distChartInstance.destroy();
  const ctx = document.getElementById('distributionChart').getContext('2d');
  distChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: sortedKeys,
      datasets: [{
        label: 'Properties',
        data: sortedKeys.map(k => buckets[k]),
        backgroundColor: colors.map(c => c),
        borderColor: '#111111',
        borderWidth: 1,
        borderRadius: 0,
        maxBarThickness: 60,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#ffffff',
          titleColor: '#111111',
          bodyColor: '#444444',
          borderColor: '#111111',
          borderWidth: 1,
          cornerRadius: 0,
          padding: 12,
          titleFont: { family: "'Instrument Serif', serif", size: 16 },
          bodyFont: { family: "'JetBrains Mono', monospace", size: 13 },
          callbacks: {
            label: (ctx) => `${ctx.parsed.y} properties`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false, drawBorder: true, borderColor: '#111111' },
          ticks: { color: '#777777', font: { family: "'JetBrains Mono', monospace", size: 12 } },
        },
        y: {
          grid: { color: '#dcd7cb', drawBorder: false },
          ticks: {
            color: '#777777',
            font: { family: "'JetBrains Mono', monospace", size: 12 },
            stepSize: 5,
          },
        },
      },
    },
  });
}

function renderNeighborhoodMap(targetProperty) {
  const mapSection = document.getElementById('neighborhoodMapSection');
  const mapContainer = document.getElementById('neighborhoodMap');
  
  if (!mapSection || !mapContainer || !targetProperty) {
    if (mapSection) mapSection.style.display = 'none';
    return;
  }

  // Helper to ensure we don't accidentally center on a bad geocode outside of Kansas
  const isKansasCoord = (coords) => {
    if (!coords || !coords.lat || !coords.lng) return false;
    // Tighten bounds to Sedgwick County specifically instead of all of Kansas
    return coords.lat > 37.4 && coords.lat < 38.0 && coords.lng > -97.8 && coords.lng < -97.1;
  };

  let centerCoords = targetProperty.coordinates;
  if (!isKansasCoord(centerCoords)) centerCoords = null;

  // Fallback 1: Use a comparable property's coordinates
  if (!centerCoords && targetProperty.comparableSales && targetProperty.comparableSales.comps) {
    for (const comp of targetProperty.comparableSales.comps) {
      const fullComp = data.properties.find(p => p.address === comp.address);
      if (fullComp && isKansasCoord(fullComp.coordinates)) {
        centerCoords = fullComp.coordinates;
        break;
      }
    }
  }

  // Fallback 2: Use any property in the same city
  if (!centerCoords) {
    const parts = targetProperty.address.trim().split(' ');
    if (parts.length > 0) {
      const city = parts[parts.length - 1]; // e.g. MULVANE
      const cityProp = data.properties.find(p => p.address.endsWith(city) && isKansasCoord(p.coordinates));
      if (cityProp) {
        centerCoords = cityProp.coordinates;
      }
    }
  }

  if (!centerCoords || !centerCoords.lat) {
    mapSection.style.display = 'none';
    return;
  }

  mapSection.style.display = 'block';

  // Initialize map if it doesn't exist
  if (!detailMapInstance) {
    detailMapInstance = L.map('neighborhoodMap');
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
      subdomains: 'abcd',
      maxZoom: 20
    }).addTo(detailMapInstance);
  }

  // Clear existing markers
  detailMapInstance.eachLayer((layer) => {
    if (layer instanceof L.CircleMarker) {
      detailMapInstance.removeLayer(layer);
    }
  });

  // Calculate distance between two coordinates in km
  function getDistanceFromLatLonInKm(lat1, lon1, lat2, lon2) {
    const R = 6371; // Radius of the earth in km
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * 
      Math.sin(dLon / 2) * Math.sin(dLon / 2); 
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)); 
    return R * c; 
  }

  // Find nearby properties (e.g. within 2km)
  const nearbyProperties = data.properties.filter(p => {
    if (!p.coordinates || !p.coordinates.lat) return false;
    const dist = getDistanceFromLatLonInKm(centerCoords.lat, centerCoords.lng, p.coordinates.lat, p.coordinates.lng);
    return dist <= 2;
  });

  // Sort so the target property is rendered last (on top of others)
  nearbyProperties.sort((a, b) => {
    if (a.pin === targetProperty.pin) return 1;
    if (b.pin === targetProperty.pin) return -1;
    return 0;
  });

  const bounds = [];

  // Plot nearby properties
  nearbyProperties.forEach(p => {
    const isTarget = p.pin === targetProperty.pin;
    
    let color = '#3b82f6'; // Blue for target property
    let radius = isTarget ? 8 : 6;
    let weight = isTarget ? 2 : 1;
    let opacity = isTarget ? 1 : 0.8;

    const latest = getLatestAppraisal(p, 2026);
    const prev = getLatestAppraisal(p, 2025);
    
    let changePct = 0;
    if (latest && prev && prev.total > 0) {
      changePct = ((latest.total - prev.total) / prev.total) * 100;
    } else if (latest) {
      changePct = parseChangeNum(latest.change);
    }

    if (!isTarget) {
      color = '#2e7d32'; // Green (Negative or 0)
      if (changePct >= 20) color = '#d32f2f'; // Red (20%+)
      else if (changePct >= 10) color = '#ff5500'; // Orange (10-19%)
      else if (changePct > 0) color = '#facc15'; // Yellow (1-9%)
    }

    const marker = L.circleMarker([p.coordinates.lat, p.coordinates.lng], {
      radius: radius,
      fillColor: color,
      color: isTarget ? '#fff' : '#111',
      weight: weight,
      opacity: 1,
      fillOpacity: opacity
    }).addTo(detailMapInstance);

    const popupContent = `
      <div style="font-family: var(--font-sans); color: #111;">
        <strong style="display:block; margin-bottom: 4px;">${escapeHTML(cleanAddress(p.address))}</strong>
        <div style="font-size: 0.85rem; margin-bottom: 2px;">Value (2026): ${latest ? formatCurrency(latest.total) : '—'}</div>
        <div style="font-size: 0.85rem; font-weight: bold; color: ${isTarget ? '#111' : color};">Change: +${changePct.toFixed(1)}%</div>
      </div>
    `;
    
    marker.bindPopup(popupContent);
    bounds.push([p.coordinates.lat, p.coordinates.lng]);
  });

  // Small delay to ensure the container is visible before invalidating size
  setTimeout(() => {
    detailMapInstance.invalidateSize();
    
    // Set view specifically on the target property
    detailMapInstance.setView([centerCoords.lat, centerCoords.lng], 16);
  }, 100);
}

function renderMap() {
  const mapContainer = document.getElementById('propertyMap');
  if (!mapContainer) return;

  // Initialize map if it doesn't exist
  if (!mapInstance) {
    // Default to Sedgwick County, KS roughly
    mapInstance = L.map('propertyMap').setView([37.6872, -97.3301], 10);
    
    // Add dark mode CartoDB map tiles
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
      subdomains: 'abcd',
      maxZoom: 20
    }).addTo(mapInstance);
  }

  // Clear existing markers
  mapInstance.eachLayer((layer) => {
    if (layer instanceof L.CircleMarker) {
      mapInstance.removeLayer(layer);
    }
  });

  const geoProperties = data.properties.filter(p => p.coordinates && p.coordinates.lat && p.coordinates.lng);
  
  if (geoProperties.length === 0) return;

  const bounds = [];

  geoProperties.forEach(p => {
    const latest = getLatestAppraisal(p, 2026);
    const prev = getLatestAppraisal(p, 2025);
    
    let changePct = 0;
    if (latest && prev && prev.total > 0) {
      changePct = ((latest.total - prev.total) / prev.total) * 100;
    } else if (latest) {
      changePct = parseChangeNum(latest.change);
    }

    // Determine color based on % increase
    let color = '#2e7d32'; // Green (Negative or 0)
    if (changePct >= 20) color = '#d32f2f'; // Red (20%+)
    else if (changePct >= 10) color = '#ff5500'; // Orange (10-19%)
    else if (changePct > 0) color = '#facc15'; // Yellow (1-9%)

    const marker = L.circleMarker([p.coordinates.lat, p.coordinates.lng], {
      radius: 6,
      fillColor: color,
      color: '#111',
      weight: 1,
      opacity: 1,
      fillOpacity: 0.8
    }).addTo(mapInstance);

    const popupContent = `
      <div style="font-family: var(--font-sans); color: #111;">
        <strong style="display:block; margin-bottom: 4px;">${escapeHTML(cleanAddress(p.address))}</strong>
        <div style="font-size: 0.85rem; margin-bottom: 2px;">Value (2026): ${latest ? formatCurrency(latest.total) : '—'}</div>
        <div style="font-size: 0.85rem; font-weight: bold; color: ${color};">Change: +${changePct.toFixed(1)}%</div>
      </div>
    `;
    
    marker.bindPopup(popupContent);
    bounds.push([p.coordinates.lat, p.coordinates.lng]);
  });

  if (bounds.length > 0) {
    mapInstance.fitBounds(bounds, { padding: [20, 20], maxZoom: 16 });
  }
}

// ---- Property Table ----

function getPropertySortValue(property) {
  const latest = getLatestAppraisal(property, 2026);
  const prev = getLatestAppraisal(property, 2025);

  switch (sortColumn) {
    case 'address': return cleanAddress(property.address);
    case 'owner': return property.owner || '';
    case 'total2026': return latest?.total || 0;
    case 'total2025': return prev?.total || 0;
    case 'change': return latest ? parseChangeNum(latest.change) : 0;
    case 'changeDollar': return (latest && prev) ? latest.total - prev.total : 0;
    case 'land': return latest?.land || 0;
    case 'improvements': return latest?.improvements || 0;
    case 'avgCompSale': return property.comparableSales?.avgMktAdjSalePrice || 0;
    default: return 0;
  }
}

function getFilteredAndSortedProperties(filter = '') {
  let properties = [...data.properties];

  if (filter) {
    const normalizedFilter = filter.toLowerCase().replace(/\bmt\b/g, 'mount');
    const terms = normalizedFilter.split(/\s+/).filter(Boolean);

    properties = properties.filter(p => {
      const addr = cleanAddress(p.address).toLowerCase().replace(/\bmt\b/g, 'mount');
      const owner = (p.owner || '').toLowerCase();
      const pin = p.pin.toLowerCase();

      // Ensure every search term is found in either the address, owner, or pin
      return terms.every(term => 
        addr.includes(term) || owner.includes(term) || pin.includes(term)
      );
    });
  }

  properties.sort((a, b) => {
    let aVal = getPropertySortValue(a);
    let bVal = getPropertySortValue(b);

    if (typeof aVal === 'string') {
      return sortDirection === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
    }
    return sortDirection === 'asc' ? aVal - bVal : bVal - aVal;
  });

  return properties;
}

function renderPropertyTable(filter = '') {
  const tbody = document.getElementById('propertyTableBody');
  if (!tbody) return;

  const properties = getFilteredAndSortedProperties(filter);

  tbody.innerHTML = properties.map(p => {
    const latest = getLatestAppraisal(p, 2026);
    const prev = getLatestAppraisal(p, 2025);
    const changeNum = latest ? parseChangeNum(latest.change) : 0;
    const changeClass = changeNum > 10 ? 'change-positive' : changeNum < 0 ? 'change-negative' : 'change-neutral';
    const dollarDiff = (latest && prev) ? latest.total - prev.total : null;

    const countyUrl = `https://ssc.sedgwickcounty.org/propertytax/realpropertyvalues.aspx?pin=${p.pin}`;
    const pdfUrl = `/api/scrape/report?pin=${encodeURIComponent(p.pin)}`;
    const detailsUrl = `/admin/property-details.html?pin=${encodeURIComponent(p.pin)}`;

    return `
      <tr data-pin="${escapeHTML(p.pin)}">
        <td>${escapeHTML(cleanAddress(p.address))} <a href="${countyUrl}" target="_blank" rel="noopener" class="county-link" title="View county property report" onclick="event.stopPropagation()">↗</a> <a href="${pdfUrl}" target="_blank" rel="noopener" class="county-link" title="Open comparable sales PDF" onclick="event.stopPropagation()">PDF</a> <a href="${detailsUrl}" class="county-link" title="Open rich property intelligence details" onclick="event.stopPropagation()">DETAILS</a></td>
        <td>${escapeHTML(displayOwnerName(p.owner)) || '—'}</td>
        <td>${latest ? formatCurrency(latest.total) : '—'}</td>
        <td>${prev ? formatCurrency(prev.total) : '—'}</td>
        <td class="${changeClass}">${latest?.change || '—'}</td>
        <td class="${changeClass}">${dollarDiff !== null ? (dollarDiff >= 0 ? '+' : '') + formatCurrency(dollarDiff) : '—'}</td>
        <td>${latest ? formatCurrency(latest.land) : '—'}</td>
        <td>${latest ? formatCurrency(latest.improvements) : '—'}</td>
        <td>${p.comparableSales?.avgMktAdjSalePrice ? formatCurrency(p.comparableSales.avgMktAdjSalePrice) : '—'}</td>
      </tr>
    `;
  }).join('');
}

function getCurrentPropertyTableFilter() {
  return document.getElementById('searchInput')?.value || '';
}

function getPrintablePropertyTableHtml() {
  const propertyTable = document.getElementById('propertyTable');
  if (!propertyTable) return '';

  const clonedTable = propertyTable.cloneNode(true);
  clonedTable.removeAttribute('id');

  clonedTable.querySelectorAll('.county-link').forEach(link => link.remove());
  clonedTable.querySelectorAll('th.sortable').forEach(th => {
    th.classList.remove('sortable', 'active', 'asc', 'desc');
    th.removeAttribute('data-sort');
  });
  clonedTable.querySelectorAll('[onclick]').forEach(el => el.removeAttribute('onclick'));

  return clonedTable.outerHTML;
}

function buildPropertyTablePrintHtml(tableHtml, rowCount, filter = '') {
  const sortLabel = document.querySelector(`th.sortable[data-sort="${sortColumn}"]`)?.textContent?.trim() || sortColumn;
  const directionLabel = sortDirection === 'asc' ? 'Ascending' : 'Descending';
  const printedAt = new Date().toLocaleString();
  const filterLabel = filter ? filter : 'All properties';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>All Properties Print View</title>
    <style>
      @page {
        size: landscape;
        margin: 0.45in;
      }

      :root {
        color-scheme: light;
      }

      * {
        box-sizing: border-box;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }

      body {
        margin: 0;
        font-family: "JetBrains Mono", ui-monospace, monospace;
        color: #111111;
        background: #ffffff;
      }

      .print-shell {
        width: 100%;
      }

      .print-header {
        display: flex;
        justify-content: space-between;
        gap: 1rem;
        align-items: flex-end;
        border-bottom: 2px solid #111111;
        padding-bottom: 0.75rem;
        margin-bottom: 0.9rem;
      }

      .print-title {
        font-family: Georgia, serif;
        font-size: 28px;
        line-height: 1.1;
        margin: 0 0 0.35rem;
      }

      .print-subtitle,
      .print-meta {
        font-size: 12px;
        color: #444444;
        margin: 0.1rem 0;
      }

      .print-table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }

      .print-table th,
      .print-table td {
        border: 1px solid #111111;
        padding: 6px 7px;
        font-size: 11px;
        vertical-align: top;
        text-align: left;
        word-break: break-word;
      }

      .print-table th {
        background: #f1ede3;
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }

      .print-table a {
        color: inherit;
        text-decoration: none;
      }

      .positive {
        color: #b71c1c;
        font-weight: 700;
      }

      .negative {
        color: #1b5e20;
        font-weight: 700;
      }

      .neutral {
        color: #444444;
        font-weight: 700;
      }

      .print-note {
        margin-top: 0.75rem;
        font-size: 11px;
        color: #555555;
      }
    </style>
  </head>
  <body>
    <div class="print-shell">
      <div class="print-header">
        <div>
          <h1 class="print-title">All Properties</h1>
          <p class="print-subtitle">Current rendered admin table snapshot.</p>
          <p class="print-meta">Filter: ${escapeHTML(filterLabel)} | Sort: ${escapeHTML(sortLabel)} (${escapeHTML(directionLabel)}) | Rows: ${escapeHTML(String(rowCount))}</p>
        </div>
        <div>
          <p class="print-meta">Printed: ${escapeHTML(printedAt)}</p>
        </div>
      </div>

      ${tableHtml}

      <p class="print-note">Use the browser destination selector to print on paper or Save as PDF. This view is forced to landscape mode.</p>
    </div>

    <script>
      window.addEventListener('load', () => {
        window.setTimeout(() => {
          window.focus();
          window.print();
        }, 150);
      });

      window.addEventListener('afterprint', () => {
        window.close();
      });
    </script>
  </body>
</html>`;
}

function openPropertyTablePrintView() {
  const filter = getCurrentPropertyTableFilter();
  const tableHtml = getPrintablePropertyTableHtml();
  const rowCount = document.querySelectorAll('#propertyTableBody tr').length;
  const printTableBtn = document.getElementById('printTableBtn');

  if (!tableHtml || rowCount === 0) {
    window.alert('There are no properties in the current filtered view to print.');
    return;
  }

  if (printTableBtn) {
    printTableBtn.disabled = true;
    printTableBtn.textContent = 'Preparing Print View...';
  }

  window.setTimeout(() => {
    let printFrame = document.getElementById('propertyTablePrintFrame');
    if (!printFrame) {
      printFrame = document.createElement('iframe');
      printFrame.id = 'propertyTablePrintFrame';
      printFrame.title = 'Property table print frame';
      printFrame.setAttribute('aria-hidden', 'true');
      printFrame.style.position = 'fixed';
      printFrame.style.right = '0';
      printFrame.style.bottom = '0';
      printFrame.style.width = '1px';
      printFrame.style.height = '1px';
      printFrame.style.opacity = '0';
      printFrame.style.border = '0';
      printFrame.style.pointerEvents = 'none';
      document.body.appendChild(printFrame);
    }

    const printDocument = printFrame.contentWindow?.document;
    if (!printDocument || !printFrame.contentWindow) {
      if (printTableBtn) {
        printTableBtn.disabled = false;
        printTableBtn.textContent = 'Print / Save PDF';
      }
      window.alert('Unable to prepare the print frame in this browser.');
      return;
    }

    printDocument.open();
    printDocument.write(buildPropertyTablePrintHtml(tableHtml, rowCount, filter));
    printDocument.close();

    window.setTimeout(() => {
      try {
        printFrame.contentWindow.focus();
        printFrame.contentWindow.print();
      } finally {
        if (printTableBtn) {
          printTableBtn.disabled = false;
          printTableBtn.textContent = 'Print / Save PDF';
        }
      }
    }, 150);
  }, 0);
}

// ---- Property Details Rendering (Modal or Inline) ----

function renderPropertyDetails(pin) {
  const property = data.properties.find(p => p.pin === pin);
  if (!property) return;

  activePropertyPin = property.pin;
  activePropertyAddress = property.address || '';

  const titleEl = document.getElementById('modalTitle') || document.getElementById('searchResultTitle');
  const subtitleEl = document.getElementById('modalSubtitle') || document.getElementById('searchResultSubtitle');
  
  if (titleEl) titleEl.textContent = cleanAddress(property.address);
  if (subtitleEl) subtitleEl.textContent = `PIN: ${property.pin} • ${displayOwnerName(property.owner) || 'Unknown Owner'}`;

  const prefix = document.getElementById('modalTaxBreakdown') ? 'modal' : 'inline';
  const taxSection = document.getElementById(`${prefix}TaxBreakdown`);

  if (taxSection && property.taxBill) {
    const latestAppraisal = getLatestAppraisal(property, 2026);
    const prevAppraisal = getLatestAppraisal(property, 2025);
    
    if (latestAppraisal && prevAppraisal && prevAppraisal.total > 0) {
      taxSection.style.display = 'block';
      const percentIncrease = (latestAppraisal.total - prevAppraisal.total) / prevAppraisal.total;
      
      const currentTax = property.taxBill.amount;

      let estNewTax;
      let formulaHTML;

      const genTax = property.taxBill.genTax;
      const specials = property.taxBill.specials;

      if (typeof genTax === 'number' && typeof specials === 'number') {
        const estNewGenTax = genTax * (1 + percentIncrease);
        estNewTax = estNewGenTax + specials;
        const pctStr = percentIncrease >= 0 ? `+${Math.round(percentIncrease * 100)}%` : `${Math.round(percentIncrease * 100)}%`;
        formulaHTML = `[${formatCurrency(genTax)} <span style="opacity:0.5;">(Gen Tax)</span> &times; ${(1 + percentIncrease).toFixed(3)} <span style="opacity:0.5;">(${pctStr} Appr. Change)</span>] + ${formatCurrency(specials)} <span style="opacity:0.5;">(Specials)</span> = <strong>${formatCurrency(estNewTax)}</strong>`;
      } else {
        estNewTax = currentTax * (1 + percentIncrease);
        const pctStr = percentIncrease >= 0 ? `+${Math.round(percentIncrease * 100)}%` : `${Math.round(percentIncrease * 100)}%`;
        formulaHTML = `${formatCurrency(currentTax)} <span style="opacity:0.5;">(${property.taxBill.year} Tax)</span> &times; ${(1 + percentIncrease).toFixed(3)} <span style="opacity:0.5;">(${pctStr} YoY Appr. Change)</span> = <strong>${formatCurrency(estNewTax)}</strong>`;
      }

      const monthlyDiff = (estNewTax - currentTax) / 12;

      document.getElementById(`${prefix}CurrentTaxYear`).textContent = property.taxBill.year;
      document.getElementById(`${prefix}CurrentTaxTotal`).textContent = formatCurrency(currentTax);
      document.getElementById(`${prefix}CurrentTaxMonthly`).textContent = formatCurrency(currentTax / 12);
      document.getElementById(`${prefix}CurrentTaxHalf`).textContent = formatCurrency(currentTax / 2);

      document.getElementById(`${prefix}EstTaxTotal`).textContent = formatCurrency(estNewTax);
      document.getElementById(`${prefix}EstTaxMonthly`).textContent = formatCurrency(estNewTax / 12);

      const diffEl = document.getElementById(`${prefix}EstTaxDiff`);
      if (monthlyDiff > 0) {
        diffEl.textContent = `(+${formatCurrency(monthlyDiff)}/mo)`;
        diffEl.style.color = 'var(--accent-rose)';
      } else if (monthlyDiff < 0) {
        diffEl.textContent = `(${formatCurrency(monthlyDiff)}/mo)`;
        diffEl.style.color = 'var(--accent-green)';
      } else {
        diffEl.textContent = '(No change)';
        diffEl.style.color = 'var(--text-muted)';
      }

      const formulaEl = document.getElementById(`${prefix}EstTaxFormula`);
      if (formulaEl) {
        formulaEl.innerHTML = formulaHTML;
      }
    } else {
      taxSection.style.display = 'none';
    }
  } else if (taxSection) {
    taxSection.style.display = 'none';
  }

  const appraisals = [...property.appraisals].sort((a, b) => a.year - b.year);
  const years = appraisals.map(a => a.year);

  // Total appraisal trend
  if (detailChart) detailChart.destroy();
  const ctx1El = document.getElementById('detailChart');
  if (ctx1El) {
    const ctx1 = ctx1El.getContext('2d');

    detailChart = new Chart(ctx1, {
      type: 'line',
      data: {
        labels: years,
        datasets: [{
          label: 'Total Appraisal',
          data: appraisals.map(a => a.total),
          borderColor: '#111111',
          backgroundColor: 'transparent',
          fill: false,
          tension: 0,
          pointRadius: 4,
          pointHoverRadius: 7,
          pointBackgroundColor: '#111111',
          pointBorderColor: '#111111',
          pointBorderWidth: 2,
          borderWidth: 2,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          title: {
            display: true,
            text: 'Total Appraisal Over Time',
            color: '#111111',
            font: { family: "'Instrument Serif', serif", size: 18, weight: 400 },
            padding: { bottom: 12 },
          },
          tooltip: {
            backgroundColor: '#ffffff',
            titleColor: '#111111',
            bodyColor: '#444444',
            borderColor: '#111111',
            borderWidth: 1,
            cornerRadius: 0,
            padding: 12,
            titleFont: { family: "'Instrument Serif', serif", size: 16 },
            bodyFont: { family: "'JetBrains Mono', monospace", size: 13 },
            callbacks: { label: (ctx) => formatCurrency(ctx.parsed.y) },
          },
        },
        scales: {
          x: { 
            grid: { display: false, drawBorder: true, borderColor: '#111111' }, 
            ticks: { color: '#777777', font: { family: "'JetBrains Mono', monospace", size: 12 } } 
          },
          y: {
            grid: { color: '#dcd7cb', drawBorder: false },
            ticks: { color: '#777777', font: { family: "'JetBrains Mono', monospace", size: 12 }, callback: (v) => formatCurrency(v) },
          },
        },
      },
    });
  }

  // Land vs Improvements breakdown
  if (detailBreakdownChart) detailBreakdownChart.destroy();
  const ctx2El = document.getElementById('detailBreakdownChart');
  if (ctx2El) {
    const ctx2 = ctx2El.getContext('2d');

    detailBreakdownChart = new Chart(ctx2, {
      type: 'bar',
      data: {
        labels: years,
        datasets: [
          {
            label: 'Land',
            data: appraisals.map(a => a.land),
            backgroundColor: '#ff5500',
            borderColor: '#111111',
            borderWidth: 1,
            borderRadius: 0,
          },
          {
            label: 'Improvements',
            data: appraisals.map(a => a.improvements),
            backgroundColor: '#111111',
            borderColor: '#111111',
            borderWidth: 1,
            borderRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'top',
            labels: { color: '#444444', font: { family: "'JetBrains Mono', monospace", size: 12 }, usePointStyle: true, pointStyle: 'rect' },
          },
          title: {
            display: true,
            text: 'Land vs Improvements',
            color: '#111111',
            font: { family: "'Instrument Serif', serif", size: 18, weight: 400 },
            padding: { bottom: 12 },
          },
          tooltip: {
            backgroundColor: '#ffffff',
            titleColor: '#111111',
            bodyColor: '#444444',
            borderColor: '#111111',
            borderWidth: 1,
            cornerRadius: 0,
            padding: 12,
            titleFont: { family: "'Instrument Serif', serif", size: 16 },
            bodyFont: { family: "'JetBrains Mono', monospace", size: 13 },
            callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}` },
          },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false, drawBorder: true, borderColor: '#111111' },
            ticks: { color: '#777777', font: { family: "'JetBrains Mono', monospace", size: 12 } },
          },
          y: {
            stacked: true,
            grid: { color: '#dcd7cb', drawBorder: false },
            ticks: { color: '#777777', font: { family: "'JetBrains Mono', monospace", size: 12 }, callback: (v) => formatCurrency(v) },
          },
        },
      },
    });
  }

  // Detail table
  const detailTbody = document.getElementById('detailTableBody');
  if (detailTbody) {
    detailTbody.innerHTML = [...property.appraisals]
      .sort((a, b) => b.year - a.year)
      .map(a => {
        const changeNum = parseChangeNum(a.change);
        const cls = changeNum > 10 ? 'change-positive' : changeNum < 0 ? 'change-negative' : 'change-neutral';
        return `
          <tr>
            <td><strong>${a.year}</strong></td>
            <td>${formatCurrency(a.land)}</td>
            <td>${formatCurrency(a.improvements)}</td>
            <td><strong>${formatCurrency(a.total)}</strong></td>
            <td class="${cls}">${a.change || '—'}</td>
          </tr>
        `;
      }).join('');
  }

  renderStreetComparison(property, prefix);

  // Comparable Sales section
  const compSection = document.getElementById('compSalesSection');
  const compSummary = document.getElementById('compSalesSummary');
  const compBody = document.getElementById('compSalesBody');

  console.log("Comp section debug:", {
    hasCompSection: !!compSection,
    hasCompSummary: !!compSummary,
    hasCompBody: !!compBody,
    comparableSales: property.comparableSales
  });

  if (compSection && compSummary && compBody) {
    if (property.comparableSales?.comps?.length > 0) {
      const cs = property.comparableSales;
      compSection.style.display = 'block';
      const tableWrapper = compSection.querySelector('.modal-table-wrapper');
      if (tableWrapper) tableWrapper.style.display = 'block';

      compSummary.innerHTML = `
        <div class="comp-stats">
          <div class="comp-stat">
            <span class="comp-stat-value">${cs.avgMktAdjSalePrice ? formatCurrency(cs.avgMktAdjSalePrice) : '—'}</span>
            <span class="comp-stat-label">Avg MKT Adj Sale Price</span>
          </div>
          <div class="comp-stat">
            <span class="comp-stat-value">${cs.compSalesValue ? formatCurrency(cs.compSalesValue) : '—'}</span>
            <span class="comp-stat-label">Comp Sales Value</span>
          </div>
          <div class="comp-stat">
            <span class="comp-stat-value">${cs.comps.length}</span>
            <span class="comp-stat-label">Comparables Used</span>
          </div>
        </div>
        <div id="compScrapeProgress" style="margin-top: 1rem; padding: 0.75rem; background: rgba(45, 212, 191, 0.1); border: 1px solid rgba(45, 212, 191, 0.3); border-radius: 4px; color: var(--accent-green); font-size: 0.85rem; text-align: center; display: none;">
          Auto-importing comparable histories...
        </div>
      `;

      compBody.innerHTML = cs.comps.map((c, index) => `
        <tr>
          <td><strong>${escapeHTML(c.quickRef) || '—'}</strong></td>
          <td>${c.address ? `<a href="#" class="comp-report-link" data-comp-index="${index}">${escapeHTML(c.address)}</a>` : '—'}</td>
          <td>${escapeHTML(c.yearBuilt) || '—'}</td>
          <td>${c.mktAdjSalePrice ? formatCurrency(c.mktAdjSalePrice) : '—'}</td>
        </tr>
      `).join('');

      compBody.querySelectorAll('.comp-report-link').forEach((link) => {
        link.addEventListener('click', async (event) => {
          event.preventDefault();
          const compIndex = Number.parseInt(link.dataset.compIndex || '-1', 10);
          const comp = cs.comps[compIndex];
          if (!comp?.address) return;

          try {
            await openComparableSalesReport(comp);
          } catch (error) {
            console.error('Failed to open comparable sales report:', error);
            alert(error.message || 'Failed to open comparable sales report.');
          }
        });
      });
    } else {
      compSection.style.display = 'block';
      compSummary.innerHTML = '<p style="color: var(--text-muted); font-style: italic; text-align: center; padding: 1rem 0;">No comparable sales records exist for this property in the county database.</p>';
      compBody.innerHTML = '';
      const tableWrapper = compSection.querySelector('.modal-table-wrapper');
      if (tableWrapper) tableWrapper.style.display = 'none';
    }
  }

  // Check if we are showing it inline on homepage or opening a modal on properties page
  const overlay = document.getElementById('modalOverlay');
  const inlineDetails = document.getElementById('searchedPropertyDetails');

  if (overlay) {
    overlay.classList.add('active');
    overlay.scrollTop = 0;
    window.scrollTo(0, 0);
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => {
      overlay.scrollTop = 0;
      setTimeout(() => { overlay.scrollTop = 0; }, 100);
    });
  } else if (inlineDetails) {
    inlineDetails.style.display = 'block';
    document.body.classList.add('has-active-property');
    inlineDetails.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  renderNeighborhoodMap(property);

  const neighborSearchSection = document.getElementById('neighborSearchSection');
  const neighborStatus = document.getElementById('neighborStatus');
  const neighborResults = document.getElementById('neighborResults');
  if (neighborSearchSection) {
    neighborSearchSection.style.display = 'block';
  }
  if (neighborStatus) {
    neighborStatus.textContent = 'Click Find Nearby Homes to load homes within about 3 blocks.';
  }
  if (neighborResults) {
    neighborResults.style.display = 'none';
    neighborResults.innerHTML = '';
  }
}

function clearActiveProperty() {
  const inlineDetails = document.getElementById('searchedPropertyDetails');
  if (inlineDetails) {
    inlineDetails.style.display = 'none';
    document.body.classList.remove('has-active-property');
    
    // Optionally scroll back up to the search bar
    const searchSection = document.querySelector('.search-section');
    if (searchSection) {
      searchSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  activePropertyPin = null;
  activePropertyAddress = '';
  neighborhoodCandidates = [];
}

function closeModal() {
  const overlay = document.getElementById('modalOverlay');
  const aboutOverlay = document.getElementById('aboutModalOverlay');
  const helpOverlay = document.getElementById('helpModalOverlay');
  const changelogOverlay = document.getElementById('changelogModalOverlay');
  if (overlay) {
    overlay.classList.remove('active');
  }
  if (aboutOverlay) {
    aboutOverlay.classList.remove('active');
  }
  if (helpOverlay) {
    helpOverlay.classList.remove('active');
  }
  if (changelogOverlay) {
    changelogOverlay.classList.remove('active');
  }
  document.body.style.overflow = '';
}

// ---- Event Listeners ----

function setupEventListeners() {
  // Update Notification Dismissal
  const updateNotification = document.getElementById('updateNotification');
  const closeNotificationBtn = document.getElementById('closeNotificationBtn');
  
  if (updateNotification && closeNotificationBtn) {
    if (localStorage.getItem('hideUpdateNeighborhoodMap') === 'true') {
      updateNotification.style.display = 'none';
    }

    closeNotificationBtn.addEventListener('click', () => {
      updateNotification.style.display = 'none';
      localStorage.setItem('hideUpdateNeighborhoodMap', 'true');
    });
  }
  // Ad-hoc scrape (only on homepage)
  const adHocBtn = document.getElementById('adHocBtn');
  const adHocAddress = document.getElementById('adHocAddress');
  const progressContainer = document.getElementById('scrapeProgressContainer');
  const progressTitle = document.getElementById('progressTitle');
  const progressSteps = document.getElementById('progressSteps');
  const validationPopup = document.getElementById('validationPopup');
  const validationResults = document.getElementById('validationResults');
  const cancelValidationBtn = document.getElementById('cancelValidationBtn');

  function resetProgressSteps() {
    if (progressSteps) progressSteps.style.display = 'flex';
    document.querySelectorAll('.step').forEach(el => {
      el.className = 'step pending';
    });
    if (progressTitle) {
      progressTitle.textContent = 'Fetching Property Data...';
      progressTitle.style.color = 'var(--text-primary)';
    }
  }

  function markStepActive(id) {
    document.querySelectorAll('.step').forEach(el => {
      if (el.classList.contains('active')) {
        el.classList.remove('active');
        el.classList.add('done');
      }
    });
    const step = document.getElementById(id);
    if (step) {
      step.classList.remove('pending');
      step.classList.add('active');
    }
  }

  function markStepError(errorMsg) {
    const step = document.querySelector('.step.active') || document.querySelector('.step.pending');
    if (step) {
      step.classList.remove('active', 'pending');
      step.classList.add('error');
    }
    if (progressTitle) {
      progressTitle.textContent = `Error: ${errorMsg}`;
      progressTitle.style.color = 'var(--accent-rose)';
    }
  }

  function markStepDone(id) {
    const step = document.getElementById(id);
    if (step) {
      step.classList.remove('active', 'pending');
      step.classList.add('done');
    }
  }

  function showError(msg) {
    if (progressContainer && progressTitle) {
      progressContainer.style.display = 'block';
      if (progressSteps) progressSteps.style.display = 'none';
      progressTitle.textContent = `Error: ${msg}`;
      progressTitle.style.color = 'var(--accent-rose)';
      setTimeout(() => { progressContainer.style.display = 'none'; }, 5000);
    }
  }

  if (adHocBtn) {
    adHocBtn.addEventListener('click', async () => {
      const address = adHocAddress.value.trim();
      const searchMode = (document.getElementById('adHocMode')?.value || 'exact').toLowerCase();
      if (!address) return;
      if (searchMode === 'exact' && address.includes('-')) {
        alert('Range addresses are not supported. Please enter a single address.');
        return;
      }

      adHocBtn.disabled = true;
      const origText = adHocBtn.textContent;
      adHocBtn.textContent = 'Searching...';
      if (progressContainer) progressContainer.style.display = 'none';
      validationPopup.style.display = 'none';

      try {
        const res = await fetch(`/api/scrape/search?address=${encodeURIComponent(address)}&mode=${encodeURIComponent(searchMode)}&blocks=3`);
        const resultData = await res.json();

        if (resultData.error) throw new Error(resultData.error);
        if (!resultData.properties || resultData.properties.length === 0) throw new Error('No properties found. Try an exact address, PIN, or AIN.');

        const validationTitle = document.querySelector('#validationPopup .validation-title');
        if (validationTitle) {
          validationTitle.textContent = searchMode === 'neighborhood' ? 'Select Nearby Home' : 'Verify Property';
        }

        validationResults.innerHTML = resultData.properties.map(p => `
          <div class="validation-item">
            <div>
              <strong>${escapeHTML(p.address)}</strong>
              <span class="validation-owner">${escapeHTML(obfuscateName(p.owner) || 'Unknown Owner')}</span>
            </div>
            <button class="btn btn-small confirm-scrape-btn" data-pin="${escapeHTML(p.pin)}" data-address="${escapeHTML(p.address)}" data-owner="${escapeHTML(p.owner)}">Fetch Details</button>
          </div>
        `).join('');

        validationPopup.style.display = 'block';

        document.querySelectorAll('.confirm-scrape-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
            validationPopup.style.display = 'none';
            startDetailedScrape(e.target.dataset.pin, e.target.dataset.address, e.target.dataset.owner);
          });
        });

      } catch (err) {
        showError(err.message);
      } finally {
        adHocBtn.disabled = false;
        adHocBtn.textContent = origText;
      }
    });
  }

  if (cancelValidationBtn) {
    cancelValidationBtn.addEventListener('click', () => {
      validationPopup.style.display = 'none';
    });
  }

  function startDetailedScrape(pin, address, owner) {
    adHocBtn.disabled = true;
    if (progressContainer) progressContainer.style.display = 'block';
    resetProgressSteps();
    markStepActive('step-disclaimer');

    const eventSource = new EventSource(`/api/scrape/stream?pin=${pin}&address=${encodeURIComponent(address)}&owner=${encodeURIComponent(owner)}&t=${Date.now()}`);

    eventSource.onmessage = (event) => {
      const payload = JSON.parse(event.data);

      if (payload.error) {
        markStepError(payload.error);
        eventSource.close();
        adHocBtn.disabled = false;
        setTimeout(() => { progressContainer.style.display = 'none'; }, 5000);
      } else if (payload.status) {
        if (payload.status.includes('disclaimer')) {
          markStepActive('step-disclaimer');
        } else if (payload.status.includes('Fetching details')) {
          markStepActive('step-details');
        } else if (payload.status.includes('comparable sales')) {
          markStepActive('step-comps');
        } else if (payload.status.includes('tax records')) {
          markStepActive('step-tax');
        }
      } else if (payload.complete) {
        markStepDone('step-tax');
        markStepActive('step-calculations');
        
        eventSource.close();
        adHocBtn.disabled = false;
        
        if (payload.property) {
          const existingIndex = data.properties.findIndex(p => p.pin === payload.property.pin);
          if (existingIndex !== -1) {
            data.properties[existingIndex] = payload.property;
          } else {
            data.properties.push(payload.property);
            data.totalProperties = data.properties.length;
          }
          
          const trendPropCount = document.getElementById('trendPropertyCount');
          if (trendPropCount) trendPropCount.textContent = data.totalProperties;
          
          populateSummaryCards();
          renderTrendChart();
          renderDistributionChart();
          renderMap();
          
          // Re-render table if we are on properties.html
          renderPropertyTable(document.getElementById('searchInput')?.value || '');
          
          try {
            renderPropertyDetails(payload.property.pin);
          } catch (error) {
            console.error(error);
            alert("Error rendering property details: " + error.message);
          }
        }
        
        markStepDone('step-calculations');

        if (payload.property && payload.property.comparableSales && payload.property.comparableSales.comps && payload.property.comparableSales.comps.length > 0) {
          const comps = payload.property.comparableSales.comps;
          const stepAutoComps = document.getElementById('step-auto-comps');
          if (stepAutoComps) {
            stepAutoComps.style.display = 'block';
            markStepActive('step-auto-comps');
          }

          startCompScrapeQueue(comps, 0, () => {
            if (stepAutoComps) markStepDone('step-auto-comps');
            if (progressTitle) {
              progressTitle.textContent = 'Complete!';
              progressTitle.style.color = 'var(--accent-green)';
            }
            setTimeout(() => {
              progressContainer.style.display = 'none';
              adHocAddress.value = '';
              if (stepAutoComps) stepAutoComps.style.display = 'none';
            }, 3000);
          });
        } else {
          if (progressTitle) {
            progressTitle.textContent = 'Complete!';
            progressTitle.style.color = 'var(--accent-green)';
          }
          setTimeout(() => {
            progressContainer.style.display = 'none';
            adHocAddress.value = '';
          }, 3000);
        }
        }
        };    
    eventSource.onerror = () => {
      markStepError('Connection error.');
      eventSource.close();
      adHocBtn.disabled = false;
      setTimeout(() => { progressContainer.style.display = 'none'; }, 5000);
    };
  }

  async function startCompScrapeQueue(comps, index, onComplete) {
    const compScrapeProgress = document.getElementById('compScrapeProgress');
    
    if (index >= comps.length) {
      if (compScrapeProgress) {
        compScrapeProgress.textContent = 'All comparables imported successfully.';
        setTimeout(() => { compScrapeProgress.style.display = 'none'; }, 3000);
      }
      if (onComplete) onComplete();
      return;
    }

    const comp = comps[index];
    const stepAutoComps = document.getElementById('step-auto-comps');
    if (stepAutoComps) {
      stepAutoComps.innerHTML = `<span class="step-icon"></span> Fetching Comp ${index + 1}/${comps.length}: ${escapeHTML(comp.address)}...`;
    }
    if (compScrapeProgress) {
      compScrapeProgress.style.display = 'block';
      compScrapeProgress.innerHTML = `<div class="spinner" style="width: 12px; height: 12px; border-width: 2px; display: inline-block; vertical-align: middle; margin-right: 8px;"></div> Importing Comparable ${index + 1} of ${comps.length}...`;
    }

    try {
      // Step 1: Search to get PIN
      const match = await resolvePropertyMatchByAddress(comp.address);
      const existingProperty = data.properties.find((property) => property.pin === match.pin);

      if (!isPropertyFullyLoaded(existingProperty)) {
        await fetchFullPropertyRecord(match);
      }
    } catch (err) {
      console.warn('Failed to auto-scrape comp:', comp.address, err);
    }

    // Process next comp
    startCompScrapeQueue(comps, index + 1, onComplete);
  }

  const findNeighborsBtn = document.getElementById('findNeighborsBtn');
  const neighborStatus = document.getElementById('neighborStatus');
  if (findNeighborsBtn) {
    findNeighborsBtn.addEventListener('click', async () => {
      if (!activePropertyAddress) return;

      findNeighborsBtn.disabled = true;
      const prevText = findNeighborsBtn.textContent;
      findNeighborsBtn.textContent = 'Searching...';
      if (neighborStatus) {
        neighborStatus.textContent = 'Searching nearby homes around this address...';
      }

      try {
        const res = await fetch(`/api/scrape/search?address=${encodeURIComponent(activePropertyAddress)}&mode=neighborhood&blocks=3`);
        const payload = await res.json();
        if (!res.ok || payload.error) {
          throw new Error(payload.error || 'Neighborhood search failed.');
        }

        const filtered = (payload.properties || []).filter(p => p && p.pin && p.pin !== activePropertyPin);
        renderNeighborCandidates(filtered, startDetailedScrape);
      } catch (err) {
        if (neighborStatus) {
          neighborStatus.textContent = `Error: ${err.message}`;
        }
      } finally {
        findNeighborsBtn.disabled = false;
        findNeighborsBtn.textContent = prevText;
      }
    });
  }

  // Search in table (only on properties page)
  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      renderPropertyTable(e.target.value);
    });
  }

  const printTableBtn = document.getElementById('printTableBtn');
  if (printTableBtn) {
    printTableBtn.addEventListener('click', openPropertyTablePrintView);
  }

  // Sort table (only on properties page)
  document.querySelectorAll('th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      if (sortColumn === col) {
        sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
      } else {
        sortColumn = col;
        sortDirection = 'desc';
      }

      document.querySelectorAll('th.sortable').forEach(t => {
        t.classList.remove('asc', 'desc', 'active');
      });
      th.classList.add('active', sortDirection);

      renderPropertyTable(document.getElementById('searchInput').value);
    });
  });

  // Table row click => open modal (only on properties page)
  const propertyTableBody = document.getElementById('propertyTableBody');
  if (propertyTableBody) {
    propertyTableBody.addEventListener('click', (e) => {
      const row = e.target.closest('tr');
      if (row?.dataset.pin) {
        renderPropertyDetails(row.dataset.pin);
      }
    });
  }

  // Close inline property details
  const closeDetailsBtn = document.getElementById('closePropertyDetailsBtn');
  if (closeDetailsBtn) {
    closeDetailsBtn.addEventListener('click', clearActiveProperty);
  }

  // Close modal
  const modalClose = document.getElementById('modalClose');
  const modalOverlay = document.getElementById('modalOverlay');
  if (modalClose) modalClose.addEventListener('click', closeModal);
  if (modalOverlay) {
    modalOverlay.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeModal();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
}

function setupAboutModal() {
  const aboutLink = document.getElementById('aboutLink');
  const headerAboutBtn = document.getElementById('headerAboutBtn');
  const aboutModalOverlay = document.getElementById('aboutModalOverlay');
  const aboutModalClose = document.getElementById('aboutModalClose');

  const openAboutModal = (e) => {
    if (e) e.preventDefault();
    aboutModalOverlay.classList.add('active');
    document.body.style.overflow = 'hidden';
  };

  if (aboutLink && aboutModalOverlay) {
    aboutLink.addEventListener('click', openAboutModal);
  }

  if (headerAboutBtn && aboutModalOverlay) {
    headerAboutBtn.addEventListener('click', openAboutModal);
  }

  if (aboutModalClose) {
    aboutModalClose.addEventListener('click', closeModal);
  }  
  if (aboutModalOverlay) {
    aboutModalOverlay.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeModal();
    });
  }
}

function populateDate() {
  const dateEl = document.getElementById('currentDate');
  if (dateEl) {
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    dateEl.textContent = new Date().toLocaleDateString('en-US', options).toUpperCase();
  }
}

function setupHelpModal() {
  const helpModalOverlay = document.getElementById('helpModalOverlay');
  const helpModalClose = document.getElementById('helpModalClose');

  const triggers = [
    document.getElementById('helpLink'),
    document.getElementById('headerHelpBtn'),
    document.getElementById('searchHelpLink')
  ];

  triggers.forEach(trigger => {
    if (trigger && helpModalOverlay) {
      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        helpModalOverlay.classList.add('active');
        document.body.style.overflow = 'hidden';
      });
    }
  });
  
  if (helpModalClose) {
    helpModalClose.addEventListener('click', closeModal);
  }
  
  if (helpModalOverlay) {
    helpModalOverlay.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeModal();
    });
  }

  // Changelog Modal
  const changelogLink = document.getElementById('changelogLink');
  const changelogModalOverlay = document.getElementById('changelogModalOverlay');
  const changelogModalClose = document.getElementById('changelogModalClose');
  const changelogContent = document.getElementById('changelogContent');

  if (changelogLink) {
    changelogLink.addEventListener('click', async () => {
      changelogModalOverlay.classList.add('active');
      document.body.style.overflow = 'hidden';
      try {
        const res = await fetch('/changelog.json?rev=' + encodeURIComponent(BUILD_REVISION));
        if (!res.ok) throw new Error('Failed to load changelog');
        const commits = await res.json();
        
        if (commits.length === 0) {
          changelogContent.innerHTML = '<p>No changelog entries found.</p>';
          return;
        }

        let html = '<div class="changelog-list" style="display: flex; flex-direction: column; gap: 1rem;">';
        commits.forEach(c => {
          html += `
            <div class="changelog-entry" style="border-bottom: 1px solid var(--glass-border); padding-bottom: 1rem;">
              <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 0.25rem;">
                <h3 style="color: var(--text-primary); font-size: 1rem; margin: 0;">${escapeHTML(c.subject)}</h3>
                <span style="color: var(--text-muted); font-size: 0.75rem; font-family: var(--font-mono);">${escapeHTML(c.date)}</span>
              </div>
              ${c.body ? `<p style="margin-top: 0.5rem; margin-bottom: 0; font-size: 0.85rem; opacity: 0.8; white-space: pre-wrap;">${escapeHTML(c.body)}</p>` : ''}
            </div>
          `;
        });
        html += '</div>';
        changelogContent.innerHTML = html;
      } catch (_err) {
        changelogContent.innerHTML = '<p style="color: var(--accent-rose);">Failed to load changelog. Try again later.</p>';
      }
    });
  }

  if (changelogModalClose) {
    changelogModalClose.addEventListener('click', closeModal);
  }
  
  if (changelogModalOverlay) {
    changelogModalOverlay.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeModal();
    });
  }
}

// ---- Init ----

function init() {
  populateDate();
  setupAboutModal();
  setupHelpModal();
  loadData();
}

init();
