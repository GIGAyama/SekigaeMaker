// 2026-12 に直した不具合が戻らないことを確かめる。
// どれも「画面で実際に起きていたこと」を再現してから、直った状態を確かめている。
const { test, expect } = require('@playwright/test');
const path = require('path');

const INDEX_HTML = `file://${path.resolve(__dirname, '../index.html')}`;

async function open(page, { width = 1600, height = 1000 } = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('__init')) {
      localStorage.setItem('newFeatureModal_v3', 'true');
      sessionStorage.setItem('__init', '1');
    }
  });
  await page.goto(INDEX_HTML);
  await page.waitForFunction(() => typeof app !== 'undefined');
  await page.evaluate(() => { app.landing = false; });
  page.on('dialog', (d) => d.accept());
}

async function demo(page) {
  await page.evaluate(() => app.setDemoData());
  await page.waitForTimeout(50);
}

// 画面の色（class）と、データの性別が、すべての席で合っているか
async function colorsMatchData(page, scope) {
  return page.evaluate((scope) => {
    const bad = [];
    const result = scope === 'result';
    const names = result ? app.nextSeatsTable : app.seatsTable;
    const genders = result ? app.nextGenderTable : app.genderTable;
    const sel = result ? '[data-result-seat]' : '[data-seat]';
    document.querySelectorAll(sel).forEach((el) => {
      if (el.closest('.seat-move-leave-active')) return; // 消えかけ（表示されない）
      const [x, y] = el.getAttribute(result ? 'data-result-seat' : 'data-seat').split('-').map(Number);
      const name = names[y][x];
      const want = !name ? 'off-seats' : (genders[y][x] === 'female' ? 'female-seats' : 'male-seats');
      if (!el.classList.contains(want)) bad.push(`${x}-${y}:${name}:${want}`);
    });
    return bad;
  }, scope);
}

