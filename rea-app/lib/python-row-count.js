import { execFile } from 'node:child_process';

import { withPythonSlot } from './python-slots.mjs';

const interpreter = '/Library/Developer/CommandLineTools/usr/bin/python3';
const program = 'import json, sys\nrows = json.load(sys.stdin.buffer)\nprint(len(rows))';

export function pythonRowCount(rows) {
  return withPythonSlot(() => executePython(rows));
}

function executePython(rows) {
  const input = JSON.stringify(rows);
  return new Promise((resolve, reject) => {
    let inputError;
    const child = execFile(interpreter, ['-I', '-S', '-B', '-c', program], {
      cwd: '/', env: {}, shell: false, timeout: 5000, maxBuffer: 1024,
    }, (error, stdout) => {
      if (error || inputError) return reject(error || inputError);
      if (!/^(0|[1-9]\d*)\n$/.test(stdout)) return reject(new Error('Invalid Python output'));
      const count = Number(stdout.trim());
      if (!Number.isSafeInteger(count)) return reject(new Error('Invalid count'));
      resolve(count);
    });
    // Keep the slot until execFile reports completion, even if the pipe closes early.
    child.stdin.on('error', error => { inputError = error; });
    child.stdin.end(input);
  });
}
