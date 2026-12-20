import { readFile } from 'node:fs/promises';
import type { Db } from '../db';

export async function importProducts(db: Db, path: string): Promise<number> {
  const text = await readFile(path, 'utf8');
  const rows = text.trim().split('\n').slice(1).map((line) => line.split(','));
  await db.product.createMany({
    data: rows.map(([sku, title, price]) => ({ sku, title, priceCents: Math.round(Number(price) * 100) })),
  });
  return rows.length;
}
