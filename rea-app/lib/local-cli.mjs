import { constants } from 'node:fs';
import { access, lstat } from 'node:fs/promises';

// Fixed system installation paths only. Do not follow a link to an unknown target.
export async function checkExecutable(path) {
  try {
    const entry = await lstat(path);
    if (entry.isSymbolicLink()) return 'unverified';
    if (!entry.isFile()) return 'not_executable';
    try {
      await access(path, constants.X_OK);
      return 'executable';
    } catch (error) {
      if (error.code === 'EACCES') return 'not_executable';
      throw error;
    }
  } catch (error) {
    return ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'not_found' : 'unverified';
  }
}

// Discovery only; never execute a candidate as part of detection.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { realpath } from 'node:fs/promises';
const local = (...parts) => join(homedir(), '.local', ...parts);
const userBins = {Codex:'codex', 'Claude Code':'claude', Antigravity:'agy'};
async function checkLocalBin(name) {
  const path = local('bin', userBins[name]);
  const state = await checkExecutable(path);
  if (state !== 'unverified') return state;
  try {
    const target = await realpath(path);
    const known = name === 'Codex' ? target === local('lib/node_modules/@openai/codex/bin/codex.js') : name === 'Claude Code' && target.startsWith(local('share/claude/versions') + '/') && /^\d+\.\d+\.\d+$/.test(target.slice(local('share/claude/versions').length + 1));
    return known ? await checkExecutable(target) : 'unverified';
  } catch { return 'unverified'; }
}
const candidates = [
  ['Antigravity', ['/opt/homebrew/bin/agy', '/usr/local/bin/agy']],
  ['Codex', ['/Applications/Codex.app/Contents/Resources/codex', '/opt/homebrew/bin/codex', '/usr/local/bin/codex']],
  ['Claude Code', ['/opt/homebrew/bin/claude', '/usr/local/bin/claude']],
  ['OpenCode', ['/opt/homebrew/bin/opencode', '/usr/local/bin/opencode']],
];

export async function checkLocalCandidates() {
  const nativeJSON = process.env.MADBI_NATIVE_CLI_STATES;
  let nativeStates;
  if (nativeJSON !== undefined) {
    try { nativeStates = JSON.parse(nativeJSON); } catch { nativeStates = null; }
  }
  return Promise.all(candidates.map(async ([name, paths]) => {
    const results = await Promise.all(paths.map(checkExecutable));
    if (Object.hasOwn(userBins, name)) {
      if (nativeJSON === undefined) results.push(await checkLocalBin(name));
      else {
        const state = nativeStates?.[name];
        results.push(['executable', 'not_executable', 'not_found', 'unverified'].includes(state) ? state : 'unverified');
      }
    }
    const status = ['executable', 'unverified', 'not_executable', 'not_found'].find(s => results.includes(s));
    return { name, status };
  }));
}
