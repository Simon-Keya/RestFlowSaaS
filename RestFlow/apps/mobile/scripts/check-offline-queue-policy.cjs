#!/usr/bin/env node
/* Static contract check: mobile enqueue callsites must match the explicit queue allowlist and Nest routes. */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const mobileRoot = path.resolve(__dirname, '../src');
const apiRoot = path.resolve(__dirname, '../../api/src');
function parse(file) {
  const text = fs.readFileSync(file, 'utf8');
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}
function property(obj, name) {
  return obj.properties.find(p => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name?.getText(obj.getSourceFile()).replace(/["']/g, '') === name);
}
function initializer(p) {
  if (!p) return null;
  if (ts.isPropertyAssignment(p)) return p.initializer;
  if (ts.isShorthandPropertyAssignment(p)) return p.name;
  return null;
}
function literal(node) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}
function walk(dir, out=[]) {
  for (const ent of fs.readdirSync(dir, {withFileTypes:true})) {
    const full=path.join(dir,ent.name);
    if (ent.isDirectory()) walk(full,out);
    else if (full.endsWith('.ts') && !full.endsWith('.d.ts')) out.push(full);
  }
  return out;
}
const queueFile = path.join(mobileRoot,'lib/offline/queueManager.ts');
const queueSource = parse(queueFile);
let allowObject = null;
function findAllow(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'allowed' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) allowObject=node.initializer;
  ts.forEachChild(node,findAllow);
}
findAllow(queueSource);
if (!allowObject) throw new Error('Could not find QueueManager exact endpoint allowlist');
const allow = new Map();
for (const p of allowObject.properties) {
  if (!ts.isPropertyAssignment(p) || !ts.isArrayLiteralExpression(p.initializer)) continue;
  const module = p.name.getText(queueSource).replace(/["']/g,'');
  allow.set(module,p.initializer.elements.map(literal));
}
const endpointSource = parse(path.join(mobileRoot,'api/endpoints.ts'));
let posEndpoint = null;
function findPosEndpoint(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'API_ENDPOINTS' && node.initializer && ts.isObjectLiteralExpression(ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer)) {
    const endpointObject=ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer;
    const p=property(endpointObject,'POS_CREATE_ORDER'); if (p) posEndpoint=literal(p.initializer);
  }
  ts.forEachChild(node,findPosEndpoint);
}
findPosEndpoint(endpointSource);
const routeSet = new Set();
for (const file of walk(apiRoot)) {
  const source=parse(file);
  function visit(node) {
    if (ts.isClassDeclaration(node)) {
      let prefix='';
      for (const d of node.modifiers||[]) if (ts.isDecorator(d) && ts.isCallExpression(d.expression) && d.expression.expression.getText(source)==='Controller') prefix=literal(d.expression.arguments[0])||'';
      for (const member of node.members) {
        if (!member.modifiers) continue;
        for (const d of member.modifiers) {
          if (!ts.isDecorator(d) || !ts.isCallExpression(d.expression)) continue;
          const verb=d.expression.expression.getText(source);
          if (verb==='Post') routeSet.add('/'+[prefix,literal(d.expression.arguments[0])||''].filter(Boolean).join('/').replace(/^\//,''));
        }
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(source);
}
const callsites=[];
for (const file of walk(path.join(mobileRoot,'features'))) {
  const source=parse(file);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text==='addAction' && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) {
      const obj=node.arguments[0];
      const get=(k)=>initializer(property(obj,k));
      const module=literal(get('module'));
      const method=literal(get('method'));
      let endpoint=literal(get('endpoint'));
      if (!endpoint && get('endpoint')?.getText(source)==='API_ENDPOINTS.POS_CREATE_ORDER') endpoint=posEndpoint;
      const key=get('idempotencyKey');
      const rel=path.relative(mobileRoot,file).replaceAll(path.sep,'/');
      if (!module || !method || !endpoint || !key) throw new Error(`${rel}: offline action requires literal module/method/endpoint and idempotencyKey`);
      if (method!=='POST' || !(allow.get(module)||[]).includes(endpoint)) throw new Error(`${rel}: ${module} ${method} ${endpoint} is not allowed by QueueManager`);
      if (!routeSet.has(endpoint)) throw new Error(`${rel}: queued endpoint ${endpoint} has no matching NestJS @Post route`);
      callsites.push({file:rel,module,method,endpoint});
    }
    ts.forEachChild(node,visit);
  }
  visit(source);
}
console.log(`Offline queue policy passed: ${callsites.length} enqueue callsites match module/method/allowlist and NestJS POST routes.`);
for (const c of callsites) console.log(`- ${c.module} ${c.method} ${c.endpoint} (${c.file})`);
