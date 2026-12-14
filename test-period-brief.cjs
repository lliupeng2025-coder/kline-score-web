const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const logic = html.match(/\/\/ BEGIN PERIOD_BRIEF[\s\S]*?\/\/ END PERIOD_BRIEF/)[0];
const loader = html.slice(html.indexOf('async function loadPeriodBrief('), html.indexOf('let barsLoadSerial'));
const sandboxBase = {
  PERIOD_LABEL:{d:'日',w:'周',m:'月'},
  DIR_TEXT:{up:'向上',down:'向下',none:'无'},
  normDirection:value => value === 'up' || value === 'down' ? value : 'none',
  dirClass:value => value === 'up' || value === 'down' ? value : 'none',
  trendLabel:phase => ({O1:'趋势1',O2:'趋势2',O3:'趋势3'})[phase] || '—',
  fmt:(value,digits) => Number(value).toFixed(digits),
  escapeHtml:value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
};

test('brief is one compact row immediately above the chart and loads with each symbol', () => {
  assert.ok(html.indexOf('class="ind-toggle"') < html.indexOf('class="selector"'));
  assert.ok(html.indexOf('class="selector"') < html.indexOf('id="status"'));
  assert.ok(html.indexOf('</header>') < html.indexOf('id="periodBrief"'));
  assert.ok(html.indexOf('id="chips"') < html.indexOf('id="fibLegend"'));
  assert.ok(html.indexOf('id="fibLegend"') < html.indexOf('id="periodBrief"'));
  assert.ok(html.indexOf('id="periodBrief"') < html.indexOf('id="chart"'));
  assert.doesNotMatch(html, /class="ind-and-brief"/);
  assert.match(html, /\.period-brief\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(html, /@media \(max-width:1100px\)\{\.period-brief\{[^}]*overflow-x:auto/);
  assert.match(html, /clearBarsDisplay\(\);\s*loadPeriodBrief\(code\);/);
});

test('each period renders only power direction+score and trend phase+break level', () => {
  const row = vm.runInNewContext(logic + '\nthis.row=periodBriefRow', {...sandboxBase});
  const output = row('w', {power_direction:'up',total_power_score:2,
    active_trend_lines:[{direction:'up',phase:'O1',break_level:2966}]});
  assert.match(output, /力量方向/); assert.match(output, /向上/); assert.match(output, /总分 2/);
  assert.match(output, /趋势阶段/); assert.match(output, /趋势1/); assert.match(output, /破坏位 2966/);
  assert.doesNotMatch(output, /有效力量|最新周|2026-/);
  assert.equal((output.match(/brief-chip/g) || []).length, 2);
});

test('latest active trend is used and empty data stays compact', () => {
  const row = vm.runInNewContext(logic + '\nthis.row=periodBriefRow', {...sandboxBase});
  const output = row('d', {power_direction:'down',total_power_score:-2,
    active_trend_lines:[{direction:'up',phase:'O1',break_level:1},{direction:'down',phase:'O3',break_level:3006}]});
  assert.match(output, /趋势3/); assert.match(output, /3006/); assert.doesNotMatch(output, /趋势1/);
  const empty = row('m', null);
  assert.match(empty, /力量方向/); assert.match(empty, /趋势阶段/); assert.doesNotMatch(empty, /加载失败/);
});

test('loader queries latest daily weekly monthly rows independently', async () => {
  const queries = [];
  const brief = {innerHTML:''};
  const sandbox = {
    ...sandboxBase,
    PERIOD_TABLE:{d:'daily_bars',w:'weekly_bars',m:'monthly_bars'},
    PERIOD_DATEKEY:{d:'day_date',w:'week_date',m:'month_date'},
    periodBriefEl:brief,
    periodBriefSerial:0,
    dbSelect:async (table, query) => {
      queries.push(table + '?' + query);
      if (table === 'monthly_bars') throw new Error('temporary');
      return [{power_direction:'up',total_power_score:1,active_trend_lines:[]}];
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(logic + '\n' + loader, sandbox);
  await sandbox.loadPeriodBrief('rbJQ00.SF');
  assert.equal(queries.length, 3);
  assert.ok(queries.every(q => q.includes('order=') && q.includes('.desc&limit=1')));
  assert.ok(queries.every(q => q.includes('symbol=eq.rbJQ00.SF')));
  assert.match(brief.innerHTML, /加载失败/);
  assert.equal((brief.innerHTML.match(/brief-row/g) || []).length, 3);
});

test('historical brief applies the clicked date as a no-future cutoff for every period', async () => {
  const queries = [];
  const brief = {innerHTML:''};
  const sandbox = {
    ...sandboxBase,
    PERIOD_TABLE:{d:'daily_bars',w:'weekly_bars',m:'monthly_bars'},
    PERIOD_DATEKEY:{d:'day_date',w:'week_date',m:'month_date'},
    periodBriefEl:brief,
    periodBriefSerial:0,
    dbSelect:async (table, query) => {
      queries.push(table + '?' + query);
      return [{power_direction:'down',total_power_score:-3,active_trend_lines:[]}];
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(logic + '\n' + loader, sandbox);
  await sandbox.loadPeriodBrief('ihJQ00.IF', '2026-11-13');
  assert.equal(queries.length, 3);
  for (const [index, dateKey] of ['day_date','week_date','month_date'].entries()) {
    const query = queries[index];
    const filter = dateKey + '=lte.2026-11-13';
    assert.ok(query.includes(filter), query);
    assert.ok(query.indexOf(filter) < query.indexOf('&order='), query);
    assert.ok(query.includes('.desc&limit=1'), query);
  }
});

test('status follows the clicked bar and double-click state restores latest', () => {
  const statusLogic = html.match(/\/\/ BEGIN BARS_STATUS[\s\S]*?\/\/ END BARS_STATUS/)[0];
  const sandbox = {
    bars:[{week_date:'2026-11-06'},{week_date:'2026-11-13'},{week_date:'2026-12-11'}],
    selectedIdx:1,
    loadedBarsCode:'ihJQ00.IF', loadedBarsPeriod:'w', loadedBarsPreviewNote:'',
    PERIOD_LABEL:{d:'日',w:'周',m:'月'}, statusEl:{textContent:''},
  };
  vm.createContext(sandbox);
  vm.runInContext(`
    const currentBarIndex = () => Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < bars.length ? selectedIdx : bars.length - 1;
    const hasHistoricalSelection = () => Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < bars.length;
    ${statusLogic}
  `, sandbox);
  sandbox.renderBarsStatus();
  assert.match(sandbox.statusEl.textContent, /更新至 2026-11-13（历史快照）/);
  assert.doesNotMatch(sandbox.statusEl.textContent, /2026-12-11/);
  sandbox.selectedIdx = -1;
  sandbox.renderBarsStatus();
  assert.match(sandbox.statusEl.textContent, /更新至 2026-12-11/);
  assert.doesNotMatch(sandbox.statusEl.textContent, /历史快照/);
});

test('chart click and double-click update both brief and status', () => {
  assert.match(html, /selectedIdx = idx; drawMarkers\(\); renderSnapshot\(\); renderBarsStatus\(\);\s*loadPeriodBrief\(loadedBarsCode, bars\[idx\]\.week_date\);/);
  assert.match(html, /selectedIdx = -1; drawMarkers\(\); renderSnapshot\(\); renderBarsStatus\(\);\s*if \(loadedBarsCode\) loadPeriodBrief\(loadedBarsCode\);/);
});

test('a slow historical request cannot overwrite a newer clicked snapshot', async () => {
  const brief = {innerHTML:''};
  const sandbox = {
    ...sandboxBase,
    PERIOD_TABLE:{d:'daily_bars',w:'weekly_bars',m:'monthly_bars'},
    PERIOD_DATEKEY:{d:'day_date',w:'week_date',m:'month_date'},
    periodBriefEl:brief,
    periodBriefSerial:0,
    dbSelect:async (table, query) => {
      const old = query.includes('lte.2026-11-13');
      await new Promise(resolve => setTimeout(resolve, old ? 25 : 0));
      return [{power_direction:'up',total_power_score:old ? 1 : 2,active_trend_lines:[]}];
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(logic + '\n' + loader, sandbox);
  const oldRequest = sandbox.loadPeriodBrief('ihJQ00.IF', '2026-11-13');
  const newRequest = sandbox.loadPeriodBrief('ihJQ00.IF', '2026-11-20');
  await Promise.all([oldRequest, newRequest]);
  assert.match(brief.innerHTML, /总分 2/);
  assert.doesNotMatch(brief.innerHTML, /总分 1/);
});