test.describe('男女の色分け', () => {
  test('名前のない席を間にはさんでも、色は席ごとの性別のまま（ずれない）', async ({ page }) => {
    await open(page);
    await demo(page);
    await page.evaluate(() => {
      app.writeStudentName(1, 0, '');
      app.writeStudentName(4, 2, '');
      app.writeStudentName(0, 5, '');
    });
    await page.waitForTimeout(50);
    expect(await colorsMatchData(page, 'current')).toEqual([]);
  });

  test('席替え後の色も、名前と同じ場所の性別で決まる（固定・前後の条件があっても）', async ({ page }) => {
    await open(page);
    await demo(page);
    await page.evaluate(() => {
      app.setConditions({ fixed: [['山田', 2, 3]], front: ['坂本'], back: ['中川'], leaders: ['別本', '平野'] });
    });
    for (let i = 0; i < 5; i++) {
      expect(await page.evaluate(() => app.changeSeats())).toBe(true);
      await page.waitForTimeout(30);
      expect(await colorsMatchData(page, 'result')).toEqual([]);
      const genderOfEveryone = await page.evaluate(() => {
        const truth = {};
        app.seatsTable.forEach((r, y) => r.forEach((n, x) => { truth[n] = app.genderTable[y][x]; }));
        let wrong = 0;
        app.nextSeatsTable.forEach((r, y) => r.forEach((n, x) => {
          if (n && app.nextGenderTable[y][x] !== truth[n]) wrong++;
        }));
        return wrong;
      });
      expect(genderOfEveryone).toBe(0);
    }
  });

  test('「前回の結果を復元」で、名前と男女がずれずに戻る', async ({ page }) => {
    await open(page);
    await demo(page);
    await page.evaluate(() => app.setConditions({ fixed: [['山田', 1, 2]], front: ['坂本', '浦山'] }));
    await page.evaluate(() => app.changeSeats());
    const saved = await page.evaluate(() => ({ seats: app.nextSeatsTable, genders: app.nextGenderTable }));
    await page.reload();
    await page.waitForFunction(() => typeof app !== 'undefined');
    await page.evaluate(() => { app.landing = false; });
    await page.evaluate(() => app.fetchLocalStorage());
    await page.waitForTimeout(50);
    const now = await page.evaluate(() => ({ seats: app.seatsTable, genders: app.genderTable, check: app.genderCheckSeats.length }));
    expect(now.seats).toEqual(saved.seats);
    expect(now.genders).toEqual(saved.genders);
    expect(now.check).toBe(0);
    expect(await colorsMatchData(page, 'current')).toEqual([]);
    // 戻した並びから、男女を固定してもう一度席替えできる
    expect(await page.evaluate(() => { app.isFixGender = true; return app.changeSeats(); })).toBe(true);
  });

  test('以前の版で性別が欠けて保存された結果も、欠けた席に印をつけて復元できる', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const names = [['a1', 'a2', 'a3'], ['b1', 'b2', 'b3'], ['c1', 'c2', 'c3']];
      const genders = [['female', '', 'female'], ['male', 'female', ''], ['', 'male', 'female']];
      localStorage.setItem('seatsTable', JSON.stringify(names));
      localStorage.setItem('genderTable', JSON.stringify(genders));
      localStorage.setItem('seatsSizeX', '3');
      localStorage.setItem('seatsSizeY', '3');
    });
    await page.evaluate(() => app.fetchLocalStorage());
    await page.waitForTimeout(50);
    const r = await page.evaluate(() => ({
      check: app.genderCheckSeats.slice().sort(),
      genders: app.genderTable,
      mode: app.seatInputMode,
    }));
    expect(r.check).toEqual(['0-2', '1-0', '2-1']);
    expect(r.genders.flat().every((g) => g === 'male' || g === 'female')).toBe(true);
    expect(r.mode).toBe('gender');
    expect(await page.locator('.seat-needs-check').count()).toBe(3);
  });

  test('「男女を設定」のときだけ、席のクリックで男女が切りかわる', async ({ page }) => {
    await open(page);
    await demo(page);
    await page.evaluate(() => { app.drawer = false; });
    const seat = page.locator('[data-seat="0-0"]');
    const before = await page.evaluate(() => app.genderTable[0][0]);
    await seat.click();
    expect(await page.evaluate(() => app.genderTable[0][0])).toBe(before);
    await page.getByRole('radio', { name: '男女を設定' }).click();
    await seat.click();
    const after = await page.evaluate(() => app.genderTable[0][0]);
    expect(after).not.toBe(before);
    await expect(seat).toHaveClass(after === 'female' ? /female-seats/ : /male-seats/);
    expect(await page.evaluate(() => app.genderCounts.male + app.genderCounts.female)).toBe(36);
  });

  test('同じ名前が2つあると、席替えせずに理由を出す', async ({ page }) => {
    await open(page);
    await demo(page);
    await page.evaluate(() => app.writeStudentName(1, 0, '別本'));
    await page.waitForTimeout(30);
    expect(await page.locator('.seat-duplicate').count()).toBe(2);
    const r = await page.evaluate(() => ({ ok: app.changeSeats(), reasons: app.errorReasons }));
    expect(r.ok).toBe(false);
    expect(r.reasons.join('')).toContain('別本');
  });

  test('チェックボックスの ON / OFF の絵が読みこまれている', async ({ page }) => {
    await open(page);
    const marks = await page.evaluate(() => [...document.querySelectorAll('.v-input--checkbox .v-icon')]
      .map((el) => getComputedStyle(el).getPropertyValue('--mdi-i').trim().length > 0));
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every(Boolean)).toBe(true);
  });
});

