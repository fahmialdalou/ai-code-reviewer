import ts from 'typescript';

export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

export function calleeName(call: ts.CallExpression): string | undefined {
  const expression = call.expression;
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

export function receiverText(call: ts.CallExpression): string | undefined {
  const expression = call.expression;
  if (ts.isPropertyAccessExpression(expression)) return expression.expression.getText();
  return undefined;
}

export function isInside(
  node: ts.Node,
  predicate: (ancestor: ts.Node) => boolean,
  stop?: (ancestor: ts.Node) => boolean,
): boolean {
  let current = node.parent as ts.Node | undefined;
  while (current) {
    if (predicate(current)) return true;
    if (stop?.(current)) return false;
    current = current.parent;
  }
  return false;
}

export const isFunctionBoundary = (node: ts.Node): boolean =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node);

export const isLoop = (node: ts.Node): boolean =>
  ts.isForStatement(node) ||
  ts.isForOfStatement(node) ||
  ts.isForInStatement(node) ||
  ts.isWhileStatement(node) ||
  ts.isDoStatement(node);

export const isTestFile = (path: string): boolean => /(\.|\/)(test|spec)\.[cm]?[jt]sx?$|__tests__\//.test(path);
