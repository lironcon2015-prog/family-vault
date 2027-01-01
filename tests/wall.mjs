/* הקיר — DEC-55, SPEC §19. ברירת המחדל: מסך הבית, מסך הישות והצילומים. */
import { chromium } from 'playwright';
import { readFileSync } from 'fs';
import { unfold } from './ui.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8777/index.html';
const ROOT = process.env.ROOT || new URL('..', import.meta.url).pathname;
let pass = 0, fail = 0;
const t = (n, c, x) => { c ? (pass++, console.log('  PASS  ' + n)) : (fail++, console.log('  FAIL  ' + n + (x != null ? ' :: ' + x : ''))); };

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const errs = [];

async function seeded(opts = {}, rows = 'two') {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'he-IL',
    permissions: ['clipboard-read', 'clipboard-write'], ...opts
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(BASE);
  await p.waitForSelector('.scr-title');
  /* שתי השורות נבדקות במפורש. שורה אחת, ברירת המחדל, נבדקת בסוף */
  if (rows) await p.evaluate(r => window.Settings.set(window.CONFIG.K.wallRows, r), rows);
  await p.evaluate(async () => {
    const DB = window.DB;
    const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const f = (key, label, kind, value) => ({ key, label, kind, value, verified: true });
    const ents = [['p1', 'person', 'נועם'], ['p2', 'person', 'תמר'], ['p3', 'person', 'איתן'],
      ['p4', 'person', 'גיל'], ['p5', 'person', 'שירה'], ['v1', 'vehicle', 'מאזדה'],
      ['v2', 'vehicle', 'סובארו'], ['h1', 'home', 'ירושלים'], ['h2', 'home', 'הדירה']];
    for (let i = 0; i < ents.length; i++) {
      await DB.saveEntity({ id: ents[i][0], type: ents[i][1], name: ents[i][2], color: '#4B6B7A', sortOrder: (i + 1) * 1000 });
    }
    const c = document.createElement('canvas'); c.width = 900; c.height = 570;
    const x = c.getContext('2d'); x.fillStyle = '#dfe9f5'; x.fillRect(0, 0, 900, 570);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .8));
    let n = 0;
    const doc = (id, entityId, typeKey, title, fields, expiryDate, file, more) => {
      const files = file ? [{ blobId: 'b-' + id, driveFileId: null, mime: 'image/jpeg', name: id + '.jpg', size: blob.size }] : [];
      return DB.saveDoc({ id, entityId, typeKey, title, fields, expiryDate, issueDate: null, files,
        source: 'upload', notes: '', sortOrder: ++n * 1000, supersededBy: null, deleted: 0, ...more },
      file ? [{ id: 'b-' + id, docId: id, data: blob, mime: 'image/jpeg', size: blob.size }] : []);
    };
    await doc('d-id', 'p1', 'id_card', 'תעודת זהות',
      [f('idNumber', 'מספר תעודת זהות', 'id', '123456782'), f('fullName', 'שם מלא', 'text', 'נועם ישראלי')], day(900), true);
    await doc('d-ref', 'p1', 'generic', 'מסמך כללי · הפניה',
      [f('title', 'כותרת', 'text', 'הפניה'), f('reference', 'מספר אסמכתא', 'text', '400 118 273')], null, true);
    await doc('d-pic', 'p1', 'generic', 'מסמך כללי · צילום', [f('title', 'כותרת', 'text', 'צילום')], null, true);
    await doc('d-nofile', 'p2', 'id_card', 'תעודת זהות', [f('idNumber', 'מספר תעודת זהות', 'id', '234567891')], null, false);
    await doc('d-past', 'v2', 'vehicle_insurance', 'ביטוח מקיף',
      [f('policyNumber', 'מספר פוליסה', 'policy', '7712049'), f('insurer', 'חברת ביטוח', 'text', 'הראל')], day(-1), true);
    await doc('d-soon', 'v2', 'vehicle_license', 'רישיון רכב', [f('plate', 'מספר רישוי', 'plate', '8765432')], day(20), true);
    await doc('d-old', 'v2', 'vehicle_insurance', 'ביטוח ישן',
      [f('policyNumber', 'מספר פוליסה', 'policy', '1112049')], day(-400), false, { supersededBy: 'd-past' });
    location.hash = '#/entities';
    await window.App.render();
  });
  await p.waitForSelector('.st');
  await p.evaluate(() => Promise.all([...document.querySelectorAll('.st img')].map(i => i.decode())));
  return p;
}
const wait = (p, ms = 480) => p.waitForTimeout(ms);
const photoMap = p => p.evaluate(() => Object.fromEntries(
  [...document.querySelectorAll('.st')].map(s => [s.dataset.id, s.querySelector('img').getAttribute('src')])));

