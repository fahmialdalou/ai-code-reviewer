import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/rules/engine.js';
import { fileWithAdded } from '../helpers.js';

const failOnRuleError = (ruleId: string, error: unknown) => {
  throw new Error(`rule ${ruleId} crashed: ${String(error)}`);
};

const ids = (path: string, code: string, added: number[] | 'all' = 'all') =>
  runRules(fileWithAdded(path, code, added), {}, undefined, failOnRuleError).map(
    (result) => `${result.rule.id}@${String(result.hit.line)}`,
  );

describe('AST rules', () => {
  it('flags async callbacks passed to forEach, but not map or for...of', () => {
    expect(ids('a.ts', 'items.forEach(async (item) => { await save(item); });')).toEqual(['async-foreach@1']);
    expect(ids('a.ts', 'await Promise.all(items.map(async (item) => save(item)));')).toEqual([]);
    expect(ids('a.ts', 'items.forEach((item) => save(item));')).toEqual([]);
  });

  it('flags SQL built by interpolation but not parameterised or tagged queries', () => {
    expect(ids('a.ts', 'db.query(`SELECT * FROM users WHERE id = ${id}`);')).toEqual(['sql-interpolation@1']);
    expect(ids('a.ts', "db.query('DELETE FROM users WHERE id = ' + id);")).toEqual(['sql-interpolation@1']);
    expect(ids('a.ts', "db.query('SELECT * FROM users WHERE id = $1', [id]);")).toEqual([]);
    expect(ids('a.ts', 'prisma.$queryRaw`SELECT * FROM users WHERE id = ${id}`;')).toEqual([]);
    expect(ids('a.ts', 'logger.info(`select ${count} items`);')).toEqual([]);
  });

  it('flags unsanitised HTML sinks', () => {
    expect(ids('a.tsx', 'const x = <div dangerouslySetInnerHTML={{ __html: html }} />;')).toEqual(['unsafe-html@1']);
    expect(ids('a.tsx', 'const x = <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />;')).toEqual(
      [],
    );
    expect(ids('a.ts', 'element.innerHTML = userInput;')).toEqual(['unsafe-html@1']);
    expect(ids('a.ts', "element.innerHTML = '';")).toEqual([]);
  });

  it('flags empty catch blocks unless they explain themselves', () => {
    expect(ids('a.ts', 'try { run(); } catch {}')).toEqual(['empty-catch@1']);
    expect(ids('a.ts', 'try { run(); } catch { /* optional cache, safe to ignore */ }')).toEqual([]);
  });

  it('flags JSON.parse outside a try block, including inside nested callbacks', () => {
    expect(ids('a.ts', 'const data = JSON.parse(raw);')).toEqual(['unguarded-json-parse@1']);
    expect(ids('a.ts', 'try { const data = JSON.parse(raw); } catch (e) { handle(e); }')).toEqual([]);
    expect(ids('a.ts', 'try { items.map((raw) => JSON.parse(raw)); } catch (e) { handle(e); }')).toEqual([
      'unguarded-json-parse@1',
    ]);
    expect(ids('a.ts', "const fixed = JSON.parse('{}');")).toEqual([]);
  });

  it('flags fetch calls without an abort signal', () => {
    expect(ids('a.ts', 'await fetch(url);')).toEqual(['fetch-without-timeout@1']);
    expect(ids('a.ts', "await fetch(url, { method: 'POST' });")).toEqual(['fetch-without-timeout@1']);
    expect(ids('a.ts', 'await fetch(url, { signal: AbortSignal.timeout(5000) });')).toEqual([]);
    expect(ids('a.ts', 'await fetch(url, options);')).toEqual([]);
  });

  it('reports await-in-loop once per loop and ignores for await', () => {
    expect(ids('a.ts', 'for (const id of ids) {\n  await a(id);\n  await b(id);\n}')).toEqual(['await-in-loop@2']);
    expect(ids('a.ts', 'for await (const row of stream) {\n  await save(row);\n}')).toEqual([]);
    expect(ids('a.ts', 'for (const id of ids) {\n  queue.push(async () => { await a(id); });\n}')).toEqual([]);
  });

  it('flags async useEffect callbacks', () => {
    expect(ids('a.tsx', 'useEffect(async () => { await load(); }, []);')).toEqual(['async-use-effect@1']);
    expect(ids('a.tsx', 'useEffect(() => { void load(); }, []);')).toEqual([]);
  });

  it('flags hardcoded credentials outside tests', () => {
    const key = `const key = '${['sk', 'live', 'a1B2'.repeat(6)].join('_')}';`;
    expect(ids('src/pay.ts', key)).toEqual(['hardcoded-secret@1']);
    expect(ids('src/pay.test.ts', key)).toEqual([]);
  });

  it('flags explicit any once per line and console.log outside scripts', () => {
    expect(ids('a.ts', 'const a: any = b as any;')).toEqual(['explicit-any@1']);
    expect(ids('src/a.ts', "console.log('x');")).toEqual(['console-log@1']);
    expect(ids('scripts/seed.ts', "console.log('x');")).toEqual([]);
  });

  it('only reports problems on lines the change added', () => {
    const code = 'const a = JSON.parse(x);\nconst b = JSON.parse(y);';
    expect(ids('a.ts', code, [2])).toEqual(['unguarded-json-parse@2']);
  });

  it('skips files it cannot parse as JavaScript or TypeScript', () => {
    expect(runRules(fileWithAdded('README.md', 'items.forEach(async () => {})'))).toEqual([]);
  });

  it('respects rule settings', () => {
    const file = fileWithAdded('a.ts', 'const data = JSON.parse(raw);');
    expect(runRules(file, { 'unguarded-json-parse': { enabled: false } })).toEqual([]);
  });
});
