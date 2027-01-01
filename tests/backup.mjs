/* backup.mjs — מה קורה לגיבוי כשמשהו נכשל. DEC-57, SPEC §12.5.

   הסוויטות האחרות עונות במקום הגשר מתוך הדפדפן (`route.fulfill`), ושם אין
   חסימת CORS: דף שגיאה של גוגל נקרא כמו כל תשובה. בטלפון הוא נחסם והבקשה
   פשוט "נופלת". לכן כאן הגשר הוא שרת אמיתי בשני מקורות, כמו אצל גוגל —
   הפניה, תשובה ממקור אחר ודפי שגיאה בלי כותרת — ומאחוריו `tools/bridge.gs`.

   כל תרחיש רץ בהקשר דפדפן ובגשר משלו, במקביל. */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import vm from 'node:vm';

const BASE = process.env.BASE || 'http://127.0.0.1:8777/index.html';
const SECRET = 'סוד-אקראי-ארוך-מאוד-לבדיקה';
const GS = readFileSync(new URL('../tools/bridge.gs', import.meta.url), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* המתנה עם תקרה: תרחיש שלא הגיע למצב שלו ממשיך, והבדיקה שלו נכשלת בשמה */
async function until(fn, ms) { for (let i = 0; i < (ms || 8000) / 50; i++) { if (await fn()) return true; await sleep(50); } return false; }
let pass = 0, fail = 0;
const t = (n, c, x) => { c ? (pass++, console.log('  PASS  ' + n)) : (fail++, console.log('  FAIL  ' + n + (x ? ' :: ' + x : ''))); };

/* ---------- דרייב מזויף, והסקריפט האמיתי מעליו ---------- */
function drive() {
  const items = new Map();
  let nid = 0;
  const iter = a => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; };
  const blob = (bytes, mime, name) => ({ bytes, mime, name, getBytes: () => bytes, getContentType: () => mime,
    getDataAsString: () => Buffer.from(bytes).toString('utf8') });
  const add = (kind, name, parent, x) => {
    const n = Object.assign({ id: kind + '-' + (++nid), kind, name, parents: parent ? [parent] : [], desc: '', writes: 0 }, x);
    items.set(n.id, n);
    return wrap(n);
  };
  const wrap = n => {
    const kids = (kind, name) => iter([...items.values()]
      .filter(x => x.kind === kind && x.parents.includes(n.id) && x.name === name).map(wrap));
    return {
      getId: () => n.id, getName: () => n.name, isTrashed: () => false,
      getDescription: () => n.desc, setDescription: d => { n.desc = d; },
      getParents: () => iter(n.parents.map(p => wrap(items.get(p)))),
      getFoldersByName: x => kids('folder', x), getFilesByName: x => kids('file', x),
      createFolder: x => add('folder', x, n.id),
      createFile: (a, b, c) => typeof a === 'string'
        ? add('file', a, n.id, { bytes: Buffer.from(b, 'utf8'), mime: c, writes: 1 })
        : add('file', a.name, n.id, { bytes: a.bytes, mime: a.mime }),
      getBlob: () => blob(n.bytes, n.mime, n.name),
      setContent: s => { n.bytes = Buffer.from(s, 'utf8'); n.writes++; }
    };
  };
  const gs = vm.createContext({
    JSON, String, Number, Error, Math,
    DriveApp: {
      getFoldersByName: x => iter([...items.values()].filter(y => y.kind === 'folder' && y.name === x).map(wrap)),
      getFileById: id => { if (!items.has(id)) throw new Error('No item with the given ID'); return wrap(items.get(id)); },
      createFolder: x => add('folder', x, null)
    },
    Utilities: {
      base64Decode: s => Buffer.from(s, 'base64'), base64Encode: b => Buffer.from(b).toString('base64'),
      newBlob: blob
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ text: s, setMimeType() { return this; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => SECRET }) }
  });
  vm.runInContext(GS, gs);
  return {
    post: body => gs.doPost({ postData: { contents: body } }).text,
    uploads: () => [...items.values()].filter(x => x.kind === 'file' && x.name.includes('__')).map(x => x.name),
    db: () => { const f = [...items.values()].find(x => x.name === 'docvault-db.json'); return f ? { docs: JSON.parse(f.bytes).docs, writes: f.writes } : { docs: [], writes: 0 }; }
  };
}