const p = await seeded();

console.log('\n— הקיר הסגור —');
const closed = await p.evaluate(() => ({
  rows: [...document.querySelectorAll('.wrow')].map(r => [...r.querySelectorAll('.st-f')].map(x => x.textContent).join(',')),
  loaded: [...document.querySelectorAll('.st img')].every(i => i.naturalWidth > 0),
  srcs: new Set([...document.querySelectorAll('.st img')].map(i => i.getAttribute('src'))).size,
  narrow: Math.min(...[...document.querySelectorAll('.st')].map(s => s.getBoundingClientRect().width)),
  bottom: document.querySelector('.wall-foot').getBoundingClientRect().bottom,
  nav: document.querySelector('.nav').getBoundingClientRect().top,
  scroll: document.documentElement.scrollHeight - innerHeight
}));
t('אנשים בשורה העליונה, רכבים ובתים בתחתונה',
  closed.rows.join('|') === 'נועם,תמר,איתן,גיל,שירה|מאזדה,סובארו,ירושלים,הדירה', closed.rows.join('|'));
t('כל הצילומים נטענו', closed.loaded);
t('ולכל אחד מהתשעה צילום משלו', closed.srcs === 9, closed.srcs);
t('כל רצועה רחבה מספיק לאצבע', closed.narrow >= 44, closed.narrow);
t('הקיר כולו על המסך, בלי גלילה ובלי להיחתך בסרגל', closed.scroll <= 0 && closed.bottom <= closed.nav + 1, JSON.stringify(closed));
t('יש כותרת לקורא מסך', (await p.textContent('h1.scr-title')) === 'התיק המשפחתי');
t('רצועה עם מסמך שפג אומרת את זה גם במילים',
  (await p.getAttribute('.st[data-id="v2"]', 'aria-label')) === 'סובארו, שני מסמכים, יש מסמך שפג');
t('ורק היא מסומנת', (await p.locator('.st-dot').count()) === 1);
t('הלשונית סופרת מה לטיפול', (await p.textContent('.nav-i[data-hash="#/expiries"]')) === '2 לטיפול');
t('העוזר נגיש מהקיר', await p.isVisible('[aria-label="עוזר"]'));
await p.click('.add-ent');
t('והוספה של אדם, רכב או בית', await p.isVisible('#e-name'));
await p.keyboard.press('Escape');
await p.waitForSelector('.backdrop', { state: 'detached' });

