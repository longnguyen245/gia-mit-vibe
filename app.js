(function () {
  'use strict';

  const SOURCE_URL = 'https://banggianongsan.com/gia-mit-hom-nay/';
  const WP_API_URL =
    'https://banggianongsan.com/wp-json/wp/v2/pages?slug=gia-mit-hom-nay&_fields=content,modified,link';
  const ENCODED_URL = encodeURIComponent(SOURCE_URL);
  // Chỉ dùng khi REST API của nguồn không gọi được.
  const PROXY_URLS = [
    `https://api.cors.lol/?url=${ENCODED_URL}`,
    `https://api.codetabs.com/v1/proxy?quest=${ENCODED_URL}`,
    `https://api.allorigins.win/raw?url=${ENCODED_URL}`,
  ];

  let currentData = null;

  const $ = (id) => document.getElementById(id);
  const els = {
    dateLabel: $('dateLabel'),
    topName: $('topName'),
    topPrice: $('topPrice'),
    content: $('content'),
    fetchedAt: $('fetchedAt'),
    updateStatus: $('updateStatus'),
    loadError: $('loadError'),
    reloadBtn: $('reloadBtn'),
    sourceLink: $('sourceLink'),
  };

  const formatter = new Intl.NumberFormat('vi-VN');
  const formatNumber = (value) => formatter.format(Number(value) || 0);

  function escapeHtml(value) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value ?? '').replace(/[&<>"']/g, (char) => map[char]);
  }

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function formatFetchedAt(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} lúc ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function typeNumber(value) {
    const text = String(value ?? '').toUpperCase();
    const map = { A: '1', B: '2', C: '3', D: '4', E: '5' };
    const match = text.match(/[A-E]/);
    return match ? `Loại ${map[match[0]]}` : escapeHtml(value);
  }

  function findTopRow() {
    return currentData.groups
      .flatMap((group) => group.rows.map((row) => ({ ...row, groupTitle: group.title })))
      .reduce((best, row) => (!best || row.newPrice > best.newPrice ? row : best), null);
  }

  function changeNote(change) {
    const direction = change?.direction || 'same';
    if (direction === 'same' || !change.amount) return '';
    const verb = direction === 'down' ? 'Giảm' : 'Tăng';
    return `<span class="change-note ${direction}">${verb} ${formatNumber(change.amount)} đ/kg so với bảng trước</span>`;
  }

  /* ---------- Parse HTML từ trang nguồn ---------- */

  function textOf(value) {
    if (value == null) return '';
    const text = typeof value === 'string' ? value : value.textContent || '';
    return text.replace(/\s+/g, ' ').trim();
  }

  function toPrice(value) {
    const digits = String(value ?? '').replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  }

  function parseChange(raw) {
    const label = textOf(raw) || 'Không đổi';
    const hasDown = /▼|↓|giảm|\s-/.test(label);
    const hasUp = /▲|↑|tăng|\s\+/.test(label);
    const hasSame = /không đổi|➖|=/.test(label) && !hasDown && !hasUp;

    let direction = 'same';
    if (hasDown) direction = 'down';
    else if (hasUp) direction = 'up';
    else if (!hasSame && /\d/.test(label)) direction = 'up';

    const match = label.replace(/[.\s]/g, '').match(/-?\d+/);
    const amount = match ? Math.abs(Number(match[0])) : 0;
    const arrow = direction === 'down' ? '▼' : direction === 'up' ? '▲' : '➖';
    const shortLabel = direction === 'same' ? 'Không đổi' : `${arrow} ${formatNumber(amount)} đ`;

    return { direction, amount, label, shortLabel };
  }

  function tableRows(table) {
    return [...table.querySelectorAll('tr')]
      .map((tr) => [...tr.querySelectorAll('th, td')].map((cell) => textOf(cell)))
      .filter((row) => row.length);
  }

  function headingOf(table) {
    let node = table.previousElementSibling;
    while (node && !/^H[1-6]$/.test(node.tagName)) node = node.previousElementSibling;
    if (node) return textOf(node);

    const parent = table.parentElement;
    if (parent) {
      node = parent.previousElementSibling;
      while (node && !/^H[1-6]$/.test(node.tagName)) node = node.previousElementSibling;
      if (node) return textOf(node);
    }
    return '';
  }

  function findColumns(header, patterns) {
    return patterns.map((pattern) => header.findIndex((cell) => new RegExp(pattern, 'i').test(cell)));
  }

  function mapDetailRows(table) {
    const header = table.rows[0] ?? [];
    const indexes = findColumns(header, ['^Loại$', 'Cân nặng', 'Giá cũ', 'Giá mới', 'Thay đổi']);
    if (indexes.some((index) => index < 0)) return [];

    const [iType, iWeight, iOld, iNew, iChange] = indexes;
    return table.rows.slice(1).map((row) => ({
      type: row[iType] ?? '',
      weight: row[iWeight] ?? '',
      oldPrice: toPrice(row[iOld]),
      newPrice: toPrice(row[iNew]),
      change: parseChange(row[iChange]),
    })).filter((row) => row.type && row.newPrice > 0);
  }

  function mapComparisonRows(table) {
    const header = table.rows[0] ?? [];
    const indexes = findColumns(header, ['Loại mít', 'Giá cũ', 'Giá mới', 'Chênh lệch']);
    if (indexes.some((index) => index < 0)) return [];

    const [iName, iOld, iNew, iChange] = indexes;
    return table.rows.slice(1).map((row) => ({
      name: row[iName] ?? '',
      oldPrice: toPrice(row[iOld]),
      newPrice: toPrice(row[iNew]),
      change: parseChange(row[iChange]),
    })).filter((row) => row.name && row.newPrice > 0);
  }

  function mapRegionRows(table) {
    const header = table.rows[0] ?? [];
    const indexes = findColumns(header, ['Địa phương', 'Tình hình thu mua']);
    if (indexes.some((index) => index < 0)) return [];

    const [iName, iNote] = indexes;
    return table.rows.slice(1).map((row) => ({
      name: row[iName] ?? '',
      note: row[iNote] ?? '',
    })).filter((row) => row.name);
  }

  function groupTitle(heading, fallback) {
    if (/Thái/i.test(heading)) return 'Mít Thái Siêu sớm';
    if (/Ruột\s*Đỏ|Đỏ/i.test(heading)) return 'Mít Ruột Đỏ';
    return fallback;
  }

  function parsePricesFromHtml(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const tables = [...doc.querySelectorAll('table')].map((table) => ({
      heading: headingOf(table),
      rows: tableRows(table),
    }));

    const detailTables = tables.filter((table) => {
      const header = table.rows[0] ?? [];
      return header.some((cell) => /Cân nặng/i.test(cell)) && header.some((cell) => /Giá mới/i.test(cell));
    });

    const thaiTable = detailTables.find((table) => /Thái/i.test(table.heading)) ?? detailTables[0] ?? { heading: '', rows: [] };
    const redTable =
      detailTables.find((table) => table !== thaiTable && /Đỏ/i.test(table.heading)) ??
      detailTables.find((table) => table !== thaiTable) ??
      { heading: '', rows: [] };

    const comparisonTable =
      tables.find((table) =>
        (table.rows[0] ?? []).some((cell) => /Loại mít/i.test(cell)) &&
        (table.rows[0] ?? []).some((cell) => /Chênh lệch/i.test(cell))
      ) ?? { rows: [] };

    const regionTable =
      tables.find((table) =>
        (table.rows[0] ?? []).some((cell) => /Địa phương/i.test(cell)) &&
        (table.rows[0] ?? []).some((cell) => /Tình hình thu mua/i.test(cell))
      ) ?? { rows: [] };

    const groups = [
      {
        id: 'thai',
        title: groupTitle(thaiTable.heading, 'Mít Thái Siêu sớm'),
        subtitle: thaiTable.heading,
        rows: mapDetailRows(thaiTable),
      },
      {
        id: 'do',
        title: groupTitle(redTable.heading, 'Mít Ruột Đỏ'),
        subtitle: redTable.heading,
        rows: mapDetailRows(redTable),
      },
    ];

    const allRows = groups.flatMap((group) => group.rows);
    const prices = allRows.map((row) => row.newPrice).filter((price) => price > 0);
    const fullText = (doc.body.textContent || '').replace(/\s+/g, ' ');
    const dateMatch =
      fullText.match(/Bảng giá mít hôm nay\s*[-–:]?\s*\(?\s*(\d{1,2}\/\d{1,2}\/\d{4})/i) ??
      doc.title.match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
    const compareDateMatch = fullText.match(/So sánh với bảng giá trước\s*\((\d{1,2}\/\d{1,2}\/\d{4})\)/i);

    return {
      dateLabel: dateMatch ? dateMatch[1] : '',
      sourceModifiedAt: doc.querySelector('meta[property="article:modified_time"]')?.content ?? '',
      compareDateLabel: compareDateMatch ? compareDateMatch[1] : '',
      groups,
      comparison: mapComparisonRows(comparisonTable),
      regions: mapRegionRows(regionTable),
      summary: {
        minPrice: prices.length ? Math.min(...prices) : 0,
        maxPrice: prices.length ? Math.max(...prices) : 0,
        totalRows: allRows.length,
        changedCount: allRows.filter((row) => row.change.direction !== 'same').length,
        upCount: allRows.filter((row) => row.change.direction === 'up').length,
        downCount: allRows.filter((row) => row.change.direction === 'down').length,
      },
      sourceUrl: SOURCE_URL,
      fetchedAt: new Date().toISOString(),
    };
  }

  function renderLoading() {
    els.dateLabel.textContent = 'Đang tải...';
    els.topName.textContent = 'Đang tải bảng giá...';
    els.topPrice.textContent = '...';
    els.content.innerHTML = '<p class="loading">Đang tải dữ liệu...</p>';
    els.updateStatus.textContent = 'Đang tải dữ liệu từ banggianongsan.com...';
    if (els.loadError) els.loadError.hidden = true;
  }

  function showLoadError() {
    els.dateLabel.textContent = 'Không tải được dữ liệu';
    els.topName.textContent = 'Kiểm tra kết nối rồi bấm Tải lại';
    els.topPrice.textContent = '—';
    els.content.innerHTML = '';
    els.updateStatus.textContent = 'Không tải được dữ liệu.';
    if (els.loadError) els.loadError.hidden = false;
  }

  async function fetchFromWordPress(controller) {
    const response = await fetch(WP_API_URL, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const pages = await response.json();
    const page = Array.isArray(pages) ? pages[0] : pages;
    const html = page?.content?.rendered ?? '';
    if (!html) throw new Error('API không trả nội dung bảng giá');

    const parsed = parsePricesFromHtml(html);
    if (!parsed.groups.some((group) => group.rows.length)) throw new Error('Không đọc được bảng giá');
    if (page.modified) parsed.sourceModifiedAt = page.modified;
    return parsed;
  }

  async function fetchFromProxy(url, controller) {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const html = await response.text();
    const parsed = parsePricesFromHtml(html);
    if (!parsed.groups.some((group) => group.rows.length)) throw new Error('Không đọc được bảng giá');
    return parsed;
  }

  async function loadLiveData() {
    renderLoading();
    let parsed = null;

    // Nguồn chính: REST API của chính trang nguồn, có CORS nên fetch trực tiếp được.
    const wpController = new AbortController();
    const wpTimer = setTimeout(() => wpController.abort(), 10000);
    try {
      parsed = await fetchFromWordPress(wpController);
    } catch (error) {
      console.warn('[gia-mit] REST API lỗi, thử proxy:', error?.message ?? error);
    } finally {
      clearTimeout(wpTimer);
    }

    // Dự phòng: thử các proxy cùng lúc nếu API không dùng được.
    if (!parsed) {
      const controllers = PROXY_URLS.map(() => new AbortController());
      const timers = controllers.map((controller) => setTimeout(() => controller.abort(), 8000));

      try {
        parsed = await Promise.any(
          PROXY_URLS.map((url, index) => fetchFromProxy(url, controllers[index]))
        );
        controllers.forEach((controller) => controller.abort());
      } catch (error) {
        console.warn('[gia-mit] Không tải được dữ liệu:', error?.message ?? error);
        timers.forEach(clearTimeout);
        showLoadError();
        return;
      } finally {
        timers.forEach(clearTimeout);
      }
    }

    currentData = parsed;
    renderHeader();
    renderPrices();
    els.updateStatus.textContent = 'Đã cập nhật từ banggianongsan.com.';
  }

  if (els.reloadBtn) els.reloadBtn.addEventListener('click', loadLiveData);

  /* ---------- Hiển thị ---------- */

  function renderHeader() {
    els.dateLabel.textContent = currentData.dateLabel || 'hôm nay';

    const top = findTopRow();
    if (top) {
      els.topName.textContent = `${top.groupTitle} - ${typeNumber(top.type)} (${top.weight})`;
      els.topPrice.textContent = formatNumber(top.newPrice);
    } else {
      els.topName.textContent = 'Chưa có dữ liệu';
      els.topPrice.textContent = formatNumber(currentData.summary?.maxPrice || 0);
    }

    const fetched = formatFetchedAt(currentData.fetchedAt);
    els.fetchedAt.textContent = fetched
      ? `Nguồn: banggianongsan.com · Lấy lúc ${fetched}`
      : 'Nguồn: banggianongsan.com';

    if (currentData.sourceUrl) els.sourceLink.href = currentData.sourceUrl;
  }

  function renderPrices() {
    els.content.innerHTML = currentData.groups.map((group) => `
      <section class="price-section">
        <h2>${escapeHtml(group.title)}</h2>
        <ul class="price-list">
          ${group.rows.map((row) => `
            <li class="price-row">
              <div class="row-label">
                <strong class="row-type">${typeNumber(row.type)}</strong>
                <span class="row-weight">${escapeHtml(row.weight)}</span>
                ${changeNote(row.change)}
              </div>
              <div class="row-price">
                <strong>${formatNumber(row.newPrice)}</strong>
                <small>đ/kg</small>
              </div>
            </li>
          `).join('')}
        </ul>
      </section>
    `).join('');
  }

  loadLiveData().catch(showLoadError);
})();
