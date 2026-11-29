// 최소 DOM·Leaflet 이벤트로 실제 app.js·api.js·map.js의 상세/지도 요청 순서를 검사한다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const mock = name => JSON.parse(readFileSync(new URL(`../../main/resources/static/mock/${name}`, import.meta.url)));
const saved = Object.fromEntries(['document', 'window', 'location', 'history', 'matchMedia', 'fetch', 'setTimeout'].map(key => [key, globalThis[key]]));
const nodes = new Map(), events = new Map(), mapEvents = new Map(), pending = new Map(), timers = [], listUrls = [];
let holdList = false, resolveList;
const node = key => {
  if (!nodes.has(key)) nodes.set(key, { innerHTML: '', hidden: false, classList: { toggle() {} }, setAttribute() {}, contains: () => false, querySelector: () => null });
  return nodes.get(key);
};
const layer = () => ({ addTo() { return this; }, on() { return this; }, bindTooltip() { return this; }, openTooltip() {}, clearLayers() {} });
const bounds = { pad() { return this; }, getWest: () => 126.741, getSouth: () => 37.339, getEast: () => 126.745, getNorth: () => 37.343 };
const map = { setView() { return this; }, on: (name, fn) => mapEvents.set(name, fn), getBounds: () => bounds, flyTo() {}, removeLayer() {}, invalidateSize() {} };
globalThis.document = { cookie: '', activeElement: null, querySelector: node, querySelectorAll: () => [], getElementById: node, addEventListener: (name, handler) => events.set(name, handler) };
globalThis.window = { addEventListener() {}, L: { map: () => map, tileLayer: layer, circle: layer, marker: layer, layerGroup: layer, divIcon: value => value, latLng: () => ({ toBounds: () => bounds }) } };
globalThis.location = { search: '', hash: '', origin: 'http://ansimheung.test' };
globalThis.history = { replaceState() {} };
globalThis.matchMedia = () => ({ matches: false });
globalThis.setTimeout = (...args) => { const timer = saved.setTimeout(...args); timers.push(timer); return timer; };
globalThis.fetch = async url => {
  if (url === '/api/config') return Response.json(mock('config.json'));
  if (url === '/api/me') return Response.json({ message: '로그인이 필요해요.' }, { status: 401 });
  if (url.startsWith('/api/hazards?')) { listUrls.push(url); return holdList ? new Promise(resolve => { resolveList = resolve; }) : Response.json(mock('hazards.json')); }
  return new Promise(resolve => pending.set(url.split('/').at(-1), resolve));
};
await import('../../main/resources/static/js/app.js');
for (let i = 0; !node('#panel').innerHTML.includes('report-list'); i++) { assert.ok(i < 100, '초기 목록 로딩'); await delay(1); }
after(() => {
  timers.forEach(clearTimeout);
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
});
const click = (action, id) => events.get('click')({ target: { closest: selector => selector === '[data-action]' ? { dataset: { action, id } } : null } });
const respond = (id, data, status = 200) => { assert.ok(pending.has(id)); pending.get(id)(Response.json(data, { status })); pending.delete(id); };
const detail = (id, title) => ({ ...mock('hazard-detail.json'), id, reports: [{ description: `${title}\n상세 설명`, authorNickname: '노출하면 안 되는 작성자' }] });

test('지도 이동 후 목록 요청은 현재 화면 bbox를 유지한다', async () => {
  const before = listUrls.length; mapEvents.get('moveend')(); await delay(350);
  assert.equal(listUrls.length, before + 1);
  assert.equal(new URL(listUrls.at(-1), location.origin).searchParams.get('bbox'), '126.741000,37.339000,126.745000,37.343000');
});