console.log('\n— רצועה פתוחה —');
await p.click('.st[data-id="p1"]');
await wait(p);
t('נגיעה ראשונה פותחת ולא עוזבת את הקיר', (await p.evaluate(() => location.hash)) === '#/entities');
t('השורה השנייה מפנה מקום', !(await p.isVisible('.st[data-id="v1"]')));
t('והרצועה היא רוב הרוחב', (await p.locator('.st.on').boundingBox()).width > 390 * .6);
t('ברשימה רק מסמכים שיש להם מספר', (await p.locator('.wall-open .row').count()) === 2);
t('הכפתור למסמכים צמוד לצילום, מעל המספרים', await p.evaluate(() => {
  const y = s => document.querySelector(s).getBoundingClientRect();
  return y('.wall-docs').top >= y('.wall').bottom && y('.wall-docs').bottom <= y('.wall-open .row').top && y('.wall-docs').height >= 44;
}));
t('ואומר כמה יש', (await p.textContent('.wall-docs')) === 'לכל 3 המסמכים', await p.textContent('.wall-docs'));
t('מספר רגיש ממוסך', /••/.test(await p.textContent('.wall-open .row >> nth=0')));
await p.click('.wall-open .row >> nth=0');
t('ונגיעה מעתיקה אותו במלואו', (await p.evaluate(() => navigator.clipboard.readText())).replace(/\D/g, '') === '123456782');
await p.click('.st[data-id="p2"]');
await wait(p);
t('נגיעה ברצועה צרה עוברת אליה', (await p.getAttribute('.st.on', 'data-id')) === 'p2');
const sw = await p.locator('.st.on').boundingBox();
await p.mouse.move(sw.x + sw.width / 2, sw.y + 100);
await p.mouse.down();
for (let i = 1; i <= 8; i++) await p.mouse.move(sw.x + sw.width / 2 + i * 18, sw.y + 100);
await p.mouse.up();
await wait(p);
t('החלקה עוברת לשכן, בלי להיכנס אליו', (await p.getAttribute('.st.on', 'data-id')) === 'p3' &&
  (await p.evaluate(() => location.hash)) === '#/entities', await p.getAttribute('.st.on', 'data-id'));
t('בלי מסמכים הכפתור מציע להוסיף', (await p.textContent('.wall-docs')) === 'הוספת מסמך');
await p.click('.wall-docs');
t('ופותח את ההוספה', await p.isVisible('.routes'));
await p.keyboard.press('Escape');
await p.waitForFunction(() => !document.querySelector('.routes'));
await p.click('.wall-all');
await wait(p);
t('"לכל הקיר" מחזיר את שתי השורות', (await p.locator('.st.on').count()) === 0 && await p.isVisible('.st[data-id="v1"]'));
await p.click('.st[data-id="p1"]');
await p.keyboard.press('Escape');
t('וגם Escape, והפוקוס חוזר לרצועה', await p.evaluate(() =>
  !document.querySelector('.st.on') && document.activeElement.dataset.id === 'p1'));

console.log('\n— מסך הישות —');
await p.click('.st[data-id="p1"]');
await wait(p);
await p.click('.wall-docs');
await p.waitForSelector('.scr-ent');
await wait(p, 650);
t('נגיעה שנייה נכנסת לישות', (await p.evaluate(() => location.hash)) === '#/entity/p1');
t('והמסך היוצא נוקה', (await p.locator('.wall-ghost').count()) === 0);
t('הצילום הוא אותו צילום', (await p.getAttribute('.ent-bg img', 'src')) === (await p.evaluate(() => window.Wall.photoOf(window.Screens.state.byId.p1).src)));
t('הכותרת אומרת כמה מסמכים', (await p.textContent('.ent-t p')) === '3 מסמכים');
t('"מסמך כללי" ירד מהכותרות', (await p.$$eval('.dc .card-t', e => e.map(x => x.textContent).join('|'))) === 'תעודת זהות|הפניה|צילום');
t('תאריך מופיע רק כשיש', (await p.locator('.dc-tx small').count()) === 1);
await p.waitForSelector('.dc:nth-child(3) .th img');
t('כל מסמך מראה את הצילום שלו, חד גם כשהוא נפתח',
  (await p.evaluate(() => document.querySelector('.dc .th img').naturalWidth)) >= 640);
