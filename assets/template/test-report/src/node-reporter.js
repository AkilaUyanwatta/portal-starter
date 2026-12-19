/**
 * A node:test reporter that writes the whole run as one JSON document:
 * { files: { "<absolute path>": [node, …] } }, where a node is
 * { name, kind: 'suite' | 'test', status, durationMs, skipReason?, error?, children? }.
 *
 * The runner reports a test when it finishes, so children arrive before their
 * parent. Each finished test is parked at its nesting level until its parent
 * finishes and collects it. Files run in parallel, so the parking is per file.
 */
const errorOf = (error) => {
  if (!error) return undefined;
  const cause = error.cause ?? error;
  return {
    failureType: error.failureType,
    message: String(cause?.message ?? error.message ?? error),
    stack: typeof cause?.stack === 'string' ? cause.stack.split('\n').slice(1, 6).join('\n') : undefined,
  };
};

export default async function* jsonReporter(source) {
  const files = {};
  const parked = {}; // file -> nesting level -> finished nodes waiting for their parent

  for await (const event of source) {
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const data = event.data;
    const file = data.file ?? '(unknown file)';
    const levels = (parked[file] ??= []);
    const children = levels[data.nesting + 1] ?? [];
    levels[data.nesting + 1] = [];

    const node = {
      name: data.name,
      kind: data.details?.type === 'suite' ? 'suite' : 'test',
      status: data.todo ? 'todo' : data.skip ? 'skipped' : event.type === 'test:pass' ? 'passed' : 'failed',
      durationMs: data.details?.duration_ms ?? 0,
    };
    if (typeof data.skip === 'string') node.skipReason = data.skip;
    if (typeof data.todo === 'string') node.skipReason = data.todo;
    if (event.type === 'test:fail') node.error = errorOf(data.details?.error);
    if (children.length) node.children = children;

    (levels[data.nesting] ??= []).push(node);
    if (data.nesting === 0) files[file] = levels[0];
  }

  yield JSON.stringify({ files });
}
