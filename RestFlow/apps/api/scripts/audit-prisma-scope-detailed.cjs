#!/usr/bin/env node
/* Method-level static classification. This is an audit aid, not a proof of RLS safety. */
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../src');
const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (full.endsWith('.ts') && !full.endsWith('.spec.ts')) files.push(full);
  }
}
walk(root);
const calls = [];
function methodName(node, source) {
  if (node.name && node.name.getText) return node.name.getText(source);
  if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) return node.parent.name.text;
  return null;
}
function isTenantWrapperCallback(fn) {
  const call = fn.parent;
  if (!ts.isCallExpression(call) || call.arguments.length < 3 || call.arguments[2] !== fn) return false;
  const expr = call.expression;
  const name = ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : '';
  return name === 'withTenantDatabaseScope';
}
for (const file of files) {
  const sourceText = fs.readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  function visit(node, stack = [], method = '(module scope)') {
    let currentMethod = method;
    if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
      currentMethod = methodName(node, source) || method;
    }
    if (ts.isCallExpression(node) || ts.isTaggedTemplateExpression(node)) {
      const access = ts.isCallExpression(node) ? node.expression : node.tag;
      if (ts.isPropertyAccessExpression(access)) {
        const target = access.expression;
        const targetText = target.getText(source);
        const base = ['this.prisma', 'this.controlPrisma', 'prisma'].includes(targetText)
          ? targetText
          : ts.isPropertyAccessExpression(target) ? target.expression.getText(source) : targetText;
        if (['this.prisma', 'this.controlPrisma', 'prisma'].includes(base)) {
          const wrapped = stack.some(isTenantWrapperCallback);
          let classification;
          if (base === 'this.controlPrisma') classification = 'CONTROL_PLANE_REVIEW_GRANTS';
          else if (wrapped) classification = 'GLOBAL_PRISMA_INSIDE_TENANT_WRAPPER_UNSAFE';
          else classification = 'DIRECT_TENANT_PRISMA_UNSCOPED_CANDIDATE';
          calls.push({
            file: path.relative(root, file).replaceAll(path.sep, '/'),
            line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
            method: currentMethod,
            connection: base,
            model: ts.isPropertyAccessExpression(target) ? target.name.text : '$client',
            operation: access.name?.text || access.getText(source),
            classification,
          });
        }
      }
    }
    const nextStack = (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) ? [...stack, node] : stack;
    ts.forEachChild(node, child => visit(child, nextStack, currentMethod));
  }
  visit(source);
}
calls.sort((a,b) => a.file.localeCompare(b.file) || a.line-b.line);
const summary = Object.fromEntries([...new Set(calls.map(x => x.classification))].sort().map(k => [k, calls.filter(x => x.classification === k).length]));
const output = process.argv[2] || path.resolve(root, '../docs/PRISMA_TENANT_ACCESS_CLASSIFIED.json');
fs.writeFileSync(output, JSON.stringify({ generatedAt: new Date().toISOString(), candidateCount: calls.length, files: [...new Set(calls.map(x => x.file))].length, summary, calls }, null, 2));
console.log(`Prisma direct-call candidates: ${calls.length} across ${new Set(calls.map(x => x.file)).size} files`);
console.log(summary);