await p.click('.dc[data-id="d-id"] .dh');
await wait(p, 600);
t('נגיעה פותחת את המסמך במקום', (await p.evaluate(() => location.hash)) === '#/entity/p1' && await p.isVisible('.dc.on .row'));
t('עם כל השדות והתוקף', (await p.locator('.dc.on .row').count()) === 3);
await p.click('.dc[data-id="d-ref"] .dh');
await wait(p, 600);
t('רק מסמך אחד פתוח', (await p.locator('.dc.on').count()) === 1 && (await p.getAttribute('.dc.on', 'data-id')) === 'd-ref');
t('מה שסגור אינו נגיש לפוקוס', await p.evaluate(() => [...document.querySelectorAll('.dc:not(.on) .dr')].every(d => d.hasAttribute('inert'))));
await p.evaluate(() => document.dispatchEvent(new CustomEvent('fv-data')));
await wait(p, 250);
t('סנכרון באמצע אינו סוגר אותו', (await p.getAttribute('.dc.on', 'data-id')) === 'd-ref');
await p.click('.dc.on .dact:has-text("הגדלה")');
await p.waitForSelector('.viewer');
t('הגדלה פותחת את הצופה', true);
await p.evaluate(() => window.UI.closeSheets());
await p.waitForSelector('.backdrop', { state: 'detached' });
await p.click('.dc.on .dact:has-text("שיתוף")');
t('שיתוף פותח את גיליון השיתוף', await p.isVisible('.sheet'));
await p.evaluate(() => window.UI.closeSheets());
await p.waitForSelector('.backdrop', { state: 'detached' });
await p.click('.dc.on .dact:has-text("כל הפרטים")');
await p.waitForSelector('.doc-head');
t('ו"כל הפרטים ועריכה" מוביל למסך המסמך', (await p.evaluate(() => location.hash)) === '#/doc/d-ref');
t('כפתורי המשנה שבו לא נעלמים', (await p.locator('.scr .btn.ghost').count()) >= 2, await p.locator('.scr .btn.ghost').count());
await p.click('[aria-label="חזרה"]');
await p.waitForSelector('.scr-ent');
t('חזרה מוצאת את המסמך פתוח', (await p.getAttribute('.dc.on', 'data-id')) === 'd-ref');
await p.click('[aria-label="חזרה"]');
await p.waitForSelector('.scr-wall');
await wait(p);
t('ואז את הרצועה פתוחה', (await p.getAttribute('.st.on', 'data-id')) === 'p1');
await p.click('.nav-i[data-hash="#/entities"]');
await wait(p, 200);
t('והלשונית "הקיר" מחזירה את הקיר כולו', (await p.locator('.st.on').count()) === 0);

const go = async h => { await p.evaluate(x => { location.hash = x; }, h); await p.waitForSelector('.scr-ent'); await wait(p, 200); };
await go('#/entity/p2');
t('מסמך בלי קובץ מציג את המספר, ממוסך', /••/.test(await p.textContent('.dc.nf .dc-no')));
await go('#/entity/v2');
t('ישות עם מסמכים שפגו אומרת כמה לטיפול', (await p.textContent('.ent-t p')) === 'שני מסמכים, שניים לטיפול');
await p.click('.dc[data-id="d-past"] .dh');
await wait(p);
t('במסמך שפג הפעולה הראשונה היא להעלות חדש', /חדש/.test(await p.textContent('.dc.on .dact >> nth=0')));
const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.dc.on .dact >> nth=0')]);
t('והיא יודעת של מי ומאיזה סוג', !!fc && (await p.evaluate(() => window.App.pendingVersionOf.id)) === 'd-past');
await p.click('.fold');
t('גרסה קודמת נשארת בהישג יד', await p.isVisible('.old-fold >> text=ביטוח ישן'));
await go('#/entity/h1');
await p.click('.ent-empty .btn');
await p.waitForSelector('.routes');
t('ישות ריקה מציעה להוסיף, ואליה', (await p.evaluate(() => window.App.pendingEntityId)) === 'h1');
await p.evaluate(() => window.UI.closeSheets());
await p.waitForSelector('.backdrop', { state: 'detached' });