/* `rule(action, body, n)` אומר איך הפעם ה-n של הפעולה נכשלת:
     'page'        דף שגיאה, והסקריפט לא רץ       'lost'  הסקריפט רץ, התשובה אבדה
     { wait }      מחכה, ואז דף שגיאה              'stall' התשובה נעצרת באמצע */
async function bridge(rule, slow) {
  const d = drive(), log = [], ready = new Map(), seen = {};
  const page = r => { r.writeHead(500, { 'content-type': 'text/html' }); r.end('<html>Sorry</html>'); };
  const listen = f => new Promise(res => { const s = createServer(f); s.listen(0, '127.0.0.1', () => res(s)); });
  const echo = await listen((q, r) => {
    const a = ready.get(q.url);
    r.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/json' });
    if (a.stall) { r.write(a.text.slice(0, 5)); return; }
    r.end(a.text);
  });
  const back = 'http://127.0.0.1:' + echo.address().port;
  const exec = await listen(async (q, r) => {
    const chunks = [];
    for await (const c of q) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    if (q.method !== 'POST') return page(r);
    if (q.url !== '/macros/s/LIVE/exec') return page(r);
    const action = JSON.parse(body).action;
    seen[action] = (seen[action] || 0) + 1;
    log.push(action);
    await sleep((slow && slow[action]) || 0);
    const how = rule && rule(action, body, seen[action]);
    if (how && how.wait) { await sleep(how.wait); return page(r); }
    if (how === 'page') return page(r);
    const text = d.post(body);
    if (how === 'lost') return page(r);
    const key = '/echo?' + log.length + Math.random();
    ready.set(key, { text, stall: how === 'stall' });
    r.writeHead(302, { 'access-control-allow-origin': '*', location: back + key });
    r.end();
  });
  return Object.assign(d, {
    log, url: 'http://127.0.0.1:' + exec.address().port + '/macros/s/LIVE/exec',
    close: () => [exec, echo].forEach(s => { s.close(); s.closeAllConnections(); })
  });
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const errs = [];

async function device(g) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL', serviceWorkers: 'block' });
  ctx.setDefaultTimeout(8000);
  const p = await ctx.newPage();
  const toasts = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.exposeFunction('__toast', s => { toasts.push(s); });
  await p.goto(BASE);
  await p.waitForSelector('.scr');
  await p.evaluate(async ([url, secret]) => {
    const show = UI.toast;
    UI.toast = function (s) { window.__toast(String(s)); return show.apply(this, arguments); };
    window.add = (id, name) => DB.saveDoc({
      id, entityId: 'e1', typeKey: 'generic', title: name, fields: [], notes: '',
      files: [{ blobId: 'b-' + id, driveFileId: null, mime: 'image/jpeg', name, size: 2048 }]
    }, [{ id: 'b-' + id, docId: id, data: new Blob([new Uint8Array(2048)], { type: 'image/jpeg' }), mime: 'image/jpeg', size: 2048 }]);
    Sync.RETRY_MS = [200, 400];
    await Settings.set(CONFIG.K.bridgeUrl, url);
    await Settings.set(CONFIG.K.bridgeToken, secret);
    await DB.saveEntity({ id: 'e1', type: 'person', name: 'דנה', color: CONFIG.ENTITY_COLORS[0], avatar: 'ד' });
    Sync.cancelQueue();
    await Sync.run({ silent: true });
  }, [g.url, SECRET]);
  g.log.length = 0;
  return { p, toasts, run: o => p.evaluate(x => Sync.run(x), o || { silent: true }),
    doc: id => p.evaluate(x => DB.get('docs', x), id) };
}
async function backupScreen(p) {
  await p.evaluate(() => { location.hash = '#/settings'; });
  await p.click('.sect-t:has-text("גיבוי לדרייב")');
  await p.waitForSelector('#sect-backup:not([hidden])');
}

/* ---------- התרחישים ---------- */

