/**
 * Linux packaging: the places where the app must behave differently from Windows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { reportFolder, withExtension } from '../main/linux-paths';
import { checkFolder } from '../shared/batch/settings-store';

test('reports open from Documents on Linux, where a snap browser can read them', () => {
  assert.equal(reportFolder('linux', '/home/u/Documents', '/tmp'), path.join('/home/u/Documents', 'Barcode Studio Reports'));
});

test('reports still open from the temp folder on Windows', () => {
  assert.equal(reportFolder('win32', 'C:\\Users\\u\\Documents', 'C:\\Temp'), 'C:\\Temp');
});

test('a saved name always gets its file ending, once', () => {
  assert.equal(withExtension('/d/myproj', ['bsproj']), '/d/myproj.bsproj');
  assert.equal(withExtension('/d/Label v1.2', ['bsproj']), '/d/Label v1.2.bsproj');
  assert.equal(withExtension('/d/My.BSPROJ', ['bsproj']), '/d/My.BSPROJ');
  assert.equal(withExtension('/d/a.jpeg', ['jpg', 'jpeg']), '/d/a.jpeg');
  assert.equal(withExtension('/d/a', ['*']), '/d/a');
});

test('the folder hint shows a path of the system the app runs on', () => {
  const { message } = checkFolder('');
  assert.equal(message.includes('D:\\'), process.platform === 'win32');
});

test('deb install script always lets the Chromium sandbox start', () => {
  const script = fs.readFileSync(path.join(__dirname, '..', '..', 'build', 'linux', 'after-install.sh'), 'utf8');
  assert.match(script, /chmod 4755 .*chrome-sandbox/);
  assert.doesNotMatch(script, /chmod 0755/);
});
