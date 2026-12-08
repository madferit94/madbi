import { execFile } from 'node:child_process';
import { withPythonSlot } from './python-slots.mjs';

const interpreter = '/Library/Developer/CommandLineTools/usr/bin/python3';
// Only this fixed program is executable. The saved expression is parsed as data.
const program = `
import ast, json, sys
qty = (2, 5, 4)

def calculate(node):
    if isinstance(node, ast.Constant) and type(node.value) is int and abs(node.value) <= 1000000:
        return node.value
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub)):
        left, right = calculate(node.left), calculate(node.right)
        return left + right if isinstance(node.op, ast.Add) else left - right
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ("sum", "len"):
        if not node.keywords and len(node.args) == 1 and isinstance(node.args[0], ast.Name):
            if node.args[0].id != "qty":
                raise ValueError("합성 입력 이름은 qty입니다.")
            return sum(qty) if node.func.id == "sum" else len(qty)
    raise ValueError("지원 범위는 정수, sum(qty), len(qty), 덧셈과 뺄셈입니다.")

try:
    tree = ast.parse(sys.stdin.buffer.read().decode("utf-8").strip(), mode="eval")
    print(json.dumps({"value": calculate(tree.body)}))
except SyntaxError:
    print(json.dumps({"error": "Python 식의 문법을 확인해 주세요."}))
except ValueError as error:
    print(json.dumps({"error": str(error)}))
`;

export async function runPythonSample(content) {
  if (Buffer.byteLength(content, 'utf8') > 512) return { error: '저장 식은 UTF-8 512바이트까지 지원합니다.' };
  return withPythonSlot(() => new Promise((resolve, reject) => {
    const child = execFile(interpreter, ['-I', '-S', '-B', '-c', program], {
      cwd: '/', env: {}, timeout: 5000, maxBuffer: 4096,
    }, (error, output) => {
      if (error) return reject(error);
      try { resolve(JSON.parse(output)); } catch (parseError) { reject(parseError); }
    });
    child.stdin.on('error', () => {}); // Process exit is handled above.
    child.stdin.end(content, 'utf8');
  }));
}
