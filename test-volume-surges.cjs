const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(require('node:path').join(__dirname, 'index.html'), 'utf8');
const logic = html.match(/\/\/ BEGIN VOLUME_SURGES[\s\S]*?\/\/ END VOLUME_SURGES/)[0];
const loader = html.slice(html.indexOf('async function loadVolumeSurge('), html.indexOf('// 启动保护'));
const escapeHtml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nameOf = {'a.DF': 'A · 豆一', 'b.SF': 'B · 豆二', 'c.ZF': 'C · 测试'};
const rows = [
  {symbol:'a.DF', day_date:'2026-12-07', vol:100, vol_ma3:100},
  {symbol:'b.SF', day_date:'2026-12-07', vol:250, vol_ma3:100},
  {symbol:'c.ZF', day_date:'2026-12-07', vol:99, vol_ma3:100},
  {symbol:'null.DF', day_date:'2026-12-07', vol:null, vol_ma3:100},
  {symbol:'zero.DF', day_date:'2026-12-07', vol:0, vol_ma3:0},
];

function api(extra = {}) {
  return vm.runInNewContext(logic + '\n({volumeSurgeRows,volumeSurgeHtml})', {escapeHtml, ...extra});
}

test('volume panel sits below daily breaks and starts all three period loaders', () => {
  assert.ok(html.indexOf('id="dailyBreakPanel"') < html.indexOf('id="volumeSurgePanel"'));
  assert.match(html, /每日成交量 ≥ 3日均线/);
  assert.match(html, /每周成交量 ≥ 3周成交量均线/);
  assert.match(html, /每月成交量 ≥ 3月成交量均线/);
  assert.match(html, /loadVolumeSurges\(\)\{ loadVolumeSurge\('d'\); loadVolumeSurge\('w'\); loadVolumeSurge\('m'\); \}/);
  assert.match(html, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(html, /loadAlerts\(\); loadDailyBreaks\(\); loadDailyReversals\(\); loadVolumeSurges\(\);/);
});

test('equality qualifies, missing and zero averages are excluded, ratios descend', () => {
  const result = api().volumeSurgeRows(rows, 'day_date', nameOf);
  assert.deepEqual(Array.from(result, x => x.symbol), ['b.SF', 'a.DF']);
  assert.equal(result[0].ratio, 2.5);
  assert.equal(result[1].ratio, 1);
});

test('row HTML shows period, symbol, ratio and date without raw HTML injection', () => {
  const surges = api().volumeSurgeRows(rows.slice(0, 2), 'day_date', nameOf);
  const output = api().volumeSurgeHtml(surges, {...nameOf, 'b.SF':'B · <b>豆二</b>'}, 'day_date', '日量');
  assert.match(output, /日量/);
  assert.match(output, /2\.50 倍 · 2026-12-07/);
  assert.match(output, /B · &lt;b&gt;豆二&lt;\/b&gt;/);
  assert.doesNotMatch(output, /<b>豆二<\/b>/);
});

test('production loader queries latest daily and completed monthly periods and renders counts', async () => {
  const elements = {};
  for (const id of ['dailyVolumeCnt','dailyVolumeList','weeklyVolumeCnt','weeklyVolumeList','monthlyVolumeCnt','monthlyVolumeList']) {
    elements[id] = {textContent:'', innerHTML:''};
  }
  const queries = [];
  const sandbox = {
    escapeHtml,
    allSymbols:[{code:'a.DF', short_name:'A', cn_name:'豆一'}, {code:'b.SF', short_name:'B', cn_name:'豆二'}],
    document:{getElementById:id => elements[id]},
    dbSelect:async (table, query) => {
      queries.push(table + '?' + query);
      return table === 'monthly_bars' ? [{month_date:'2026-11-30'}] : [{day_date:'2026-12-07'}];
    },
    dbSelectAll:async (table, query) => {
      queries.push(table + '?' + query);
      return table === 'monthly_bars'
        ? rows.slice(0, 2).map(row => ({...row, month_date:'2026-11-30'}))
        : rows.slice(0, 2);
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(logic + '\n' + loader, sandbox);
  await sandbox.loadVolumeSurge('d');
  assert.equal(elements.dailyVolumeCnt.textContent, '共 2 · 最新日 2026-12-07');
  assert.match(elements.dailyVolumeList.innerHTML, /2\.50 倍/);
  assert.ok(queries[1].includes('day_date=eq.2026-12-07'));
  assert.ok(queries[1].includes('vol_ma3'));

  await sandbox.loadVolumeSurge('m');
  assert.equal(elements.monthlyVolumeCnt.textContent, '共 2 · 最新月 2026-11-30');
  assert.match(elements.monthlyVolumeList.innerHTML, /月量/);
  assert.match(elements.monthlyVolumeList.innerHTML, /2\.50 倍 · 2026-11-30/);
  assert.ok(queries[2].startsWith('monthly_bars?'));
  assert.ok(queries[2].includes('order=month_date.desc&limit=1'));
  assert.ok(queries[3].startsWith('monthly_bars?'));
  assert.ok(queries[3].includes('month_date=eq.2026-11-30'));
  assert.ok(queries[3].includes('vol_ma3'));
});
