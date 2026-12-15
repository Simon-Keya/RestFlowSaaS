#!/usr/bin/env node
/* Static inventory only: a Prisma call is a review candidate, not proof of a vulnerability. */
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
for (const file of files) {
  const sourceText = fs.readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  function visit(node, enclosing = '(module scope)') {
    let method = enclosing;
    if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
      method = node.name?.getText(source) || (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : '(anonymous)');
    }
    const access = ts.isCallExpression(node) ? node.expression
      : ts.isTaggedTemplateExpression(node) ? node.tag : null;
    if (access && ts.isPropertyAccessExpression(access)) {
      const operation = access.name.text;
      const target = access.expression;
      const directBase = target.getText(source);
      const modelBase = ts.isPropertyAccessExpression(target) ? target.expression.getText(source) : '';
      const connection = ['this.prisma', 'this.controlPrisma', 'prisma'].includes(directBase)
        ? directBase
        : ['this.prisma', 'this.controlPrisma', 'prisma'].includes(modelBase) ? modelBase : null;
      if (connection) {
        calls.push({
          file: path.relative(root, file).replaceAll(path.sep, '/'),
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          method,
          connection,
          model: connection === directBase ? '$client' : target.name.text,
          operation,
        });
      }
    }
    ts.forEachChild(node, child => visit(child, method));
  }
  visit(source);
}
calls.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
const output = process.argv[2] || path.resolve(root, '../docs/PRISMA_TENANT_ACCESS_CANDIDATES.json');
fs.writeFileSync(output, JSON.stringify({ generatedAt: new Date().toISOString(), candidateCount: calls.length, files: [...new Set(calls.map(x => x.file))].length, calls }, null, 2));
console.log(`Prisma call candidates: ${calls.length} across ${new Set(calls.map(x => x.file)).size} files`);
