/**
 * "Save before closing?": the decision logic behind the window's close button.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createCloseGuard, closeText, DEFAULT_CLOSE_TEXT, type CloseChoice } from '../main/close-guard';
import { reviewedLangs } from '../shared/languages';

/** A window whose close button runs the guard, as BrowserWindow 'close' does. */
function fakeWindow(answer: () => Promise<CloseChoice>, save: () => Promise<boolean> = async () => true) {
  const w = { closed: false, asked: 0, saves: 0, press: async () => {} };
  const guard = createCloseGuard({
    ask: () => { w.asked++; return answer(); },
    save: () => { w.saves++; return save(); },
    close: () => { w.closed = true; },
  });
  w.press = async () => {
    let prevented = false;
    const done = guard.onClose({ preventDefault: () => { prevented = true; } });
    if (!prevented) w.closed = true;
    await done;
  };
  return { w, guard };
}

test('closes without asking when everything is saved', async () => {
  const { w } = fakeWindow(async () => 'cancel');
  await w.press();
  assert.equal(w.asked, 0);
  assert.equal(w.closed, true);
});

test('Cancel keeps the window open, and the next close asks again', async () => {
  const { w, guard } = fakeWindow(async () => 'cancel');
  guard.setUnsaved(true);
  await w.press();
  assert.deepEqual([w.closed, w.saves, w.asked], [false, 0, 1]);
  await w.press();
  assert.equal(w.asked, 2);
});

test("Don't save closes without saving", async () => {
  const { w, guard } = fakeWindow(async () => 'discard');
  guard.setUnsaved(true);
  await w.press();
  assert.deepEqual([w.asked, w.closed, w.saves], [1, true, 0]);
});

test('Save saves first, then closes', async () => {
  const { w, guard } = fakeWindow(async () => 'save');
  guard.setUnsaved(true);
  await w.press();
  assert.deepEqual([w.closed, w.saves], [true, 1]);
});

test('stays open when the save is cancelled or fails', async () => {
  for (const save of [async () => false, async () => { throw new Error('disk full'); }]) {
    const { w, guard } = fakeWindow(async () => 'save', save);
    guard.setUnsaved(true);
    await w.press();
    assert.deepEqual([w.closed, w.saves], [false, 1]);
    await w.press();
    assert.equal(w.asked, 2);
  }
});

test('a second close while the question is open does not ask twice or close', async () => {
  let reply: (c: CloseChoice) => void = () => {};
  const { w, guard } = fakeWindow(() => new Promise((r) => { reply = r; }));
  guard.setUnsaved(true);
  const first = w.press();
  await w.press();
  assert.deepEqual([w.asked, w.closed], [1, false]);
  reply('cancel');
  await first;
  assert.equal(w.closed, false);
});

test('a save that never finishes does not trap the window', async () => {
  const answers: CloseChoice[] = ['save', 'discard'];
  const { w, guard } = fakeWindow(async () => answers.shift()!, () => new Promise(() => {}));
  guard.setUnsaved(true);
  void w.press();
  await new Promise((r) => setImmediate(r));
  assert.equal(w.closed, false);
  await w.press();
  assert.deepEqual([w.asked, w.closed], [2, true]);
});

test('New, Open and Recent get the same question, only when something is unsaved', async () => {
  const { w, guard } = fakeWindow(async () => 'save');
  assert.equal(await guard.question(), 'discard');
  assert.equal(w.asked, 0);
  guard.setUnsaved(true);
  assert.equal(await guard.question(), 'save');
  assert.deepEqual([w.asked, w.closed], [1, false]);
});

test('only one question is open at a time', async () => {
  let reply: (c: CloseChoice) => void = () => {};
  const { w, guard } = fakeWindow(() => new Promise((r) => { reply = r; }));
  guard.setUnsaved(true);
  const first = guard.question();
  assert.equal(await guard.question(), 'cancel');
  await w.press();
  assert.deepEqual([w.asked, w.closed], [1, false]);
  reply('discard');
  assert.equal(await first, 'discard');
});

test('missing or invalid message text falls back to English', () => {
  assert.deepEqual(closeText(undefined), DEFAULT_CLOSE_TEXT);
  assert.equal(closeText({ message: 7, save: '', cancel: 'Annuler' }).message, 'Save before closing?');
  assert.equal(closeText({ message: 7, save: '', cancel: 'Annuler' }).save, 'Save');
  assert.equal(closeText({ cancel: 'Annuler' }).cancel, 'Annuler');
});

test('the message is translated in every language', () => {
  const dir = path.join(__dirname, '../../src/renderer/i18n');
  for (const f of fs.readdirSync(dir)) {
    const c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const k of ['close.message', 'close.detail', 'close.discard']) assert.ok(c[k], `${f} ${k}`);
    assert.match(c['close.detail'], /\{name\}/, f);
  }
});

test('only reviewed languages are offered; English is always there', () => {
  const all = [{ code: 'en' }, { code: 'ar' }, { code: 'fr' }];
  assert.deepEqual(reviewedLangs(all, (c) => (c === 'fr' ? 'APPROVED' : 'DRAFT')).map((l) => l.code), ['en', 'fr']);
});

test('in this build every catalogue except English is an unreviewed draft', () => {
  const dir = path.join(__dirname, '../../src/renderer/i18n');
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 18);
  const status = (code: string) => JSON.parse(fs.readFileSync(path.join(dir, `${code}.json`), 'utf8'))._meta.status as string;
  const all = files.map((f) => ({ code: f.replace('.json', '') }));
  assert.deepEqual(reviewedLangs(all, status).map((l) => l.code), ['en']);
});