test.describe('席替え後の調整', () => {
  test('2つの席を順にタップすると入れ替わり、保存と案の記録にも入る', async ({ page }) => {
    await open(page);
    await demo(page);
    await page.evaluate(() => { app.changeSeats(); app.drawer = false; });
    await page.waitForTimeout(900);
    const before = await page.evaluate(() => ({ a: app.nextSeatsTable[0][0], b: app.nextSeatsTable[3][4], ga: app.nextGenderTable[0][0], gb: app.nextGenderTable[3][4] }));
    await page.locator('[data-result-seat="0-0"]').click();
    await page.locator('[data-result-seat="4-3"]').click();
    const after = await page.evaluate(() => ({
      a: app.nextSeatsTable[0][0], b: app.nextSeatsTable[3][4],
      ga: app.nextGenderTable[0][0], gb: app.nextGenderTable[3][4],
      saved: JSON.parse(localStorage.getItem('seatsTable')),
      savedGender: JSON.parse(localStorage.getItem('genderTable')),
      hist: app.resultHistory[app.historyIndex].seats,
    }));
    expect(after.a).toBe(before.b);
    expect(after.b).toBe(before.a);
    expect(after.ga).toBe(before.gb);
    expect(after.gb).toBe(before.ga);
    expect(after.saved[0][0]).toBe(before.b);
    expect(after.savedGender[0][0]).toBe(before.gb);
    expect(after.hist[0][0]).toBe(before.b);
    expect(await colorsMatchData(page, 'result')).toEqual([]);
  });

  test('席をつかんで動かすと入れ替わる', async ({ page }) => {
    await open(page);
    await demo(page);
    await page.evaluate(() => { app.changeSeats(); app.drawer = false; });
    await page.waitForTimeout(900);
    const before = await page.evaluate(() => ({ a: app.nextSeatsTable[0][0], b: app.nextSeatsTable[1][2] }));
    const from = await page.locator('[data-result-seat="0-0"]').boundingBox();
    const to = await page.locator('[data-result-seat="2-1"]').boundingBox();
    await page.mouse.move(from.x + 40, from.y + 40);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 60, { steps: 3 });
    await page.mouse.move(to.x + 40, to.y + 40, { steps: 8 });
    await page.mouse.up();
    const after = await page.evaluate(() => ({ a: app.nextSeatsTable[0][0], b: app.nextSeatsTable[1][2] }));
    expect(after).toEqual({ a: before.b, b: before.a });
  });

  test('前の案に戻れる（戻した案が保存される）', async ({ page }) => {
    await open(page);
    await demo(page);
    const first = await page.evaluate(() => { app.changeSeats(); return app.nextSeatsTable; });
    await page.evaluate(() => app.changeSeats());
    expect(await page.evaluate(() => app.historyLabel)).toBe('案 2 / 2');
    await page.evaluate(() => app.showHistory(0));
    const r = await page.evaluate(() => ({ now: app.nextSeatsTable, saved: JSON.parse(localStorage.getItem('seatsTable')), label: app.historyLabel }));
    expect(r.now).toEqual(first);
    expect(r.saved).toEqual(first);
    expect(r.label).toBe('案 1 / 2');
  });

  test('「この並びを今の座席にする」で、男女ごと今の座席に移る', async ({ page }) => {
    await open(page);
    await demo(page);
    const next = await page.evaluate(() => { app.changeSeats(); return { s: app.nextSeatsTable, g: app.nextGenderTable }; });
    await page.evaluate(() => app.applyResultToCurrent());
    await page.waitForTimeout(50);
    const cur = await page.evaluate(() => ({ s: app.seatsTable, g: app.genderTable }));
    expect(cur).toEqual(next);
  });
});

test.describe('保存・復元・使い方', () => {
  test('配置を呼び出すと、班の大きさと条件も戻る', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => {
      app.seatsSizeX = 8;
      app.seatsSizeY = 8;
      await app.$nextTick();
      app.groupSizeX = 4;
      app.groupSizeY = 2;
      app.writeStudentName(0, 0, 'テストA');
      app.writeStudentName(1, 0, 'テストB');
      app.setConditions({ front: ['テストA'], near: [['テストA', 'テストB', 0]] });
      app.saveArrangementName = '8x8';
      app.saveCurrentArrangement();
      app.seatsSizeX = 6;
      app.seatsSizeY = 6;
      await app.$nextTick();
      app.setConditions({});
    });
    await page.evaluate(() => app.loadArrangement(app.savedArrangements.find((a) => a.name === '8x8')));
    await page.waitForTimeout(50);
    const r = await page.evaluate(() => ({ x: app.seatsSizeX, y: app.seatsSizeY, gx: app.groupSizeX, gy: app.groupSizeY, c: app.getConditions() }));
    expect(r).toMatchObject({ x: 8, y: 8, gx: 4, gy: 2 });
    expect(r.c.front).toEqual(['テストA']);
    expect(r.c.near).toEqual([['テストA', 'テストB', 0]]);
  });

  test('前回の結果を復元すると、班の大きさも戻る', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => {
      app.seatsSizeX = 8;
      app.seatsSizeY = 8;
      await app.$nextTick();
      app.groupSizeX = 4;
      app.groupSizeY = 2;
      for (let i = 0; i < 10; i++) app.writeStudentName(i % 8, Math.floor(i / 8), 'n' + i);
      app.changeSeats();
    });
    await page.reload();
    await page.waitForFunction(() => typeof app !== 'undefined');
    await page.evaluate(() => { app.landing = false; });
    await page.evaluate(() => app.fetchLocalStorage());
    await page.waitForTimeout(50);
    expect(await page.evaluate(() => [app.seatsSizeX, app.groupSizeX, app.groupSizeY])).toEqual([8, 4, 2]);
  });

  test('使い方を途中で閉じても、入力していた名前と大きさが消えない', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => {
      app.seatsSizeX = 3;
      app.seatsSizeY = 2;
      await app.$nextTick();
      app.writeStudentName(0, 0, '自分の入力');
      app.toggleGender(0, 0);
    });
    await page.evaluate(() => app.startTutorial());
    await page.waitForSelector('.introjs-tooltip');
    await page.locator('.introjs-nextbutton').click();
    await page.locator('.introjs-nextbutton').click(); // ここでデモデータが入る
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => app.seatsSizeX)).toBe(6);
    await page.locator('.introjs-skipbutton').click();
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => ({ x: app.seatsSizeX, y: app.seatsSizeY, n: app.seatsTable[0][0], g: app.genderTable[0][0] }));
    expect(r).toEqual({ x: 3, y: 2, n: '自分の入力', g: 'female' });
  });
});