/* כך התקלה נראית מבחוץ: אותה תמונה עולה פעמיים, והרשומות לא נכתבות אף פעם */
async function blocked() {
  const g = await bridge((a, b) => a === 'upload' && /policy\.pdf/.test(b) ? 'page' : null);
  const d = await device(g);
  const before = g.db().writes;
  await d.p.evaluate(async () => { await add('zz-doc', 'policy.pdf'); await add('aa-doc', 'IMG.jpeg'); Sync.cancelQueue(); });
  await d.p.evaluate(() => { location.hash = '#/doc/aa-doc'; });
  await d.p.waitForFunction(() => Screens.state.docs.some(x => x.id === 'aa-doc'));
  const r = await d.run();
  const inBackup = g.db().docs.map(x => x.id).sort().join();
  await d.p.evaluate(() => { const x = Screens.state.docs.find(y => y.id === 'aa-doc'); return DB.renameFile(x, 'b-aa-doc', 'רישיון').then(() => Sync.cancelQueue()); });
  await d.run();
  await backupScreen(d.p);
  const shown = (await d.p.locator('#sect-backup .notice-warn').allTextContents()).join(' ');
  await d.p.click('button:has-text("סנכרון עכשיו")');
  await until(() => d.toasts.some(x => /הרשומות גובו|נכשל|הושלם/.test(x)), 4000);
  return { g, r, inBackup, wrote: g.db().writes > before, uploads: g.uploads(), shown, toast: d.toasts.at(-1),
    name: (g.db().docs.find(x => x.id === 'aa-doc') || { files: [{}] }).files[0].name };
}

async function order() {
  const g = await bridge(null, { upload: 300 });
  const d = await device(g);
  await d.p.evaluate(async () => { await add('aa-doc', 'a.jpeg'); Sync.cancelQueue(); });
  const r = await d.run();
  return { g, r, log: g.log.join(' '), file: (g.db().docs[0] || { files: [] }).files[0] };
}

/* עריכה, מחיקה ושינוי שם בזמן שהקובץ באוויר */
async function during() {
  const g = await bridge(null, { upload: 1200 });
  const d = await device(g);
  await d.p.evaluate(async () => { await add('aa-doc', 'a.jpeg'); await add('bb-doc', 'b.jpeg'); await add('cc-doc', 'c.jpeg'); Sync.cancelQueue(); window.r = Sync.run({ silent: true }); });
  await until(() => g.log.includes('upload'));
  await d.p.evaluate(async () => {
    const x = await DB.get('docs', 'bb-doc');
    x.notes = 'נכתב בזמן ההעלאה';
    await DB.saveDoc(x, []);
    await DB.deleteDoc('cc-doc');
    await DB.renameFile(await DB.get('docs', 'aa-doc'), 'b-aa-doc', 'שם חדש');
    await window.r;
  });
  return { g, a: await d.doc('aa-doc'), b: await d.doc('bb-doc'), c: await d.doc('cc-doc') };
}

async function pin() {
  const g = await bridge();
  const d = await device(g);
  await d.p.evaluate(async () => { await add('aa-doc', 'a.jpeg'); Sync.cancelQueue(); await Vault.setPin('1234'); });
  await d.p.reload();
  await d.p.waitForSelector('body.locked');
  for (const k of '1234') await d.p.click(`.pad .key:has-text("${k}") >> nth=0`);
  await d.p.waitForFunction(() => !document.body.classList.contains('locked'));
  await until(() => g.db().docs.length, 3000);
  return { g, docs: g.db().docs.length };
}

/* iOS: הבקשה הראשונה אחרי חזרה לאפליקציה נתקעת ונופלת */
async function resume() {
  const g = await bridge((a, b, n) => a === 'getDb' && n === 2 ? { wait: 3500 } : null);
  const d = await device(g);
  await backupScreen(d.p);
  await d.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await until(() => g.log.includes('getDb'));
  await d.p.evaluate(() => add('aa-doc', 'a.jpeg').then(() => Sync.cancelQueue()));
  await d.p.click('button:has-text("סנכרון עכשיו")');
  await sleep(1200);
  const early = d.toasts.slice();
  await until(() => g.db().docs.length, 9500);
  return { g, early, docs: g.db().docs.map(x => x.id) };
}

/* לחיצה בזמן הרצה שכבר קראה את המאגר: "הושלם" חייב לכלול גם את מה שנשמר אחריה */
async function press() {
  const g = await bridge(null, { upload: 900 });
  const d = await device(g);
  await d.p.evaluate(async () => { await add('aa-doc', 'a.jpeg'); Sync.cancelQueue(); Sync.run({ silent: true }); });
  await until(() => g.log.includes('upload'));
  const r = await d.p.evaluate(async () => { await add('bb-doc', 'b.jpeg'); Sync.cancelQueue(); return Sync.run({ silent: false }); });
  return { g, r, files: g.db().docs.filter(x => x.files.length).map(x => x.id).sort().join() };
}

