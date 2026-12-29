import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('calendar provider documentation matches the live adapter priority and legacy boundary', () => {
  const macro = read('../lib/macroData.ts');
  const types = read('../types/macro.ts');
  const persistence = read('../lib/macroData.ts');
  const readme = read('../README.md');
  const licensing = read('../docs/data-licensing-and-attribution.md');
  const governance = read('../docs/MACROLINC_QUANTITATIVE_GOVERNANCE.md');
  const launch = read('../docs/PRODUCTION_LAUNCH_CHECKLIST.md');
  const faq = read('../app/faq/page.tsx');

  const start = macro.indexOf('const calendarCandidates = [');
  const end = macro.indexOf('].filter((candidate)', start);
  assert.ok(start >= 0 && end > start, 'calendar candidate registry must remain discoverable');
  const candidates = macro.slice(start, end);
  const show = candidates.indexOf("provider: 'SHOWMYTRADES_PUBLIC'");
  const fmp = candidates.indexOf("provider: 'FMP'");
  const finnhub = candidates.indexOf("provider: 'FINNHUB'");
  assert.ok(show >= 0 && fmp > show && finnhub > fmp, 'runtime priority must remain ShowMyTrades, FMP, Finnhub');
  assert.doesNotMatch(candidates, /FAIRECONOMY_PUBLIC|FairEconomy|faireconomy/i, 'FairEconomy must not be described as an active candidate');

  assert.match(macro, /measureProvider\(providerLatencyMs, 'SHOWMYTRADES', getShowMyTradesCatalysts\(\)\)/);
  assert.match(macro, /process\.env\.FMP_COMMERCIAL_USE_APPROVED === 'true'/);
  assert.match(macro, /process\.env\.FINNHUB_PERSONAL_PLAN_ACTIVE === 'true'/);
  assert.match(types, /'FAIRECONOMY_PUBLIC' \| 'SHOWMYTRADES_PUBLIC'/, 'legacy provider identity remains schema-compatible');
  assert.match(persistence, /data\.payload\.calendarProvider === 'FAIRECONOMY_PUBLIC'/, 'legacy persisted snapshots remain readable');

  for (const [label, source] of [['README', readme], ['licensing', licensing], ['governance', governance], ['launch checklist', launch], ['FAQ', faq]]) {
    assert.match(source, /ShowMyTrades/, label + ' must identify the current primary calendar adapter');
    assert.doesNotMatch(source, /FairEconomy (?:is|remains) (?:the )?(?:public )?(?:primary|active|independent|no-key fallback)/i, label + ' must not present FairEconomy as an active adapter');
  }
});