test.describe('条件', () => {
  test('選ぶと次の行が出て、× で消せる', async ({ page }) => {
    await open(page);
    await demo(page);
    await page.evaluate(() => { app.$set(app.frontConditions, 0, '山田'); });
    await page.waitForTimeout(30);
    expect(await page.evaluate(() => app.frontConditions)).toEqual(['山田', '']);
    await page.evaluate(() => { app.$set(app.fixConditions[0], 0, '坂本'); });
    await page.waitForTimeout(30);
    expect(await page.evaluate(() => app.fixConditions.length)).toBe(2);
    await page.evaluate(() => app.removeConditionRow('frontConditions', 0));
    await page.waitForTimeout(30);
    expect(await page.evaluate(() => app.frontConditions)).toEqual(['']);
  });

  test('1つの席に2人を固定すると、理由つきで止まる', async ({ page }) => {
    await open(page);
    await demo(page);
    const r = await page.evaluate(() => {
      app.setConditions({ fixed: [['山田', 1, 1], ['坂本', 1, 1]] });
      return { ok: app.changeSeats(), reasons: app.errorReasons };
    });
    expect(r.ok).toBe(false);
    expect(r.reasons.join('')).toContain('2人が固定');
  });

  test('男女を固定していても、男子を女子の席に固定できる（1席だけゆるめる）', async ({ page }) => {
    await open(page);
    await demo(page);
    const r = await page.evaluate(() => {
      app.isFixGender = true;
      app.setConditions({ fixed: [['山田', 1, 1]] });
      return { ok: app.changeSeats(), at: app.nextSeatsTable[0][0], notes: app.lastIgnored };
    });
    expect(r.ok).toBe(true);
    expect(r.at).toBe('山田');
    expect(r.notes.join('')).toContain('ゆるめました');
  });

  test('固定した2人どうしの「近づける」「班長」がぶつかると、理由つきで止まる', async ({ page }) => {
    await open(page);
    await demo(page);
    const near = await page.evaluate(() => {
      app.setConditions({ fixed: [['別本', 1, 1], ['高橋', 6, 6]], near: [['別本', '高橋', 0]] });
      return { ok: app.changeSeats(), reasons: app.errorReasons };
    });
    expect(near.ok).toBe(false);
    expect(near.reasons.join('')).toContain('近づける');
    const leaders = await page.evaluate(() => {
      app.setConditions({ fixed: [['別本', 1, 1], ['平野', 2, 2]], leaders: ['別本', '平野'] });
      return { ok: app.changeSeats(), reasons: app.errorReasons };
    });
    expect(leaders.ok).toBe(false);
    expect(leaders.reasons.join('')).toContain('同じ班');
  });

  test('「離す」で席の数を選ばないときは、となりにしない（1席以上）', async ({ page }) => {
    await open(page);
    await demo(page);
    for (let i = 0; i < 10; i++) {
      const d = await page.evaluate(() => {
        app.setConditions({ far: [['山田', '坂本', '']] });
        app.changeSeats();
        const pos = (n) => { for (let y = 0; y < 6; y++) { const x = app.nextSeatsTable[y].indexOf(n); if (x >= 0) return [x, y]; } return null; };
        const a = pos('山田');
        const b = pos('坂本');
        return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
      });
      expect(d).toBeGreaterThanOrEqual(2);
    }
  });

  test('名簿にいない人の条件は使わず、席替えは止めない', async ({ page }) => {
    await open(page);
    await demo(page);
    const r = await page.evaluate(() => {
      app.setConditions({ front: ['いない人'] });
      return { ok: app.changeSeats(), notes: app.lastIgnored };
    });
    expect(r.ok).toBe(true);
    expect(r.notes.join('')).toContain('いない人');
  });
});

