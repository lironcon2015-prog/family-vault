/* עזרי ממשק משותפים לסוויטות. הם עושים מה שמשתמש עושה: פותחים מקופל
   בלחיצה, ויוצאים מטופס לפני שמוסיפים מסמך. אין כאן בדיקות. */

/* ה-FAB יורד בטפסים (DEC-54), ולכן מטופס פתוח חוזרים קודם הביתה */
export async function fab(page) {
  if (await page.evaluate(() => document.body.classList.contains('form-mode'))) {
    await page.evaluate(() => { location.hash = '#/entities'; });
    await page.waitForFunction(() => !document.body.classList.contains('form-mode'));
  }
  await page.click('.fab');
}

/* פותח כל נושא וכל מקטע מקופל במסך הנוכחי */
export async function unfold(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.sect-t[aria-expanded="false"], details.f-more:not([open]) > summary, .sect details:not([open]) > summary')
      .forEach(b => b.click());
  });
  await page.waitForTimeout(60);
}

/* תפריט הפעולות של קובץ בכרטיס מסמך */
export async function fileMenu(page, action) {
  await page.click('.file-row [aria-label^="פעולות על"]');
  await page.waitForSelector('.routes');
  if (action) await page.click(`.route:has-text("${action}")`);
}