console.log('\n— סדר וצילומים —');
await p.evaluate(() => { location.hash = '#/entities'; });
await p.waitForSelector('.scr-wall');
await wait(p, 450);
if (await p.locator('.wall-all').count()) await p.click('.wall-all');
await wait(p);
const before = await photoMap(p);
const drag = async (from, to) => {
  const a = await p.locator(from).boundingBox(), b = await p.locator(to).boundingBox();
  await p.mouse.move(a.x + a.width / 2, a.y + 80);
  await p.mouse.down();
  await wait(p, 420);
  await p.mouse.move(b.x + b.width / 2 - 20, b.y + 80, { steps: 8 });
  await wait(p, 200);
  await p.mouse.up();
  await wait(p, 500);
};
await drag('.st[data-id="p1"]', '.st[data-id="p3"]');
const order = await p.evaluate(async () => (await window.DB.listEntities()).filter(e => e.type === 'person').map(e => e.id).join());
t('לחיצה ארוכה וגרירה משנות סדר', /^p2,p3,p1/.test(order), order);
t('וההרפיה אינה פותחת רצועה', (await p.locator('.st.on').count()) === 0);
await p.reload();
await p.waitForSelector('.st');
const after = await photoMap(p);
t('הצילום הולך עם האדם ולא עם המקום', Object.keys(before).every(k => before[k] === after[k]), JSON.stringify(after));
await p.evaluate(() => window.Screens.entitySheet(window.Screens.state.byId.p2));
await p.waitForSelector('.ph.on');
t('בעריכה מסומן הצילום הנוכחי', before.p2 === await p.getAttribute('.ph.on img', 'src'));
await p.click('.ph >> nth=3');
await p.click('.sheet-actions .btn >> nth=0');
await p.waitForSelector('.backdrop', { state: 'detached' });
await wait(p, 200);
t('ובחירה של אחר נשמרת', /person-4/.test((await photoMap(p)).p2));
t('האווטאר והצבע שעל הרשומה לא נמחקו', (await p.evaluate(async () => (await window.DB.get('entities', 'p2')).color)) === '#4B6B7A');
const beforeDel = await photoMap(p);
await p.evaluate(() => window.Screens.entitySheet(window.Screens.state.byId.p3));
await p.click('.sheet .btn.danger');
await p.click('.sheet-actions .btn.danger:not(.ghost)');
await p.waitForSelector('.st[data-id="p3"]', { state: 'detached' });
const afterDel = await photoMap(p);
t('מחיקה של אחד אינה מחליפה צילום לאחרים', Object.keys(afterDel).every(k => afterDel[k] === beforeDel[k]), JSON.stringify(afterDel));
await p.evaluate(() => { location.hash = '#/entity/p1'; });
await p.waitForSelector('.dc');
await wait(p, 200);
await p.evaluate(() => document.querySelector('.dc.on .dh')?.click());
await wait(p, 550);
await p.evaluate(() => scrollTo(0, 0));
await wait(p, 100);
const firstDoc = await p.getAttribute('.dc >> nth=0', 'data-id');
const A = await p.locator('.dc >> nth=0').boundingBox(), B = await p.locator('.dc >> nth=1').boundingBox();
await p.mouse.move(A.x + 300, A.y + 30);
await p.mouse.down();
await wait(p, 420);
await p.mouse.move(B.x + 300, B.y + 60, { steps: 8 });
await wait(p, 200);
await p.mouse.up();
await wait(p, 500);
t('גם מסמכים מסודרים בגרירה, ואינם נפתחים', (await p.getAttribute('.dc >> nth=1', 'data-id')) === firstDoc &&
  (await p.locator('.dc.on').count()) === 0);

console.log('\n— רוחבים —');
for (const [w, h] of [[320, 568], [360, 740], [430, 932], [768, 1024], [844, 390]]) {
  await p.setViewportSize({ width: w, height: h });
  for (const hash of ['#/entities', '#/entity/p1', '#/entity/v2']) {
    await p.evaluate(async x => { location.hash = x; await window.App.render(); }, hash);
    await wait(p, 550);
    const r = await p.evaluate(() => ({
      over: document.documentElement.scrollWidth - innerWidth,
      cut: [...document.querySelectorAll('.wrow:not(.vert) .st-f')].filter(x => x.scrollWidth > x.clientWidth).length
    }));
    if (r.over > 0 || r.cut) t(`${w} ${hash}`, false, JSON.stringify(r));
  }
  t(`${w}×${h}: אין גלישה ואין שם חתוך`, true);
}
await p.context().close();

