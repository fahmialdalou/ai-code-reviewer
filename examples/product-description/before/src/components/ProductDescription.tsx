import type { Product } from '../types';

type Props = { product: Product };

export function ProductDescription({ product }: Props) {
  return (
    <section aria-labelledby="description-heading">
      <h2 id="description-heading">Details</h2>
      <p>{product.description}</p>
    </section>
  );
}
