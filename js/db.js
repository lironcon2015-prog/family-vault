/* db.js — IndexedDB. SPEC §2, §3. */
(function () {
  'use strict';

  var C = window.CONFIG, U = window.U;
  var dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var req = indexedDB.open(C.DB_NAME, C.DB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('entities')) {
          var en = db.createObjectStore('entities', { keyPath: 'id' });
          en.createIndex('by_updatedAt', 'updatedAt');
          en.createIndex('by_sortOrder', 'sortOrder');
        }
        if (!db.objectStoreNames.contains('docs')) {
          var d = db.createObjectStore('docs', { keyPath: 'id' });
          d.createIndex('by_entityId', 'entityId');
          d.createIndex('by_typeKey', 'typeKey');
          d.createIndex('by_updatedAt', 'updatedAt');
          d.createIndex('by_expiryDate', 'expiryDate');
        }
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs', { keyPath: 'id' })
            .createIndex('by_docId', 'docId');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      req.onsuccess = function () { res(req.result); };
      req.onerror = function () { rej(req.error); };
    });
    return dbp;
  }

  function tx(stores, mode) {
    return open().then(function (db) { return db.transaction(stores, mode); });
  }

  function wrap(req) {
    return new Promise(function (res, rej) {
      req.onsuccess = function () { res(req.result); };
      req.onerror = function () { rej(req.error); };
    });
  }

  function done(t) {
    return new Promise(function (res, rej) {
      t.oncomplete = function () { res(); };
      t.onabort = t.onerror = function () { rej(t.error); };
    });
  }

  var DB = {};

  DB.open = open;

  /* וו כתיבה. db.js אינו מכיר את הסנכרון — app.js מחבר אותו. כך שום מסלול
     כתיבה לא יכול לשכוח לדחוף לתור, ושכבת האחסון נשארת בורה. */
  DB.onWrite = null;
  function wrote(x) { if (DB.onWrite) { try { DB.onWrite(); } catch (e) { /* לא חוסם */ } } return x; }

  DB.get = function (store, key) {
    return tx([store], 'readonly').then(function (t) {
      return wrap(t.objectStore(store).get(key));
    });
  };

  DB.all = function (store) {
    return tx([store], 'readonly').then(function (t) {
      return wrap(t.objectStore(store).getAll());
    });
  };

  DB.put = function (store, rec) {
    return tx([store], 'readwrite').then(function (t) {
      t.objectStore(store).put(rec);
      return done(t).then(function () { return rec; });
    });
  };

  /* ---------- ישויות ---------- */

  DB.listEntities = function () {
    return DB.all('entities').then(function (rows) {
      return rows.filter(function (r) { return !r.deleted; })
        .sort(function (a, b) { return (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name, 'he'); });
    });
  };

  DB.saveEntity = function (e) {
    e.updatedAt = U.now();
    if (e.deleted == null) e.deleted = 0;
    if (e.sortOrder == null) e.sortOrder = Date.now();
    return DB.put('entities', e).then(wrote);
  };

  /* מחיקת ישות מוחקת רכות את מסמכיה — מסמך בלי ישות אינו נגיש בשום מסך */
  DB.deleteEntity = function (id) {
    return DB.listDocs().then(function (docs) {
      var mine = docs.filter(function (d) { return d.entityId === id; });
      return Promise.all(mine.map(function (d) { return DB.deleteDoc(d.id); }));
    }).then(function () {
      return DB.get('entities', id);
    }).then(function (rec) {
      if (!rec) return null;
      return DB.put('entities', { id: rec.id, deleted: 1, updatedAt: U.now() }).then(wrote);
    });
  };

  /* ---------- מסמכים ---------- */

  DB.listDocs = function () {
    return DB.all('docs').then(function (rows) {
      return rows.filter(function (r) { return !r.deleted; });
    });
  };

  /* המזהים של הקובץ שייכים למאגר ולא למסך. הסנכרון רושם `driveFileId` בזמן
     שהמסך מחזיק עותק שנקרא לפניו, ושמירה מהעותק הזה הייתה מוחקת את המזהה —
     והקובץ היה עולה לדרייב פעם שנייה. לכן כל כתיבה של מסמך קוראת קודם את
     הרשומה השמורה, באותה טרנזקציה, ומשלימה ממנה את מה שחסר בעותק. קובץ
     שהחליף בעלים ("שמור עותק בכספת", DEC-47) איבד את המזהה בכוונה. */
  function putDoc(store, doc) {
    store.get(doc.id).onsuccess = function (e) {
      var old = (e.target.result && e.target.result.files) || [];
      (doc.files || []).forEach(function (f) {
        old.forEach(function (o) {
          if ((f.src || '') !== (o.src || '')) return;
          if (!f.driveFileId && f.blobId && f.blobId === o.blobId) f.driveFileId = o.driveFileId || null;
          if (!f.blobId && f.driveFileId && f.driveFileId === o.driveFileId) f.blobId = o.blobId || null;
        });
      });
      store.put(doc);
    };
  }

  /* מה שהסנכרון יודע על קובץ אחד, על הרשומה **כפי שהיא עכשיו**. הוא מחזיק
     עותק שנקרא לפני ההעלאה, וכתיבה של העותק הזה מחקה כל עריכה שנעשתה בזמן
     שהקובץ עלה. מסמך שנמחק או קובץ שהוסר בינתיים — לא נכתב כלום.
     `touch` — רק כשמכשיר אחר צריך ללמוד את השינוי. */
  DB.patchFile = function (docId, key, value, patch, o) {
    o = o || {};
    return tx(['docs', 'blobs'], 'readwrite').then(function (t) {
      var store = t.objectStore('docs'), hit = false;
      store.get(docId).onsuccess = function (e) {
        var rec = e.target.result;
        var f = rec && !rec.deleted && (rec.files || []).filter(function (x) { return x[key] === value; })[0];
        if (!f) return;
        hit = true;
        Object.keys(patch).forEach(function (k) { f[k] = patch[k]; });
        if (o.touch) rec.updatedAt = U.now();
        store.put(rec);
        if (o.blob) t.objectStore('blobs').put(o.blob);
      };
      return done(t).then(function () { return hit; });
    });
  };

  /* טרנזקציה אחת מעל docs ו-blobs — כישלון באמצע לא משאיר מסמך בלי הקובץ.
     SPEC §7.4 */
  DB.saveDoc = function (doc, newBlobs) {
    doc.updatedAt = U.now();
    if (doc.deleted == null) doc.deleted = 0;
    return tx(['docs', 'blobs'], 'readwrite').then(function (t) {
      putDoc(t.objectStore('docs'), doc);
      var bs = t.objectStore('blobs');
      (newBlobs || []).forEach(function (b) { bs.put(b); });
      return done(t).then(function () { return doc; }).then(wrote);
    });
  };

  /* ported from Navigo: js/db.js:remove — tombstone מצומצם, לא רשומה מופשטת.
     בדיוק המפתחות שהמיזוג ואינדקס ה-entityId צריכים. כל השאר נמחק בכוונה:
     אין סיבה שמספר תעודת זהות של רשומה מחוקה ימשיך להסתובב ב-db.json. */
  DB.deleteDoc = function (id) {
    return DB.get('docs', id).then(function (rec) {
      if (!rec) return null;
      var d = { id: rec.id, entityId: rec.entityId, deleted: 1, updatedAt: U.now() };
      return tx(['docs', 'blobs'], 'readwrite').then(function (t) {
        t.objectStore('docs').put(d);
        var idx = t.objectStore('blobs').index('by_docId');
        idx.openCursor(IDBKeyRange.only(id)).onsuccess = function (e) {
          var c = e.target.result;
          if (c) { c.delete(); c.continue(); }
        };
        return done(t).then(function () { return d; }).then(wrote);
      });
    });
  };

  /* שם הקובץ הוא מטא-דאטה של המסמך ולא של ה-blob — הוא זה שנוסע לדרייב
     ב-`db.json` ומופיע בשם הקובץ שם. השינוי נוגע ברשומת המסמך בלבד. */
  DB.renameFile = function (doc, blobId, name) {
    var hit = (doc.files || []).filter(function (f) { return f.blobId === blobId; })[0];
    if (!hit) return Promise.resolve(doc);
    hit.name = name;
    return DB.saveDoc(doc, []);
  };

  /* סימון גרסה קודמת. מצביע אחד קדימה, בטרנזקציה אחת עם המסמך שדחק
     אותה — כישלון באמצע לא משאיר שתי גרסאות שתיהן "נוכחיות". SPEC §6.6 */
  DB.supersede = function (newDoc, oldIds, newBlobs) {
    return tx(['docs', 'blobs'], 'readwrite').then(function (t) {
      var store = t.objectStore('docs');
      newDoc.updatedAt = U.now();
      if (newDoc.deleted == null) newDoc.deleted = 0;
      putDoc(store, newDoc);
      var bs = t.objectStore('blobs');
      (newBlobs || []).forEach(function (b) { bs.put(b); });

      (oldIds || []).forEach(function (id) {
        store.get(id).onsuccess = function (e) {
          var rec = e.target.result;
          if (!rec || rec.deleted) return;
          rec.supersededBy = newDoc.id;
          rec.updatedAt = U.now();
          store.put(rec);
        };
      });
      return done(t).then(function () { return newDoc; }).then(wrote);
    });
  };

  DB.removeFile = function (doc, blobId) {
    doc.files = (doc.files || []).filter(function (f) { return f.blobId !== blobId; });
    doc.updatedAt = U.now();
    return tx(['docs', 'blobs'], 'readwrite').then(function (t) {
      putDoc(t.objectStore('docs'), doc);
      t.objectStore('blobs').delete(blobId);
      return done(t).then(function () { return doc; }).then(wrote);
    });
  };

  /* ---------- הכנה לסנכרון ----------
     DEC-13: סוג עם syncFields:false לא מוציא את השדות שלו מהמכשיר.
     פונקציה טהורה, בלי I/O, כדי שאפשר יהיה לבדוק אותה עוד לפני שיש סנכרון —
     וכדי שמסלול הייצוא בשלב 5 לא יוכל לעקוף אותה בשכחה. */
  DB.forSync = function (doc) {
    if (window.DOC_TYPES.syncFields(doc.typeKey)) return doc;
    var out = {};
    Object.keys(doc).forEach(function (k) { out[k] = doc[k]; });
    out.fields = [];
    out.notes = '';
    return out;
  };

  /* ---------- blobs ---------- */

  DB.blob = function (id) { return DB.get('blobs', id); };

  DB.blobsForDoc = function (docId) {
    return tx(['blobs'], 'readonly').then(function (t) {
      return wrap(t.objectStore('blobs').index('by_docId').getAll(IDBKeyRange.only(docId)));
    });
  };

  /* ---------- הגדרות ---------- */

  DB.allSettings = function () { return DB.all('settings'); };
  DB.setSetting = function (key, value) { return DB.put('settings', { key: key, value: value }); };

  window.DB = DB;
})();