/* קובץ שמעל התקרה מסומן "רק בטלפון הזה" דרך המסך, ואז חוזר לגיבוי */
async function local() {
  const g = await bridge();
  const d = await device(g);
  await d.p.evaluate(async () => { CONFIG.BRIDGE_MAX_BYTES = 1000; await add('aa-doc', 'heavy.pdf'); Sync.cancelQueue(); });
  await d.run();
  const before = await d.p.evaluate(() => Settings.get(CONFIG.K.syncIssue));
  await d.p.evaluate(() => { location.hash = '#/doc/aa-doc'; });
  const pick = async name => { await d.p.click('.file-row .iconbtn'); await d.p.click(`.route:has-text("${name}")`); };
  await pick('לשמור רק בטלפון הזה');
  await d.p.click('.sheet-actions .btn:has-text("לשמור רק כאן")');
  await d.p.waitForSelector('.file-local');
  await until(() => d.p.evaluate(() => !Settings.get(CONFIG.K.syncIssue) && !Sync.busy()), 7000);
  const r = await d.run();
  const after = await d.p.evaluate(() => Settings.get(CONFIG.K.syncIssue));
  const dot = await d.p.locator('.syncdot.error').count();
  const rec = g.db().docs.find(x => x.id === 'aa-doc');
  const kept = await d.p.evaluate(() => DB.blob('b-aa-doc').then(b => !!b));
  /* מכשיר אחר עורך את המסמך: הסימון והקובץ נשארים כאן */
  const e = await device(g);
  await e.p.evaluate(async () => { const x = await DB.get('docs', 'aa-doc'); x.notes = 'משם'; await DB.saveDoc(x, []); Sync.cancelQueue(); });
  await e.run(); await d.run();
  const merged = await d.doc('aa-doc'), none = g.uploads().length;
  await d.p.evaluate(() => { CONFIG.BRIDGE_MAX_BYTES = 1e6; return App.render(); });
  await pick('לגבות גם לדרייב');
  await until(() => g.uploads().length, 7000);
  return { g, before, after, r, dot, rec, kept, merged, none, back: g.uploads().length };
}

