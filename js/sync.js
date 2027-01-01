/* sync.js — מיזוג וסנכרון. ported from Navigo: js/db.js:mergeSync ו-js/google.js:Sync.
   מה שונה בהתאמה:
     1. אין `shared settings` — `settings` אצלנו מקומי לחלוטין ולא מסתנכרן.
     2. `files[]` ממוזג לפי `driveFileId` ולא נדרס. אצל נאביגו ה-blob יושב
        על הרשומה ויש לו חריג בשורה אחת; אצלנו הוא בחנות נפרדת, והדריסה
        הייתה מנתקת מסמך מהקובץ ששוכב אצלו בדיסק.
     3. `DB.forSync` מרוקן שדות של סוג עם `syncFields:false` (DEC-13).
     4. התחבורה מוזרקת (`Sync.transport`), כדי שכל המחזור ייבדק בלי רשת. */
(function () {
  'use strict';

  var C = window.CONFIG, U = window.U, DB = window.DB, S = window.Settings, DT = window.DOC_TYPES;

  var STORES = ['entities', 'docs'];
  var DEBOUNCE_MS = 4000;

  var _syncing = false;
  var _timer = null;
  var _run = null;
  var _again = false;

  var Sync = {};

  Sync.STORES = STORES;
  Sync.DEBOUNCE_MS = DEBOUNCE_MS;

  /* התחבורה מסופקת ע"י drive.js. בלעדיה הכל עובד חוץ מ-run(). */
  Sync.transport = null;

  /* ---------- ייצוא ---------- */

  /* `blobId` הוא מזהה מקומי ונחתך כאן, בגבול. זה מה שהופך את כלל
     "אסור לו לחצות את המיזוג" לדבר שאי אפשר לשכוח בהמשך. */
  function stripLocal(doc) {
    var out = DB.forSync(doc);
    var copy = {};
    Object.keys(out).forEach(function (k) { copy[k] = out[k]; });
    copy.files = (out.files || []).map(function (f) {
      /* המסגרת נוסעת — שלושת המספרים. היא בחירה של המשתמש ולא ערך נגזר,
         ומכשיר שני שמציג את אותו מסמך במסגרת אחרת נראה כמו באג. `focusZ`
         ברירת מחדל 1 ולא 0, אחרת מסמך ישן היה חוזר בהגדלה אפס. */
      var out = {
        driveFileId: f.driveFileId || null, mime: f.mime,
        name: f.name, size: f.size,
        focusX: typeof f.focusX === 'number' ? f.focusX : 50,
        focusY: f.focusY || 0,
        focusZ: typeof f.focusZ === 'number' ? f.focusZ : 1
      };
      return linkMark(f, out);
    });
    return copy;
  }

  /* קובץ מקושר (DEC-47) הוא קובץ של אפליקציה אחרת. `src` אומר של מי,
     ו-`srcId` איזה מסמך שם. שניהם נוסעים: מכשיר שני חייב לדעת שאת הקובץ
     הזה מורידים מהמקור ולא מ-DocVault, ושאסור להעלות אותו שוב. */
  function linkMark(from, to) {
    if (from && from.src) { to.src = from.src; to.srcId = from.srcId || null; }
    return to;
  }

  Sync.exportDb = function () {
    return Promise.all([DB.all('entities'), DB.all('docs')]).then(function (r) {
      return {
        version: 1,
        exported: U.now(),
        entities: r[0],
        docs: r[1].map(stripLocal)
      };
    });
  };

  /* ---------- מיזוג ---------- */

  /* קובץ שהועלה מזוהה לפי driveFileId, וה-blobId המקומי שלו נשמר.
     קובץ מקומי שטרם עלה אינו קיים בצד המרוחק — ואסור שייעלם, אחרת
     סנכרון שרץ לפני ההעלאה מוחק את הקובץ מהמסמך. */
  function mergeFiles(localDoc, remoteDoc) {
    var byDrive = {};
    ((localDoc && localDoc.files) || []).forEach(function (f) {
      if (f.driveFileId) byDrive[f.driveFileId] = f;
    });

    var out = (remoteDoc.files || []).map(function (rf) {
      var lf = rf.driveFileId ? byDrive[rf.driveFileId] : null;
      return linkMark(rf, {
        blobId: lf ? lf.blobId : null,
        driveFileId: rf.driveFileId || null,
        mime: rf.mime, name: rf.name, size: rf.size,
        focusX: typeof rf.focusX === 'number' ? rf.focusX : 50,
        focusY: rf.focusY || 0,
        focusZ: typeof rf.focusZ === 'number' ? rf.focusZ : 1
      });
    });

    ((localDoc && localDoc.files) || []).forEach(function (f) {
      if (!f.driveFileId) out.push(f);
    });

    return out;
  }

  /* טהורה. מחזירה מה לכתוב ומה חסר בצד המרוחק, בלי לגעת ב-DB. */
  Sync.mergeRecords = function (store, remoteRecs, localRecs) {
    var writes = [], needUpload = false;
    var localMap = {};
    (localRecs || []).forEach(function (r) { localMap[r.id] = r; });
    var remoteIds = {};

    (remoteRecs || []).forEach(function (rr) {
      remoteIds[rr.id] = 1;
      var lr = localMap[rr.id];
      var rt = rr.updatedAt || 0, lt = (lr && lr.updatedAt) || 0;

      if (!lr || rt > lt) {
        var merged = {};
        Object.keys(rr).forEach(function (k) { merged[k] = rr[k]; });
        if (store === 'docs') merged.files = mergeFiles(lr, rr);
        writes.push(merged);
      } else if (lt > rt) {
        needUpload = true;
      }
      /* תיקו: המקומי מנצח בשקט ואין שדה שובר-תיקו. שני מכשירים שערכו
         את אותה רשומה באותה מילישנייה יישארו חלוקים עד העריכה הבאה. */
    });

    (localRecs || []).forEach(function (lr) {
      if (!remoteIds[lr.id]) needUpload = true;
    });

    return { writes: writes, needUpload: needUpload };
  };

  Sync.merge = function (remote) {
    if (!remote) return Promise.resolve({ needUpload: true, localChanged: false });

    var needUpload = false, localChanged = false;

    return STORES.reduce(function (chain, store) {
      return chain.then(function () {
        return DB.all(store).then(function (localRecs) {
          var r = Sync.mergeRecords(store, remote[store] || [], localRecs);
          if (r.needUpload) needUpload = true;
          if (!r.writes.length) return null;
          localChanged = true;
          return r.writes.reduce(function (c, rec) {
            return c.then(function () { return DB.put(store, rec); });
          }, Promise.resolve());
        });
      });
    }, Promise.resolve()).then(function () {
      return { needUpload: needUpload, localChanged: localChanged };
    });
  };

  /* ---------- תור ---------- */

  /* התור אינו מקור האמת — ה-DB המקומי הוא. כל הרצה מגלה מחדש מה חסר,
     ולכן סגירת האפליקציה לפני שהטיימר רץ דוחה את הדחיפה ולא מאבדת אותה.
     ported from Navigo: js/google.js:Sync.queue */
  Sync.queue = function () {
    clearTimeout(_timer);
    _timer = setTimeout(function () { Sync.run({ silent: true }); }, DEBOUNCE_MS);
  };

  Sync.pending = function () { return _timer != null; };

  Sync.cancelQueue = function () { clearTimeout(_timer); _timer = null; };

  Sync.busy = function () { return _syncing; };

  /* ---------- מחזור מלא ---------- */

  function emit(state, detail) {
    document.dispatchEvent(new CustomEvent('fv-sync', { detail: { state: state, info: detail } }));
  }

  Sync.ready = function () {
    return !!(Sync.transport && Sync.transport.connected && Sync.transport.connected());
  };

  /* ניסיון חוזר לתקלה שחולפת מעצמה. באייפון הבקשה הראשונה אחרי חזרה לאפליקציה
     נופלת לא פעם, וניסיון יחיד השאיר את הגיבוי עצור עד הפתיחה הבאה. */
  Sync.RETRY_MS = [1500, 5000];

  function attempt(what, fn) {
    var waits = Sync.RETRY_MS.slice();
    function go() {
      return Promise.resolve().then(fn).catch(function (e) {
        if (!waits.length || !(e && e.transient)) {
          throw new Error(what + ': ' + ((e && e.message) || String(e)));
        }
        return new Promise(function (r) { setTimeout(r, waits.shift()); }).then(go);
      });
    }
    return go();
  }

  function putDb() {
    return Sync.exportDb().then(function (db) {
      /* קובץ שעוד לא עלה אינו קיים עבור מכשיר אחר. בלי הסינון הוא היה נוחת
         שם כשורה ריקה שאי אפשר לפתוח, ונשאר כפול אחרי שהקובץ עולה. */
      db.docs.forEach(function (d) {
        d.files = (d.files || []).filter(function (f) { return f.driveFileId; });
      });
      return attempt('שמירת הרשומות', function () { return Sync.transport.putDb(db); });
    });
  }

  /* הסדר הוא העניין: **הרשומות קודם, הקבצים אחר כך.** הרשומות הן קילובייטים
     ומה שאי אפשר לשחזר; הקבצים איטיים, ואחד מהם עלול להיכשל. כשהסדר היה הפוך,
     קובץ אחד שלא עלה עצר את הגיבוי של הכול. */
  Sync.run = function (opts) {
    opts = opts || {};

    /* בלי המנעול הזה, שתי הרצות במקביל עושות קריאה וכתיבה בסדר משתנה
       ואחת דורסת את השנייה. נאביגו סימנה את זה כתקלה שכבר קרתה להם.
       מי שבא באמצע אינו נזרק: ההרצה הבאה נרשמת. ומי שלחץ בידיים מחכה לה
       ומקבל את התוצאה שלה, כי ההרצה שכבר רצה אולי קראה את המאגר לפני
       השינוי שבגללו הוא לחץ. */
    if (_syncing) {
      _again = true;
      if (opts.silent !== false) return Promise.resolve({ skipped: 'busy' });
      return _run.then(function () {
        Sync.cancelQueue();
        return Sync.run(opts);
      });
    }
    if (!Sync.ready()) return Promise.resolve({ skipped: 'not-connected' });

    _syncing = true;
    _again = false;
    _timer = null;
    emit('start');

    var T = Sync.transport;

    _run = attempt('קריאת הגיבוי', function () { return T.getDb(); })
      .then(function (remote) { return Sync.merge(remote).then(function (m) {
        return { remote: remote, m: m };
      }); })
      .then(function (ctx) {
        if (ctx.m.localChanged) changed();
        return (ctx.m.needUpload || !ctx.remote ? putDb() : Promise.resolve())
          .then(pushBlobs)
          .then(function (p) {
            return (p.sent ? putDb() : Promise.resolve()).then(function () {
              return S.set(C.K.lastSync, U.now());
            }).then(function () {
              return S.set(C.K.syncIssue, issue(p.failed));
            }).then(function () {
              emit(p.failed.length ? 'partial' : 'done', issue(p.failed));
              return { ok: true, localChanged: ctx.m.localChanged, failed: p.failed };
            });
          });
      })
      .then(function (r) {
        return pullBlobs().then(function (n) {
          if (n) changed();
          return r;
        });
      })
      .catch(function (e) {
        var msg = (e && e.message) || String(e);
        emit('error', msg);
        return S.set(C.K.syncIssue, msg).then(function () { return { error: msg }; });
      })
      .then(function (r) {
        _syncing = false;
        _run = null;
        if (_again) Sync.queue();
        return r;
      });
    return _run;
  };

  function changed() { document.dispatchEvent(new CustomEvent('fv-data')); }

  /* שם, משקל וסיבה. בלי המשקל אי אפשר להבחין בין קובץ כבד מדי לבין תקלה */
  function issue(failed) {
    if (!failed.length) return '';
    return U.count(failed.length, 'קובץ אחד לא עלה', 'קבצים לא עלו') + ' · ' +
      failed.map(function (f) { return f.name + ' (' + U.bytes(f.size) + ') — ' + f.error; }).join(' · ');
  }

  /* קבצים מקומיים שטרם עלו. מסמך מסוג שאינו שומר קבצים לא מגיע לכאן
     ממילא, כי אין לו files[]. כל קובץ לעצמו: מי שנכשל נרשם בשמו, והשאר
     ממשיכים. */
  function pushBlobs() {
    var T = Sync.transport;
    return DB.all('docs').then(function (docs) {
      var pending = [], out = { sent: 0, failed: [] };
      docs.forEach(function (d) {
        if (d.deleted) return;
        (d.files || []).forEach(function (f) {
          if (f.blobId && !f.driveFileId && !f.localOnly) pending.push({ docId: d.id, file: f });
        });
      });

      return pending.reduce(function (chain, item) {
        return chain.then(function () {
          return Promise.all([DB.blob(item.file.blobId), DB.get('docs', item.docId)]).then(function (r) {
            var rec = r[0];
            /* ההרצה יכולה להימשך דקות, והסימון "רק בטלפון" חל גם על מה שכבר בתור */
            var held = ((r[1] && r[1].files) || []).some(function (f) {
              return f.blobId === item.file.blobId && f.localOnly;
            });
            if (!rec || held) return null;
            return T.uploadBlob(item.docId, item.file.name, rec.mime, rec.data)
              .then(function (driveFileId) {
                out.sent++;
                /* חותמת חדשה, כדי שהמכשיר השני ילמד את ה-driveFileId */
                return DB.patchFile(item.docId, 'blobId', item.file.blobId,
                  { driveFileId: driveFileId }, { touch: true });
              });
          }).catch(function (e) {
            out.failed.push({ docId: item.docId, name: item.file.name, size: item.file.size,
              error: (e && e.message) || String(e) });
          });
        });
      }, Promise.resolve()).then(function () { return out; });
    });
  }

  /* קבצים שקיימים בדרייב ואין לנו מקומית — מורדים לקאש כדי שיהיו אופליין.
     אחרון בתור, ונעצר כשמשהו חדש מחכה לגיבוי: קאש יכול לחכות, שינוי לא. */
  function pullBlobs() {
    var T = Sync.transport;
    return DB.all('docs').then(function (docs) {
      var missing = [], n = 0;
      docs.forEach(function (d) {
        if (d.deleted) return;
        (d.files || []).forEach(function (f) {
          if (!f.blobId && f.driveFileId) missing.push({ docId: d.id, file: f });
        });
      });
      return missing.reduce(function (chain, item) {
        return chain.then(function () {
          if (_again) return null;
          /* קובץ מקושר יורד מהמקור שלו. תחבורה שאינה יודעת לקרוא מקורות
             (OAuth) משאירה אותו בלי blob, והמסך מוריד אותו כשיש גשר. */
          var f = item.file;
          var get = f.src
            ? (T.linkDownload ? T.linkDownload(f.src, f.driveFileId) : Promise.reject(new Error('no-link')))
            : T.downloadBlob(f.driveFileId);
          return get.then(function (blob) {
            var id = U.id();
            /* בלי חותמת: `blobId` הוא עניין של המכשיר הזה בלבד, וחותמת חדשה
               הייתה גוברת על עריכה אמיתית שנעשתה במכשיר אחר. */
            return DB.patchFile(item.docId, 'driveFileId', f.driveFileId, { blobId: id },
              { blob: { id: id, docId: item.docId, data: blob, mime: f.mime, size: blob.size } })
              .then(function (hit) { if (hit) n++; });
          }).catch(function () { return null; });
        });
      }, Promise.resolve()).then(function () { return n; });
    });
  }

  window.Sync = Sync;
})();