test.describe('コピペで入力', () => {
  test('1行に1人なら「山田 太郎」を1人として読む', async ({ page }) => {
    await open(page);
    const r = await page.evaluate(() => {
      app.excelPasteText = '山田 太郎\n佐藤 花子(女)\n鈴木 一郎';
      app.pasteKeepSpaces = true;
      return app.parsedPaste.list;
    });
    expect(r).toEqual([
      { name: '山田 太郎', gender: '' },
      { name: '佐藤 花子', gender: 'female' },
      { name: '鈴木 一郎', gender: '' },
    ]);
  });

  test('Excel の座席表を貼ると、その並びと大きさで入る（通路の空列は飛ばす）', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => {
      app.excelPasteText = 'A\tB\t\tC\tD\nE\tF(女)\t\tG\tH\nI\tJ\t\tK\tL\n';
      await app.applyExcelPasteData();
    });
    await page.waitForTimeout(50);
    const r = await page.evaluate(() => ({ x: app.seatsSizeX, y: app.seatsSizeY, s: app.seatsTable, g: app.genderTable[1][1] }));
    expect(r.x).toBe(4);
    expect(r.y).toBe(3);
    expect(r.s).toEqual([['A', 'B', 'C', 'D'], ['E', 'F', 'G', 'H'], ['I', 'J', 'K', 'L']]);
    expect(r.g).toBe('female');
  });

  test('名簿の見出しの行や出席番号は、名前として入れない', async ({ page }) => {
    await open(page);
    const r = await page.evaluate(() => {
      const out = {};
      app.excelPasteText = '番号\t氏名\t性別\n1\t山田\t男\n２\t田中\t女性\n';
      out.roster = app.parsedPaste.list;
      app.excelPasteText = '1\t山田\n2\t田中\n';
      out.noGender = app.parsedPaste.list.map((t) => t.name);
      app.excelPasteText = '1 山田 2 田中(女)';
      out.list = app.parsedPaste.list;
      return out;
    });
    expect(r.roster).toEqual([{ name: '山田', gender: 'male' }, { name: '田中', gender: 'female' }]);
    expect(r.noGender).toEqual(['山田', '田中']);
    expect(r.list).toEqual([{ name: '山田', gender: '' }, { name: '田中', gender: 'female' }]);
  });

  test('名簿（出席番号・名前・性別の列）を貼ると、男女も入る', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => {
      app.excelPasteText = '1\t青木\t男\n2\t井上\t女\n3\t上田\t女\n';
      await app.applyExcelPasteData();
    });
    await page.waitForTimeout(50);
    const r = await page.evaluate(() => ({ s: app.seatsTable[0].slice(0, 3), g: app.genderTable[0].slice(0, 3), mode: app.seatInputMode }));
    expect(r.s).toEqual(['青木', '井上', '上田']);
    expect(r.g).toEqual(['male', 'female', 'female']);
    // 全員に男女の印があったので、「男女を設定」へは切りかえない
    expect(r.mode).toBe('name');
  });
});

test.describe('外部への通信', () => {
  test('開いて、席替えして、名前を入れても、外へ何も送らない', async ({ page }) => {
    const external = [];
    page.on('request', (r) => {
      if (/^(https?|wss?):/.test(r.url())) external.push(r.url());
    });
    await page.route(/^https?:/, (r) => r.abort());
    await open(page);
    await demo(page);
    await page.getByRole('button', { name: '席替え', exact: true }).first().click();
    await page.waitForFunction(() => app.nextSeatsTable.flat().some((n) => n));
    await page.locator('[data-seat="0-0"]').fill('検査太郎');
    await page.locator('[data-seat="0-0"]').press('Enter');
    await page.waitForTimeout(500);
    expect(external).toEqual([]);
    expect(await page.evaluate(() => typeof window.gtag)).toBe('undefined');
  });
});
