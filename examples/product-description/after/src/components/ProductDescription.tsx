import { useEffect, useState } from 'react';
import type { Product, Review } from '../types';

type Props = { product: Product; related: Product[] };

export function ProductDescription({ product, related }: Props) {
  const [highlights, setHighlights] = useState<Review[]>([]);

  useEffect(async () => {
    const latest: Review[] = [];
    for (const item of related) {
      const response = await fetch(`/api/products/${item.handle}/reviews?limit=1`);
      const data: any = await response.json();
      latest.push(data.reviews[0]);
    }
    console.log('loaded review highlights', latest.length);
    setHighlights(latest);
  }, [related]);

  return (
    <section aria-labelledby="description-heading">
      <h2 id="description-heading">Details</h2>
      <div className="prose" dangerouslySetInnerHTML={{ __html: product.descriptionHtml }} />
      {highlights.length > 0 && (
        <ul className="highlights">
          {highlights.map((review) => (
            <li key={review.id}>{review.rating > 4 ? 'Loved it' : review.rating > 2 ? 'Liked it' : 'Mixed'}: {review.title}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