/* שינוי ממכשיר אחר מגיע באמצע הקלדה */
async function typing() {
  const g = await bridge();
  const a = await device(g), b = await device(g);
  await a.p.evaluate(async () => { await add('aa-doc', 'a.jpeg'); Sync.cancelQueue(); });
  await a.run();
  await b.p.evaluate(() => { location.hash = '#/doc/new'; });
  await b.p.waitForSelector('body.form-mode #d-notes', { state: 'attached' });
  await b.p.locator('#d-notes').evaluate(el => { el.value = 'באמצע הקלדה'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  const r = await b.run();
  await sleep(300);
  return { g, came: r.localChanged, text: await b.p.locator('#d-notes').evaluate(el => el.value) };
}

async function messages() {
  const g = await bridge();
  const d = await device(g);
  const at = u => d.p.evaluate(async url => { await Settings.set(CONFIG.K.bridgeUrl, url); return (await Sync.run({ silent: true })).error || 'ok'; }, u);
  return { g, mark: await at(g.url + '\u200e'), dead: await at(g.url.replace('LIVE', 'OLD')), down: await at('http://127.0.0.1:9/exec') };
}

async function stalled() {
  const g = await bridge((a, b, n) => a === 'getDb' && n === 2 ? 'stall' : null);
  const d = await device(g);
  const r = await d.p.evaluate(async () => {
    CONFIG.NET_TIMEOUT_MS = 700;
    const wait = ms => new Promise(x => setTimeout(() => x('תקוע'), ms));
    return Promise.race([Sync.run({ silent: true }), wait(4000)]);
  });
  return { g, r, busy: await d.p.evaluate(() => Sync.busy()) };
}

/* הורדה לקאש: אחרונה בתור, ואינה מתחזה לעריכה */
async function pull() {
  const g = await bridge(null, { download: 1500 });
  const a = await device(g);
  await a.p.evaluate(async () => { await add('aa-doc', 'a.jpeg'); Sync.cancelQueue(); });
  await a.run();
  const b = await device(g);
  const stamp = (await a.doc('aa-doc')).updatedAt;
  const got = await b.doc('aa-doc');
  return { g, same: got.updatedAt === stamp, blob: !!got.files[0].blobId };
}

const all = await Promise.all([blocked(), order(), during(), pin(), resume(), messages(), stalled(), pull(), press(), typing(), local()]);
const [x, o, u, n, s, m, z, l, c, y, h] = all;

console.log('\n— קובץ אחד שאינו עולה —');
t('הרשומות נשמרו בגיבוי למרות הקובץ', x.wrote && x.inBackup === 'aa-doc,zz-doc', x.inBackup || 'הגיבוי ריק');
t('והקובץ התקין עלה', x.uploads.some(f => f.startsWith('aa-doc__')));
t('שינוי שם אינו מעלה את אותו קובץ שוב', x.uploads.length === 1, x.uploads.join(' | '));
t('והשם החדש בגיבוי', x.name === 'רישיון', x.name);
t('התוצאה נוקבת בשם הקובץ', x.r.failed && x.r.failed[0].name === 'policy.pdf', JSON.stringify(x.r));
t('וגם ההגדרות', /policy\.pdf/.test(x.shown));
t('ואינן מאשימות את הכתובת, שהרי הקריאה עברה', /על הקובץ הזה/.test(x.shown) && !/הפריסה/.test(x.shown));
t('ההודעה אחרי לחיצה אומרת את שני החצאים', x.toast === 'הרשומות גובו · קובץ אחד לא עלה', x.toast);

console.log('\n— הסדר —');
t('הרשומות נכתבות לפני שהקובץ עולה', /^getDb putDb upload putDb$/.test(o.log), o.log);
t('ובסוף הרשומה מצביעה על הקובץ', o.file && !!o.file.driveFileId);

console.log('\n— שינוי בזמן שהקובץ עולה —');
t('שם שהשתנה נשמר', u.a.files[0].name === 'שם חדש', u.a.files[0].name);
t('עריכה נשמרת', u.b.notes === 'נכתב בזמן ההעלאה', u.b.notes || 'נמחקה');
t('ומסמך שנמחק נשאר מחוק', u.c.deleted === 1, JSON.stringify(u.c).slice(0, 80));
t('שינוי ממכשיר אחר אינו מאפס טופס פתוח', y.came && y.text === 'באמצע הקלדה', y.text || 'הטופס התרוקן');

console.log('\n— מתי הגיבוי רץ —');
t('פתיחה עם קוד מגבה', n.docs === 1, String(n.docs));
t('לחיצה בזמן הרצה אינה אומרת "הושלם"', !s.early.includes('הסנכרון הושלם'), s.early.join(' | '));
t('ו"הושלם" כולל גם את מה שנשמר באמצע ההרצה', c.r.ok && c.files === 'aa-doc,bb-doc', c.files);
t('בקשה ראשונה שנפלה אינה עוצרת את הגיבוי', s.docs.includes('aa-doc'), s.g.log.join(' '));
t('תשובה שנעצרה באמצע אינה נועלת את הסנכרון', z.r && z.r.ok && !z.busy, JSON.stringify(z.r));

console.log('\n— מה ההודעה אומרת —');
t('סימן נסתר בסוף הכתובת אינו מפיל את הגשר', m.mark === 'ok', m.mark);
t('דף שגיאה של גוגל אינו "אין חיבור"', !/אין חיבור/.test(m.dead) && /דף שגיאה/.test(m.dead), m.dead);
t('וניתוק אמיתי הוא כן', /אין חיבור/.test(m.down), m.down);

console.log('\n— רק בטלפון הזה —');
t('לפני הסימון יש התראה, והיא אומרת מה אפשר לעשות', /heavy\.pdf/.test(h.before) && /רק בטלפון הזה/.test(h.before), h.before);
t('אחרי הסימון אין התראה ואין נקודה אדומה', h.after === '' && h.dot === 0 && h.r.ok && !h.r.failed.length, h.after);
t('הקובץ לא עלה, ונשאר במכשיר', h.none === 0 && h.kept);
t('ופרטי המסמך כן מגובים', !!h.rec && h.rec.files.length === 0);
t('עריכה ממכשיר אחר אינה מוחקת את הקובץ או את הסימון', h.merged.notes === 'משם' && h.merged.files.length === 1 && h.merged.files[0].localOnly === true, JSON.stringify(h.merged.files));
t('אפשר להחזיר אותו לגיבוי', h.back === 1, String(h.back));

console.log('\n— הורדה לקאש —');
t('הקובץ ירד למכשיר השני', l.blob);
t('בלי לשנות את חותמת המסמך', l.same);

t('אפס שגיאות', errs.length === 0, errs.slice(0, 3).join(' | '));
await browser.close();
all.forEach(r => r.g.close());
console.log(`\nסה״כ: ${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