console.log('\n— תנועה מרוסנת —');
const q = await seeded({ reducedMotion: 'reduce' });
await q.click('.st[data-id="p1"]');
await q.click('.st.on');
await q.waitForSelector('.scr-ent');
t('המעבר מיידי, בלי שכבה יוצאת', (await q.locator('.wall-ghost').count()) === 0);
await q.click('.dc .dh >> nth=0');
await wait(q, 60);
t('והמסמך פתוח מיד', (await q.locator('.dc.on .dh').boundingBox()).height > 200);

console.log('\n— משפחות אחרות —');
const many = await q.evaluate(async () => {
  for (let i = 0; i < 3; i++) await window.DB.saveEntity({ id: 'x' + i, type: 'person', name: 'אלכסנדרה', color: '#4B6B7A', sortOrder: 9e5 + i });
  location.hash = '#/entities';
  await window.App.render();
  const n = {};
  document.querySelectorAll('.wrow:first-child img').forEach(i => { n[i.src] = (n[i.src] || 0) + 1; });
  return { vert: document.querySelector('.wrow').classList.contains('vert'), most: Math.max(...Object.values(n)) };
});
t('כשיש יותר אנשים מצילומים הם חוזרים באופן שווה', many.most === 2, many.most);
t('ושם שאינו נכנס לרוחב נכתב לאורך', many.vert === true);
const one = await q.evaluate(async () => {
  for (const e of await window.DB.listEntities()) if (e.id !== 'v1') await window.DB.deleteEntity(e.id);
  await window.App.render();
  return { rows: document.querySelectorAll('.wrow').length, h: document.querySelector('.wrow').getBoundingClientRect().height };
});
t('ישות אחת ממלאת את כל הקיר', one.rows === 1 && one.h > 600, JSON.stringify(one));

