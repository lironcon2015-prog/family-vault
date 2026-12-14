/* versions.js — מסמך מעודכן שדוחק מסמך קודם. SPEC §6.6.
   הזהות נגזרת מהטבלה: **שדות החובה של הסוג הם מה שמזהה מסמך**. רישיון רכב
   מזוהה בלוחית, פוליסה במספר ובחברה, תעודת זהות במספר ובשם. הוספת סוג חדש
   לא דורשת שורה כאן — היא מביאה איתה את שדות החובה שלה.

   מה שנשמר על הרשומה הוא `supersededBy` בלבד — מצביע קדימה, לגרסה שדחקה
   אותה. השרשרת נגזרת ממנו בזמן ריצה, ואין ערך נגזר שנשמר. */
(function () {
  'use strict';

  var DT = window.DOC_TYPES, KINDS = window.KINDS;

  var V = {};

  /* מפתח זהות. `null` כשחסר ולו שדה חובה אחד — בלי כל שדות החובה אין די
     ראיות כדי לקרוא לשני מסמכים "אותו מסמך", והשתיקה עדיפה על ניחוש. */
  V.identity = function (doc) {
    var t = doc && DT.get(doc.typeKey);
    if (!t || !doc.entityId || doc.deleted) return null;
    var required = t.fields.filter(function (f) { return f.required; });
    if (!required.length) return null;
    var parts = [];
    for (var i = 0; i < required.length; i++) {
      var def = required[i];
      var f = (doc.fields || []).filter(function (x) { return x.key === def.key; })[0];
      if (!f || !f.value) return null;
      parts.push(def.key + '=' + KINDS.get(def.kind).canonical(f.value));
    }
    return doc.entityId + '|' + doc.typeKey + '|' + parts.join('&');
  };

  /* ---------- השוואה סלחנית של שדה חובה ----------
     המודל קורא את אותה חברה פעם "הראל" ופעם "הראל חברה לביטוח בע״מ",
     ואת אותו שם פעם עם רווח כפול. השוואה קנונית בלבד הייתה מפרקת כל
     עדכון כזה לשני מסמכים נוכחיים. מה שנשאר דטרמיניסטי: ספרות ומזהים
     מושווים קנונית בדיוק, ורק טקסט חופשי מנורמל ומותר בו הכלה. */
  var NOISE = /בע["״׳']?מ|חברה|לביטוח|ביטוח|שירותי|בריאות|בנק|ltd|inc|insurance|company/gi;

  function loose(v) {
    return String(v || '').toLowerCase()
      .replace(NOISE, '')
      .replace(/[^0-9a-z\u05d0-\u05ea]/g, '');
  }

  V.fieldEq = function (def, a, b) {
    var k = KINDS.get(def.kind);
    if (k.canonical(a) === k.canonical(b)) return true;
    if (def.kind !== 'text') return false;
    var x = loose(a), y = loose(b);
    if (!x || !y) return false;
    if (x === y) return true;
    var s = x.length < y.length ? x : y, l = s === x ? y : x;
    return s.length >= 2 && l.indexOf(s) !== -1;
  };

  function val(doc, key) {
    var f = (doc.fields || []).filter(function (x) { return x.key === key; })[0];
    return f ? f.value : '';
  }

  /* אותו מסמך: אותה ישות, אותו סוג, וכל שדות החובה קיימים בשניהם ושווים */
  V.same = function (a, b) {
    if (!a || !b || a.deleted || b.deleted) return false;
    if (a.typeKey !== b.typeKey || a.entityId !== b.entityId) return false;
    var t = DT.get(a.typeKey);
    var req = t ? t.fields.filter(function (f) { return f.required; }) : [];
    if (!req.length) return false;
    return req.every(function (def) {
      var x = val(a, def.key), y = val(b, def.key);
      return !!x && !!y && V.fieldEq(def, x, y);
    });
  };

  /* סדר הגרסאות: תפוגה, ואז הנפקה — **רק כששני הצדדים יודעים אותה**.
     מסמך שהמודל לא מצא בו תאריך אינו "ישן יותר" ממסמך שיש לו; חסר
     הוא היעדר ראיה, ומחרוזת ריקה שממוינת ראשונה הפכה כל העלאה כזו
     לגרסה קודמת ששמורה בצד בשקט. */
  V.cmpDates = function (a, b) {
    var keys = ['expiryDate', 'issueDate'];
    for (var i = 0; i < keys.length; i++) {
      var x = a[keys[i]] || '', y = b[keys[i]] || '';
      if (x && y && x !== y) return x > y ? 1 : -1;
    }
    return 0;
  };

  V.cmp = function (a, b) {
    var c = V.cmpDates(a, b);
    if (c) return c;
    var x = String(a.updatedAt || ''), y = String(b.updatedAt || '');
    return x > y ? 1 : x < y ? -1 : 0;
  };

  /* כל המסמכים שהם אותו מסמך, למעט הרשומה עצמה */
  V.family = function (doc, docs) {
    return (docs || []).filter(function (d) {
      return d.id !== doc.id && V.same(doc, d);
    });
  };

  /* השרשרת של מסמך לפי המצביעים, בלי קשר לשדות. כך גם חידוש שבו מספר
     הפוליסה התחלף — וקושר ביד — נשאר משפחה אחת בעריכה הבאה. */
  V.chain = function (doc, docs) {
    if (!doc) return [];
    var head = V.latest(doc, docs);
    return (docs || []).filter(function (d) {
      return !d.deleted && V.latest(d, docs).id === head.id;
    });
  };

  /* טהורה. מה לכתוב, בלי לגעת ב-DB:
       supersede    — מזהים שצריכים להצביע על הרשומה הזאת
       supersededBy — הרשומה עצמה ישנה יותר וצריכה להצביע על אחר
       related      — יש משפחה, ולכן `supersededBy` שהוחזר הוא הערך הנכון
                      גם כשהוא null (עריכה שהפכה גרסה קודמת לעדכנית)

     `linkTo`: מזהה מסמך שהמשתמש בחר בטופס כ"עדכון של", או `false` כשבחר
     "מסמך נפרד". בלי הארגומנט — ההתאמה האוטומטית לפי שדות החובה. */
  V.plan = function (doc, docs, linkTo) {
    var none = { supersede: [], supersededBy: null, related: false };
    if (linkTo === false) return none;
    var seen = {}, fam = [];
    function add(d) {
      if (d && d.id !== doc.id && !d.deleted && !seen[d.id]) { seen[d.id] = 1; fam.push(d); }
    }
    V.family(doc, docs).forEach(add);
    var self = (docs || []).filter(function (d) { return d.id === doc.id; })[0];
    if (self) V.chain(self, docs).forEach(add);
    if (linkTo) {
      var target = (docs || []).filter(function (d) { return d.id === linkTo; })[0];
      V.chain(target, docs).forEach(add);
    }
    if (!fam.length) return none;

    var newest = fam.reduce(function (a, b) { return V.cmp(a, b) >= 0 ? a : b; });
    var c = V.cmpDates(doc, newest);
    /* תיקו בתאריכים: מסמך חדש מנצח (הועלה עכשיו), ומסמך בעריכה שומר
       על מקומו. בלי זה, תיקון שגיאת כתיב בגרסה קודמת היה מחזיר אותה
       להיות העדכנית, כי העריכה מרעננת את `updatedAt`. */
    var wasOld = !!(doc.supersededBy && seen[doc.supersededBy]);
    if (c < 0 || (c === 0 && wasOld)) {
      return { supersede: [], supersededBy: newest.id, related: true };
    }

    /* רק ראשי השרשרת מוסטים. מי שכבר מצביע קדימה נשאר מצביע לשם,
       והשרשרת נשמרת שלמה במקום להשתטח. */
    seen[doc.id] = 1;
    return {
      supersede: fam.filter(function (d) {
        return !d.supersededBy || !seen[d.supersededBy];
      }).map(function (d) { return d.id; }),
      supersededBy: null,
      related: true
    };
  };

  /* המועמדים ל"עדכון של": גרסאות נוכחיות מאותו סוג, אצל אותה ישות */
  V.candidates = function (draft, docs) {
    return V.live(docs || []).filter(function (d) {
      return !d.deleted && d.id !== draft.id && d.typeKey === draft.typeKey &&
        (!draft.entityId || d.entityId === draft.entityId);
    });
  };

  /* ההצעה המוקדמת בטופס. שני מקרים בלבד, ושניהם ראיה ולא ניחוש:
       1. שדות החובה זהים — אותו מסמך.
       2. מסמך יחיד מהסוג אצל הישות, והחדש תקף עד מאוחר יותר — חידוש
          שבו המספר התחלף (פוליסה שחודשה, דרכון חדש).
     בלי ישות (`draft.entityId` ריק) — מחפש בכל הישויות, אבל רק במקרה 1. */
  V.suggest = function (draft, docs) {
    var c = V.candidates(draft, docs);
    var probe = {};
    Object.keys(draft).forEach(function (k) { probe[k] = draft[k]; });
    var hits = c.filter(function (d) {
      probe.entityId = d.entityId;
      return V.same(probe, d);
    });
    if (hits.length) return hits.reduce(function (a, b) { return V.cmp(a, b) >= 0 ? a : b; });
    if (!draft.entityId || c.length !== 1) return null;
    var only = c[0];
    if (draft.expiryDate && only.expiryDate && draft.expiryDate > only.expiryDate) return only;
    return null;
  };

  /* מסמך נחשב נדחק רק אם היורש שלו באמת קיים ברשימה. מחיקת היורש
     מחזירה את הקודם לחיים במקום להעלים את שניהם. */
  V.live = function (docs) {
    var ids = {};
    (docs || []).forEach(function (d) { ids[d.id] = 1; });
    return (docs || []).filter(function (d) {
      return !(d.supersededBy && ids[d.supersededBy]);
    });
  };

  V.isSuperseded = function (doc, docs) {
    if (!doc || !doc.supersededBy) return false;
    return (docs || []).some(function (d) { return d.id === doc.supersededBy; });
  };

  /* היורש הישיר, או null */
  V.successor = function (doc, docs) {
    if (!doc || !doc.supersededBy) return null;
    return (docs || []).filter(function (d) { return d.id === doc.supersededBy; })[0] || null;
  };

  /* הגרסה העדכנית של אותו מסמך — הולכים על השרשרת עד הסוף.
     שומר על מונה כדי שמחזור בנתונים לא ייתקע בלולאה. */
  V.latest = function (doc, docs) {
    var cur = doc, hops = 0;
    while (cur && hops++ < 50) {
      var next = V.successor(cur, docs);
      if (!next) return cur;
      cur = next;
    }
    return cur;
  };

  /* כל הגרסאות הקודמות של מסמך, מהחדשה לישנה */
  V.previous = function (doc, docs) {
    return (docs || [])
      .filter(function (d) {
        return d.id !== doc.id && !d.deleted && d.supersededBy && V.latest(d, docs).id === doc.id;
      })
      .sort(function (a, b) { return V.cmp(b, a); });
  };

  window.Versions = V;
})();