test('상세에 사진·이력·위험도·안전신문고를 표시하고 작성자는 노출하지 않는다', async () => {
  const loading = click('open-report', '12');
  assert.match(node('#panel').innerHTML, /제보를 불러오고 있어요/);
  const body = detail(12, '상세 제목');
  body.photos = [{ id: 35, approved: true }];
  body.history = [{ toStatus: 'CHECKING', memo: '<img src=x onerror=alert(1)>', createdAt: '2026-11-26T09:00:00+09:00' }];
  respond('12', body); await loading;
  const html = node('#panel').innerHTML;
  assert.match(html, /detail-score-label[\s\S]*?위험 높음/);
  assert.match(html, /src="\/api\/photos\/35"/);
  assert.match(html, /처리 이력/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.ok(!html.includes('노출하면 안 되는 작성자'));
  assert.match(html, /href="https:\/\/www\.safetyreport\.go\.kr\/" target="_blank" rel="noopener noreferrer"/);
});

test('내가 제보한 지점은 공감 버튼을 끄고 안내한다', async () => {
  const loading = click('open-report', '12');
  respond('12', { ...detail(12, '내 제보'), myReported: true, empathyCount: 2 }); await loading;
  const html = node('#panel').innerHTML;
  assert.match(html, /data-action="like-report"[^>]*disabled[^>]*>[\s\S]*?내 제보 · 공감 2/);
  assert.ok(!html.includes('저도 공감해요'));
});

test('상세 화면 갱신은 목록 대신 같은 상세를 다시 조회한다', async () => {
  const before = listUrls.length, refresh = click('retry-reports');
  respond('12', detail(12, '갱신한 상세')); await refresh;
  assert.equal(listUrls.length, before);
  assert.match(node('#panel').innerHTML, /갱신한 상세/);
  assert.match(node('#panel').innerHTML, /처리 이력/);
});

test('404는 이전 상세와 사진을 지우고 삭제 안내를 표시한다', async () => {
  const loading = click('open-report', '12');
  respond('12', { code: 'NOT_FOUND', message: '찾을 수 없거나 비공개 처리된 항목이에요.' }, 404); await loading;
  const html = node('#panel').innerHTML;
  assert.match(html, /삭제된 제보입니다/);
  assert.match(html, /찾을 수 없거나 비공개 처리된 항목이에요\./);
  assert.ok(!html.includes('detail-photo') && !html.includes('상세 제목'));
  assert.ok(!html.includes('retry-detail'));
});

test('서버 오류 메시지를 유지하고 같은 지점을 재시도한다', async () => {
  const loading = click('open-report', '13');
  respond('13', { message: '잠시 후 다시 확인해 주세요.' }, 500); await loading;
  assert.match(node('#panel').innerHTML, /잠시 후 다시 확인해 주세요\./);
  const retry = click('retry-detail'); respond('13', detail(13, '재시도 성공')); await retry;
  assert.match(node('#panel').innerHTML, /재시도 성공/);
});

test('늦은 응답과 화면을 떠난 뒤의 응답은 현재 화면을 덮지 않는다', async () => {
  const older = click('open-report', '14'), latest = click('open-report', '15');
  respond('15', detail(15, '최신 상세')); await latest;
  respond('14', detail(14, '이전 상세')); await older;
  assert.match(node('#panel').innerHTML, /최신 상세/);
  assert.ok(!node('#panel').innerHTML.includes('이전 상세'));
  const abandoned = click('open-report', '16'); await click('nav-guide');
  respond('16', detail(16, '떠난 상세')); await abandoned;
  assert.match(node('#panel').innerHTML, /우리의 작은 관심이/);
  assert.ok(!node('#panel').innerHTML.includes('떠난 상세'));
});


test('먼저 시작한 지도 목록 조회가 최신 상세의 제목·이력을 지우지 않는다', async () => {
  await click('nav-map');
  holdList = true;
  const list = click('retry-reports');
  const opened = click('open-report', '12');
  respond('12', detail(12, '유지할 상세 제목')); await opened;
  resolveList(Response.json(mock('hazards.json'))); await list;
  holdList = false;
  assert.match(node('#panel').innerHTML, /유지할 상세 제목/);
  assert.match(node('#panel').innerHTML, /처리 이력/);
});


test('작성 중 연 상세에서 다른 지점을 눌러도 작성 화면 복귀를 유지한다', async () => {
  const first = click('duplicate-detail', '17'), second = click('open-report', '18');
  respond('18', detail(18, '다른 지점')); await second;
  respond('17', detail(17, '이전 지점')); await first;
  assert.match(node('#panel').innerHTML, /data-action="back-to-draft"/);
  await click('back-to-draft');
  assert.match(node('#panel').innerHTML, /id="report-form"/);
});