console.log('\n— שורה אחת —');
const o = await seeded({}, null);
const oneRow = () => o.evaluate(() => {
  const r = s => document.querySelector(s).getBoundingClientRect();
  const st = [...document.querySelectorAll('.st')];
  return {
    rows: document.querySelectorAll('.wrow').length, n: st.map(x => x.dataset.id).join(),
    vert: document.querySelector('.wrow').classList.contains('vert'),
    narrow: Math.min(...st.map(x => x.getBoundingClientRect().width)),
    cut: st.filter(x => x.querySelector('.st-v').getBoundingClientRect().top < x.getBoundingClientRect().top).length,
    foot: r('.wall-foot').bottom, nav: r('.nav').top, h: r('.wrow').height,
    over: document.documentElement.scrollWidth - innerWidth, scroll: document.documentElement.scrollHeight - innerHeight
  };
});
const o1 = await oneRow();
t('ברירת המחדל: כל התשעה בשורה אחת', o1.rows === 1 && o1.n === 'p1,p2,p3,p4,p5,v1,v2,h1,h2', JSON.stringify(o1));
t('השמות לאורך, ואף אחד אינו חתוך', o1.vert && o1.cut === 0);
t('הרצועות לכל גובה הקיר, בלי גלילה', o1.h > 600 && o1.scroll <= 0 && o1.over <= 0 && o1.foot <= o1.nav + 1, JSON.stringify(o1));
await o.click('.st[data-id="v2"]');
await wait(o);
const wide = (await o.locator('.st.on').boundingBox()).width;
t('רצועה פתוחה היא יותר ממחצית הרוחב', wide > 195, wide);
t('והשם הגדול נכנס בה', await o.evaluate(() => { const b = document.querySelector('.st.on .st-b'); return b.scrollWidth <= b.clientWidth; }));
t('והמספרים מתחתיה', (await o.locator('.wall-open .row').count()) === 2);
await o.click('.st[data-id="p5"]');
await wait(o);
t('מכאן עוברים גם בין רכב לאדם', (await o.getAttribute('.st.on', 'data-id')) === 'p5');
const pb = await o.locator('.st.on').boundingBox();
await o.mouse.move(pb.x + 60, pb.y + 100);
await o.mouse.down();
for (let i = 1; i <= 8; i++) await o.mouse.move(pb.x + 60 + i * 18, pb.y + 100);
await o.mouse.up();
await wait(o);
t('וגם בהחלקה', (await o.getAttribute('.st.on', 'data-id')) === 'v1', await o.getAttribute('.st.on', 'data-id'));
await o.click('.st.on');
await o.waitForSelector('.scr-ent');
await wait(o, 600);
await o.click('.ent-back');
await o.waitForSelector('.scr-wall');
await wait(o);
t('כניסה וחזרה מוצאות את הרצועה פתוחה', (await o.getAttribute('.st.on', 'data-id')) === 'v1');
await o.click('.wall-all');
await wait(o);
const oBefore = await photoMap(o);
const g1 = await o.locator('.st[data-id="p1"]').boundingBox(), g2 = await o.locator('.st[data-id="p2"]').boundingBox();
await o.mouse.move(g1.x + g1.width / 2, 200);
await o.mouse.down();
await wait(o, 420);
await o.mouse.move(g2.x + 6, 200, { steps: 8 });
await wait(o, 200);
await o.mouse.up();
await wait(o, 500);
const o2 = await oneRow(), oAfter = await photoMap(o);
t('גרירה משנה סדר', o2.n.startsWith('p2,p1,p3'), o2.n);
t('והצילומים נשארים עם בעליהם', Object.keys(oBefore).every(k => oBefore[k] === oAfter[k]));
await o.setViewportSize({ width: 320, height: 568 });
await wait(o);
const o3 = await oneRow();
t('320: אין גלישה ואין שם חתוך', o3.over <= 0 && o3.cut === 0, JSON.stringify(o3));
await o.setViewportSize({ width: 390, height: 844 });
await o.evaluate(() => { location.hash = '#/settings'; });
await o.waitForSelector('.sect-t');
await unfold(o);
t('בהגדרות מסומנת שורה אחת', (await o.getAttribute('.seg-b:has-text("שורה אחת")', 'aria-pressed')) === 'true');
await o.click('.seg-b:has-text("שתי שורות")');
await wait(o, 150);
await o.reload();
await o.evaluate(() => { location.hash = '#/entities'; });
await o.waitForSelector('.st');
t('והבחירה בשתיים נשמרת', (await o.locator('.wrow').count()) === 2);
await o.context().close();

