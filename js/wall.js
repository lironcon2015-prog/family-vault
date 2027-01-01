/* wall.js — הקיר: מסך הבית ומסך הישות בעיצוב `wall`. DEC-55, SPEC §19.

   הבית הוא רצועות צילום בשורה אחת, או בשתיים לפי `wallRows`. נגיעה ברצועה פותחת אותה ואת המספרים
   להעתקה; נגיעה נוספת נכנסת לישות. מסך הישות הוא אותו צילום, והמסמכים
   עליו הם פסים שנפתחים במקום.

   הקובץ מצייר בלבד. סדר, גרסאות, תפוגה, שיתוף, עריכה ומראה של מקור מקושר
   מגיעים מאותן פונקציות ב-`Screens` שמשרתות את שאר העיצובים. */
(function () {
  'use strict';

  var U = window.U, UI = window.UI, DT = window.DOC_TYPES, KINDS = window.KINDS,
      E = window.Expiry, S = window.Settings, C = window.CONFIG, DB = window.DB,
      V = window.Versions, Screens = window.Screens;

  var W = {};
  var state = Screens.state;

  /* איזו רצועה פתוחה, ואיזה מסמך פתוח בכל ישות. בזיכרון בלבד: חזרה
     ממסך מוצאת את מה שהיה פתוח, ופתיחה מחדש מתחילה מהקיר הסגור. */
  var open = null;
  var openDoc = {};

  W.on = function () { return S.get(C.K.skin) === 'wall'; };

  function still() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }

  /* ---------- איזה צילום שייך למי ----------
     צילום שנבחר במפורש יושב על הרשומה. כל השאר מקבלים לפי הסדר את
     הצילום הפנוי הראשון שמתאים לסוג שלהם, ורק כשנגמרו — חוזרים. */
  W.photosFor = function (type) {
    return C.PHOTOS.filter(function (p) { return p.types.indexOf(type) !== -1; });
  };

  W.photos = function (entities) {
    var used = {}, out = {};
    function take(e, p) { out[e.id] = p; used[p.key] = (used[p.key] || 0) + 1; }
    var rest = [];
    C.ENTITY_TYPES.forEach(function (t) {
      entities.forEach(function (e) {
        if (e.type !== t.key) return;
        var mine = W.photosFor(e.type).filter(function (p) { return p.key === e.photo; })[0];
        if (mine) take(e, mine); else rest.push(e);
      });
    });
    rest.forEach(function (e) {
      var best = null;
      W.photosFor(e.type).forEach(function (p) {
        if (!best || (used[p.key] || 0) < (used[best.key] || 0)) best = p;
      });
      if (best) take(e, best);
    });
    return out;
  };

  W.photoOf = function (e) {
    return W.photos(state.entities)[e.id] || W.photosFor(e.type)[0] || C.PHOTOS[0];
  };

  /* לפני שינוי סדר או מחיקה: מי שהצילום שלו נגזר מהסדר מקבל אותו לצמיתות,
     אחרת גרירה של אחד הייתה מחליפה צילומים לאחרים. */
  W.pin = function () {
    var map = W.photos(state.entities);
    return Promise.all(state.entities.filter(function (e) {
      return map[e.id] && e.photo !== map[e.id].key;
    }).map(function (e) {
      e.photo = map[e.id].key;
      return DB.saveEntity(e);
    }));
  };

  /* ---------- מה מספרים על מסמך ---------- */

  /* בסוג פתוח שם הסוג חוזר על עצמו ברוב הכותרות ומסתיר את השם */
  function title(doc) {
    var t = doc.title || DT.label(doc.typeKey), pre = DT.label(doc.typeKey) + ' · ';
    if (DT.openFields(doc.typeKey) && t.indexOf(pre) === 0 && t.length > pre.length) t = t.slice(pre.length);
    /* נקודה מפרידה שנופלת לתחילת שורה נראית כמו תבליט */
    return t.replace(/ · /g, ', ');
  }

  /* המספר שבשבילו פותחים את המסמך. מי שסידר את השדות קבע אותו; אחרת
     השדה שהטבלה מסמנת; אחרת ערך שה-kind שלו הוא מזהה, ואם אין כזה —
     טקסט שהוא ספרות בלבד. DEC-60 */
  function mainField(doc) {
    var f = DT.ordered(doc).filter(function (x) { return x.value; });
    if (DT.chosenOrder(doc.typeKey)) {
      return f.filter(function (x) { return x.value !== title(doc); })[0] || null;
    }
    var key = DT.mainKey(doc.typeKey);
    /* שדה מסומן שריק אינו מוחלף באחר: מספר של מסמך אחר תחת השם הזה מטעה */
    if (key) return f.filter(function (x) { return x.key === key; })[0] || null;
    return f.filter(function (x) {
      return KINDS.get(x.kind).sensitive || x.kind === 'plate';
    })[0] || f.filter(function (x) {
      return x.kind === 'text' && /^[\d\s\-\/.]{4,}$/.test(x.value);
    })[0] || null;
  }

  function docsOf(id) {
    return state.live.filter(function (d) { return d.entityId === id; }).sort(Screens.docOrder);
  }

  function linkedCount(e) {
    var src = window.Linked.of(e), c = src && window.Linked.cached(src.key);
    return c ? c.manifest.docs.length : 0;
  }

  function countText(n) {
    return n === 0 ? 'אין עדיין מסמכים' : n === 2 ? 'שני מסמכים' : U.count(n, 'מסמך אחד', 'מסמכים');
  }

  function docsLabel(n) {
    return n === 0 ? 'הוספת מסמך' : n === 1 ? 'למסמך' : n === 2 ? 'לשני המסמכים' : 'לכל ' + n + ' המסמכים';
  }

  function dueOf(docs) { return E.notifiable(E.group(docs)).length; }

  /* סוגר את הרצועה הפתוחה. מחזיר אם הייתה כזו */
  W.reset = function () { var was = open; open = null; return !!was; };

  W.due = function () { return dueOf(state.live); };

  /* ---------- הקיר ---------- */

  function strip(e, photo) {
    var docs = docsOf(e.id), next = E.next(docs);
    var urgent = next && next.bucket !== 'ok' ? (next.bucket === 'past' ? 'past' : 'soon') : '';
    var total = docs.length + linkedCount(e);
    var b = U.el('button', {
      class: 'ecard st' + (open === e.id ? ' on' : ''), type: 'button',
      dataset: { id: e.id }, 'aria-expanded': String(open === e.id),
      'aria-label': e.name + ', ' + countText(total) + (urgent === 'past' ? ', יש מסמך שפג' : urgent ? ', יש מסמך שעומד לפוג' : ''),
      style: '--y:' + photo.y + (photo.o ? ';--o:' + photo.o : '')
    }, [
      U.el('img', { src: photo.src, alt: '', draggable: 'false', decoding: 'async' }),
      urgent ? U.el('i', { class: 'st-dot ' + urgent }) : null,
      U.el('span', { class: 'st-f', text: e.name }),
      U.el('span', { class: 'st-v', text: e.name }),
      U.el('span', { class: 'st-b', text: e.name })
    ]);
    return b;
  }

  function adder() {
    return U.el('button', {
      class: 'add-ent wall-add', type: 'button',
      onClick: function () { Screens.entitySheet(null); }
    }, [U.icon('i-plus', 18), U.el('span', { text: 'הוספת אדם, רכב או בית' })]);
  }

  function below(id) {
    if (!id) {
      return U.el('div', { class: 'wall-foot' }, [
        adder(),
        U.el('button', {
          class: 'wall-chat', type: 'button', 'aria-label': 'עוזר',
          onClick: function () { location.hash = '#/chat'; }
        }, [U.icon('i-chat', 18), U.el('span', { text: 'עוזר' })])
      ]);
    }
    var docs = docsOf(id), total = docs.length + linkedCount(state.byId[id]);
    var rows = [];
    docs.forEach(function (d) {
      var f = mainField(d);
      if (!f) return;
      var days = d.expiryDate ? E.daysLeft(d.expiryDate) : null, b = E.bucket(days);
      rows.push(UI.fieldRow(Object.assign({}, f, { label: title(d), verified: true }), {
        sub: b && b !== 'ok' ? E.label(days, d.expiryDate) : null,
        onCopy: function () { S.pushRecent(d.id, f.key); }
      }));
    });
    return U.el('div', { class: 'wall-open' }, [
      /* תמיד ראשון ותמיד באותו מקום, גם כשיש מספרים. DEC-58 */
      U.el('button', {
        class: 'btn wide wall-docs', type: 'button',
        onClick: function () { if (total) location.hash = '#/entity/' + id; else Screens.addSheet(id); }
      }, [U.el('span', { text: docsLabel(total) }), U.icon(total ? 'i-back' : 'i-plus', 18)]),
      rows.length ? UI.rowsCard(rows) : null,
      U.el('button', { class: 'wall-all', type: 'button' }, [
        U.icon('i-back', 16), U.el('span', { text: 'לכל הקיר' })
      ])
    ]);
  }

  W.home = function () {
    if (!state.entities.length) return Screens.entities();
    if (open && !state.byId[open]) open = null;

    var photos = W.photos(state.entities);
    var wrap = U.el('div', { class: 'scr scr-wall' });
    wrap.appendChild(U.el('h1', { class: 'scr-title vh', text: C.APP_NAME }));
    var box = U.el('div', { class: 'wall' });
    wrap.appendChild(box);
    var foot = U.el('div', { class: 'wall-rs' });
    wrap.appendChild(foot);

    function paint(id, focus) {
      open = id;
      box.classList.toggle('op', !!id);
      box.querySelectorAll('.wrow').forEach(function (r) {
        r.classList.toggle('has', !!(id && r.querySelector('.st[data-id="' + id + '"]')));
      });
      box.querySelectorAll('.st').forEach(function (s) {
        var on = s.dataset.id === id;
        s.classList.toggle('on', on);
        s.setAttribute('aria-expanded', String(on));
        if (on && focus) s.scrollIntoView({ block: 'nearest' });
      });
      U.clear(foot).appendChild(below(id));
    }

    /* בשורה אחת כל הסוגים יחד, עדיין לפי סדר הסוגים */
    var one = S.get(C.K.wallRows) !== 'two';
    (one ? [{ layout: 'rail' }] : C.ENTITY_GROUPS).forEach(function (grp) {
      var types = C.ENTITY_TYPES.filter(function (t) { return one || t.group === grp.key; });
      var mine = [];
      types.forEach(function (t) {
        state.entities.forEach(function (e) { if (e.type === t.key) mine.push(e); });
      });
      if (!mine.length) return;
      var row = U.el('div', {
        class: 'egroup wrow', role: 'group',
        'aria-label': types.map(function (t) { return t.label; }).join(', '),
        dataset: { type: types[0].key, layout: grp.layout },
        style: '--grow:' + grow(mine.length)
      }, mine.map(function (e) { return strip(e, photos[e.id]); }));
      UI.reorder(row, {
        itemSelector: '.ecard', axis: 'x',
        when: function () { return !open; },
        onDrop: function (els) { Screens.saveOrder(els); }
      });
      swipe(row, box, function (id) { paint(id); });
      box.appendChild(row);
    });
    box.classList.toggle('single', box.children.length === 1);

    box.addEventListener('click', function (ev) {
      var s = ev.target.closest('.st');
      if (!s || box.dataset.swiped) return;
      if (s.dataset.id === open) { location.hash = '#/entity/' + open; return; }
      paint(s.dataset.id, true);
    });
    function close() {
      var was = box.querySelector('.st.on');
      paint(null);
      if (was) was.focus({ preventScroll: true });
    }
    foot.addEventListener('click', function (ev) {
      if (ev.target.closest('.wall-all')) close();
    });
    wrap.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && open) close();
    });

    paint(open);
    return wrap;
  };

  /* כמה רחבה הרצועה הפתוחה ביחס לשכנות: לפחות 7.3, ובשורה צפופה יותר,
     כדי שהשם והצילום שלה יישארו יותר ממחצית הרוחב */
  function grow(n) { return Math.max(7.3, (n - 1) * 1.25); }

  /* מעבר בין רצועות כשאחת פתוחה: הרצועה השכנה נפתחת תחת האצבע */
  function swipe(row, box, go) {
    var g = null, GROW = grow(row.children.length);
    function strips() { return Array.prototype.slice.call(row.querySelectorAll('.st')); }
    function end(ev) {
      if (!g) return;
      var s = strips(), d = ev.type === 'pointercancel' ? 0 : g.dx + g.v * 130;
      var next = s[g.on + Math.sign(d)];
      if (g.live) {
        row.classList.remove('drag');
        s.forEach(function (x) { x.style.flexGrow = ''; });
        setTimeout(function () { delete box.dataset.swiped; }, 60);
        if (next && Math.abs(d) > 64) go(next.dataset.id);
      }
      g = null;
    }
    row.addEventListener('pointerdown', function (ev) {
      if (!ev.isPrimary || !open) return;
      var on = strips().findIndex(function (x) { return x.dataset.id === open; });
      if (on !== -1) g = { on: on, x: ev.clientX, y: ev.clientY, dx: 0, v: 0, lx: ev.clientX, lt: ev.timeStamp };
    });
    row.addEventListener('pointermove', function (ev) {
      if (!g || !ev.isPrimary) return;
      var dx = ev.clientX - g.x, dy = Math.abs(ev.clientY - g.y);
      if (!g.live) {
        if (dy > 12 && dy > Math.abs(dx)) { g = null; return; }
        if (Math.abs(dx) < 9) return;
        g.live = true;
        g.x += Math.sign(dx) * 9;
        box.dataset.swiped = '1';
        row.classList.add('drag');
        try { row.setPointerCapture(ev.pointerId); } catch (e) { /* לא חוסם */ }
        return;
      }
      var dt = ev.timeStamp - g.lt;
      if (dt > 0) g.v = .6 * (ev.clientX - g.lx) / dt + .4 * g.v;
      g.lx = ev.clientX; g.lt = ev.timeStamp; g.dx = dx;
      /* RTL: השכן הבא יושב משמאל, וגרירה ימינה חושפת אותו */
      var t = dx / (row.clientWidth * .53), s = strips(), j = g.on + Math.sign(t);
      var a = s[j] ? Math.min(1, Math.abs(t)) : 0;
      s.forEach(function (x, i) {
        x.style.flexGrow = i === g.on ? 1 + (GROW - 1) * (1 - a) : i === j ? 1 + (GROW - 1) * a : 1;
      });
    });
    row.addEventListener('pointerup', end);
    row.addEventListener('pointercancel', end);
  }

  /* ---------- מסך הישות ---------- */

  function renew(doc) {
    window.App.pendingVersionOf = { id: doc.id, entityId: doc.entityId, typeKey: doc.typeKey };
    window.App.pendingSource = 'upload';
    window.App.pickFiles(null, false, 'version');
  }

  function act(icon, text, go, cls) {
    return U.el('button', { class: 'dact ' + (cls || ''), type: 'button', onClick: go },
      [U.icon(icon, 18), U.el('span', { text: text })]);
  }

  /* מה שנפתח מתחת לפס: כל השדות להעתקה, ואז הפעולות */
  function inside(doc) {
    var days = doc.expiryDate ? E.daysLeft(doc.expiryDate) : null;
    var due = days != null && days <= 30;
    var rows = DT.ordered(doc).filter(function (f) { return f.value && f.value !== title(doc); })
      .map(function (f) {
        return UI.fieldRow(f, { onCopy: function () { S.pushRecent(doc.id, f.key); } });
      });
    if (doc.expiryDate) {
      rows.push(UI.fieldRow({
        key: '__expiry', label: days <= 0 ? 'היה בתוקף עד' : 'בתוקף עד',
        value: doc.expiryDate, kind: 'date', verified: true
      }, { onCopy: function () { S.pushRecent(doc.id, '__expiry'); } }));
    }
    var f0 = (doc.files || [])[0];
    return U.el('div', { class: 'dc-in' }, [
      rows.length ? UI.rowsCard(rows) : null,
      U.el('div', { class: 'dacts' }, [
        due ? act('i-camera', 'העלאת המסמך החדש', function () { renew(doc); }, 'main due') : null,
        f0 ? act('i-zoom-in', 'הגדלה', function () {
          Screens.fileRec(f0).then(function (rec) {
            if (rec) UI.viewer(rec, f0.name); else UI.toast('הקובץ עוד לא ירד למכשיר');
          });
        }, due ? '' : 'main') : null,
        act('i-share', 'שיתוף', function () { Screens.shareSheet(doc); }, due || f0 ? '' : 'main'),
        act('i-edit', 'כל הפרטים ועריכה', function () { location.hash = '#/doc/' + doc.id; }, 'full')
      ])
    ]);
  }

  function band(doc) {
    var days = doc.expiryDate ? E.daysLeft(doc.expiryDate) : null, b = E.bucket(days);
    var urgent = b && b !== 'ok';
    var file = (doc.files || []).length, main = mainField(doc);
    var box = U.el('div', {
      class: 'dcard dc' + (file ? '' : ' nf'), dataset: { id: doc.id }
    });
    var face;
    if (file) {
      face = window.Thumbs.el({
        icon: DT.icon(doc.typeKey), load: function () { return window.Thumbs.forDoc(doc, true); }
      });
    } else if (main) {
      var v = KINDS.display(main);
      face = U.el('span', { class: 'dc-no' },
        U.bidi(KINDS.isSensitive(main) ? KINDS.mask(v) : v, KINDS.isSensitive(main) ? 'sens' : null));
    } else {
      face = U.el('span', { class: 'dc-no' }, U.icon(DT.icon(doc.typeKey), 26));
    }
    var head = U.el('button', { class: 'dh', type: 'button', 'aria-expanded': 'false' }, [
      face,
      U.el('span', { class: 'dc-tx' }, [
        U.el('span', { class: 'card-t dc-t', text: title(doc) }),
        doc.expiryDate ? U.el('small', { class: urgent ? (b === 'past' ? 'past' : 'soon') : '' },
          urgent ? E.label(days, doc.expiryDate)
            : ['עד ', U.bidi(KINDS.get('date').format(doc.expiryDate))]) : null
      ])
    ]);
    var body = U.el('div', { class: 'dr', inert: '' }, U.el('div', {}));
    box.appendChild(head);
    box.appendChild(body);
    box.show = function (on) {
      if (on && !body.firstChild.firstChild) body.firstChild.appendChild(inside(doc));
      box.classList.toggle('on', on);
      head.setAttribute('aria-expanded', String(on));
      body.toggleAttribute('inert', !on);
    };
    head.addEventListener('click', function () {
      var on = !box.classList.contains('on');
      box.parentNode.querySelectorAll('.dc.on').forEach(function (x) { if (x !== box) x.show(false); });
      box.show(on);
      openDoc[doc.entityId] = on ? doc.id : null;
      if (on) bring(box);
    });
    return box;
  }

  /* הפס שנפתח עולה אל מתחת לכותרת. היעד מחושב מראש, כי פס פתוח מעליו
     נסגר באותו זמן. מגע של האצבע עוצר את הגלילה. */
  var run = 0;
  function bring(box, now) {
    var id = ++run, list = box.parentNode;
    var i = Array.prototype.indexOf.call(list.children, box);
    var H = 70;    /* גובה פס סגור, עם הקו הלבן שמעליו */
    var to = Math.max(0, list.getBoundingClientRect().top + scrollY + i * H - 64);
    var from = scrollY, t0 = performance.now(), T = now || still() ? 0 : 420;
    window.addEventListener('pointerdown', function () { run++; }, { once: true });
    (function step() {
      if (run !== id) return;
      var t = T ? Math.min(1, (performance.now() - t0) / T) : 1;
      scrollTo(0, from + (to - from) * (1 - Math.pow(1 - t, 3)));
      if (t < 1) requestAnimationFrame(step);
    })();
  }

  W.mainField = mainField;

  W.entity = function (id) {
    var e = state.byId[id];
    if (!e) return Screens.missing('הפריט לא נמצא');
    var photo = W.photoOf(e), docs = docsOf(id), src = window.Linked.of(e);
    var old = state.docs.filter(function (d) {
      return d.entityId === id && V.isSuperseded(d, state.docs);
    });
    var due = dueOf(docs), total = docs.length + linkedCount(e);

    var list = U.el('div', { class: 'dgroup dbands' }, docs.map(band));
    UI.reorder(list, {
      itemSelector: '.dcard',
      when: function () { return !list.querySelector('.dc.on'); },
      onDrop: function (els) { Screens.saveDocOrder(els); }
    });

    var wrap = U.el('div', { class: 'scr scr-ent', dataset: { id: id } }, [
      U.el('div', { class: 'ent-bg', 'aria-hidden': 'true' }, U.el('img', { src: photo.src, alt: '' })),
      U.el('div', { class: 'ent-nv' }, [
        U.el('button', {
          class: 'ent-back', type: 'button', 'aria-label': 'חזרה',
          onClick: function () { window.App.back('#/entities'); }
        }, [U.icon('i-back', 20), U.el('span', { text: 'חזרה' })]),
        U.el('button', {
          class: 'iconbtn', type: 'button', 'aria-label': 'עריכת פרטים',
          onClick: function () { Screens.entitySheet(e); }
        }, U.icon('i-edit', 21))
      ]),
      U.el('div', { class: 'ent-in' }, [
        U.el('div', { class: 'ent-t' }, [
          U.el('h1', { class: 'scr-title', text: e.name }),
          U.el('p', { text: countText(total) + (due ? ', ' +
            (due === 1 ? 'אחד' : due === 2 ? 'שניים' : due) + ' לטיפול' : '') })
        ]),
        list,
        docs.length || src ? null : U.el('div', { class: 'ent-empty' }, [
          U.el('p', { text: 'אפשר לצלם תעודה, להדביק מהלוח או לבחור קובץ.' }),
          U.el('button', {
            class: 'btn', type: 'button', onClick: function () { Screens.addSheet(id); }
          }, 'הוספת מסמך')
        ]),
        old.length || src ? U.el('div', { class: 'ent-more' }, [
          src ? Screens.linkMirror(e, src) : null,
          old.length ? Screens.oldFold(old) : null
        ]) : null
      ])
    ]);

    var keep = openDoc[id] && docs.findIndex(function (d) { return d.id === openDoc[id]; });
    if (keep > -1) list.children[keep].show(true);
    return wrap;
  };

  /* ---------- אחרי שהמסך במקומו ---------- */

  /* שם שאינו נכנס לרוחב הרצועה הופך את כל השורה לאנכית, ולא נחתך */
  function fit(scr) {
    scr.querySelectorAll('.wrow').forEach(function (r) {
      r.classList.remove('vert');
      var tight = Array.prototype.some.call(r.querySelectorAll('.st-f'), function (f) {
        return f.scrollWidth > f.clientWidth;
      });
      r.classList.toggle('vert', tight);
    });
  }

  var EASE = 'cubic-bezier(.32,.72,0,1)';

  /* הרצועה היא שגדלה למסך וחוזרת למקומה. `a` הוא מסך הישות, `s` הרצועה. */
  function morph(a, s) {
    var A = a.getBoundingClientRect(), R = s.getBoundingClientRect();
    var pic = a.querySelector('.ent-bg img');
    var P = pic.getBoundingClientRect(), I = s.querySelector('img').getBoundingClientRect();
    return {
      pic: pic,
      clip: [
        { clipPath: 'inset(' + Math.max(0, R.top - A.top) + 'px ' + (A.right - R.right) + 'px ' +
          Math.max(0, A.bottom - R.bottom) + 'px ' + (R.left - A.left) + 'px)' },
        { clipPath: 'inset(0px 0px 0px 0px)' }
      ],
      move: [
        { transform: 'translate(' + ((I.left + I.right - P.left - P.right) / 2) + 'px,' +
          (I.top - P.top) + 'px) scale(' + (I.width / P.width) + ')' },
        { transform: 'none' }
      ]
    };
  }

  function ghost(el, cls) {
    el.classList.add('wall-ghost', cls);
    el.setAttribute('inert', '');
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
  }

  function enter(was, now) {
    var s = was.querySelector('.st.on');
    if (!s || s.dataset.id !== now.dataset.id) return;
    ghost(was, 'under');
    var m = morph(now, s), o = { duration: 480, easing: EASE };
    m.pic.animate(m.move, o);
    now.querySelectorAll('.dc').forEach(function (d, i) {
      if (i < 8) d.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }],
        { duration: 360, delay: 130 + i * 40, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' });
    });
    now.animate(m.clip, o);
    setTimeout(function () { was.remove(); }, 500);
  }

  function leave(was, now) {
    var s = now.querySelector('.st.on');
    if (!s || s.dataset.id !== was.dataset.id) return;
    ghost(was, 'over');
    var m = morph(was, s), o = { duration: 360, easing: EASE, fill: 'forwards' };
    m.pic.animate(m.move.reverse(), o);
    was.animate(m.clip.reverse(), o);
    setTimeout(function () { was.remove(); }, 370);
  }

  W.settle = function (was, now) {
    document.querySelectorAll('.wall-ghost').forEach(function (g) { g.remove(); });
    var on = W.on(), dark = on && !!now && now.matches('.scr-ent');
    var full = dark || (on && !!now && now.matches('.scr-wall'));
    document.body.classList.toggle('wall-full', full);
    document.querySelector('meta[name="theme-color"]').content =
      full ? '#141517' : on ? '#FFFFFF' : '#F6F5F2';
    if (!now || !on) return;

    if (now.matches('.scr-wall')) {
      fit(now);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fit(now); });
    }
    var same = was && was.dataset.id === now.dataset.id && was.className === now.className;
    if (dark) {
      if (!was || was.dataset.id !== now.dataset.id) {
        scrollTo(0, 0);
        var o = now.querySelector('.dc.on');
        if (o) bring(o, true);
      }
      low();
    } else if (full && !same) scrollTo(0, 0);
    if (was && full && !still()) {
      if (dark && was.matches('.scr-wall')) enter(was, now);
      else if (!dark && was.matches('.scr-ent')) leave(was, now);
    }
  };

  /* כותרת קריאה מעל פסים נגללים */
  function low() {
    var s = document.querySelector('.app > .scr-ent');
    if (s) s.classList.toggle('low', scrollY > 40);
  }
  window.addEventListener('scroll', low, { passive: true });
  window.addEventListener('resize', function () {
    var s = document.querySelector('.app > .scr-wall');
    if (s) fit(s);
  });

  window.Wall = W;
})();