console.log('\n— סדר השדות —');
{
  const r = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'he-IL', hasTouch: true, reducedMotion: 'reduce' });
  r.on('pageerror', e => errs.push(e.message));
  await r.goto(BASE);
  await r.waitForSelector('.scr-title');
  await r.evaluate(async () => {
    const f = (key, label, kind, value) => ({ key, label, kind, value, verified: true });
    await window.DB.saveEntity({ id: 'x', type: 'person', name: 'נועם', color: '#4B6B7A', sortOrder: 1 });
    const lic = (id, no) => window.DB.saveDoc({ id, entityId: 'x', typeKey: 'driving_license', title: 'רישיון ' + id, files: [], notes: '', expiryDate: '2040-01-01', deleted: 0,
      fields: [f('idNumber', 'מספר תעודת זהות', 'id', '123456782'), f('licenseNumber', 'מספר רישיון', 'text', no), f('classes', 'דרגות', 'text', 'B')] }, []);
    await lic('l1', '4183920'); await lic('l2', '');
    await window.App.render();
  });
  const strip = async () => {
    await r.evaluate(() => { location.hash = '#/entities'; return window.App.render(); });
    if (!await r.locator('.wall-open').count()) await r.click('.st');
    await r.waitForSelector('.wall-open');
    return r.$$eval('.wall-open .row-v', x => x.map(y => y.textContent));
  };
  let v = await strip();
  t('ברישיון נהיגה מוצג מספר הרישיון, ולא תעודת הזהות', v.length === 1 && v[0].includes('4183920'), v.join());
  const band = await r.evaluate(async () => { location.hash = '#/entity/x'; await window.App.render(); return [...document.querySelectorAll('.dc-no')].map(x => x.textContent); });
  t('וגם בעמוד הישות', band.some(x => x.includes('4183920')) && !band.some(x => x.includes('6782')), band.join());

  const openSheet = async () => { await r.evaluate(() => { location.hash = '#/doc/l1'; }); await r.click('#doc-order'); await r.waitForTimeout(250); };
  const keys = () => r.$$eval('.forder-i', x => x.map(y => y.dataset.key).join());
  await openSheet();
  t('הרשימה נפתחת כשמה שמוצג היום ראשון', await keys() === 'licenseNumber,idNumber,classes', await keys());
  t('מספר רגיש ממוסך גם כאן', /••/.test(await r.textContent('.forder-i[data-key="idNumber"]')));
  const from = await r.locator('.forder-i[data-key="classes"]').boundingBox(), top = await r.locator('.forder-i').first().boundingBox();
  await r.mouse.move(from.x + 150, from.y + 20); await r.mouse.down(); await r.waitForTimeout(450);
  await r.mouse.move(from.x + 150, top.y + 30, { steps: 6 }); await r.mouse.move(from.x + 150, top.y + 4, { steps: 4 });
  await r.waitForTimeout(80); await r.mouse.up(); await r.waitForTimeout(300);
  t('גרירה מעלה שדה לראש', (await keys()).startsWith('classes,'), await keys());
  await r.click('.sheet .btn:has-text("שמירה")');
  await r.waitForFunction(() => !document.querySelector('.sheet'));
  t('מסך המסמך מציג לפי הסדר', (await r.textContent('.rows .row-l >> nth=0')) === 'דרגות');
  await r.reload(); await r.waitForSelector('.scr');
  v = await strip();
  t('הקיר מציג את מה שנבחר, בכל המסמכים מהסוג, גם אחרי רענון', v.length === 2 && v.every(x => x.trim() === 'B'), v.join());
  await openSheet();
  await r.click('.sheet .btn:has-text("חזרה לסדר הרגיל")');
  await r.waitForFunction(() => !document.querySelector('.sheet'));
  v = await strip();
  t('ואפשר לחזור לסדר הרגיל', v.length === 1 && v[0].includes('4183920'), v.join());
  await r.close();
}

console.log('\n— מעבר מעיצוב קודם —');
const moved = await q.evaluate(async () => {
  await window.DB.setSetting('skin', 'cards');
  await window.Settings.load();
  return document.documentElement.getAttribute('data-skin');
});
t('מי שבחר עיצוב לפני הקיר מתחיל מהקיר', moved === 'wall', moved);
await q.evaluate(() => window.Settings.set(window.CONFIG.K.skin, 'base').then(() => window.App.render()));
t('והעיצוב הקודם עדיין עובד', await q.isVisible('.egroup.board .atile'));

const sw2 = readFileSync(ROOT + '/sw.js', 'utf8');
const missing = await q.evaluate(src => window.CONFIG.PHOTOS.map(x => x.src).filter(s => !src.includes("'./" + s + "'")), sw2);
t('כל הצילומים ברשימת האופליין', missing.length === 0, missing.join());
t('אפס שגיאות', errs.length === 0, errs.slice(0, 3).join(' | '));

await browser.close();
console.log(`\nסה״כ: ${pass} עברו, ${fail} נכשלו`);
process.exit(fail ? 1 : 0);
