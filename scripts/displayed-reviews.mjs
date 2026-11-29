// Script-side equivalent of selectDisplayedReviews. Keep parity covered by the
// widget-public-payload test when changing review filters or sort order.
const unitMs = { second: 1000, minute: 60000, hour: 3600000, day: 86400000,
  week: 604800000, month: 2629800000, year: 31557600000 };

function age(value) {
  const match = (value ?? '').trim().toLowerCase().match(/^(?:edited\s+)?(?:(\d+)|a|an)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/);
  if (match) return (match[1] ? Number(match[1]) : 1) * unitMs[match[2]];
  const date = Date.parse(value);
  return Number.isNaN(date) ? Number.MAX_SAFE_INTEGER : Math.max(0, Date.now() - date);
}

export function computeScriptDisplayedReviews(row) {
  const reviews = (row.cached_reviews ?? []).map((r) => ({
    id: r.google_review_id ?? r.id ?? '',
    authorName: r.author_name ?? r.authorName ?? 'Anonymous',
    authorPhotoUrl: r.author_photo_url ?? r.authorPhotoUrl ?? undefined,
    rating: r.rating ?? 0,
    text: r.text ?? '',
    relativeTime: r.relative_time ?? r.relativeTime ?? '',
    images: r.images ?? [],
  }));
  const excluded = new Set(row.excluded_review_ids ?? []);
  const mode = row.image_filtering ?? 'images_first';
  const sort = row.sort_by ?? 'highest_rating';
  return reviews.filter((r) => r.rating >= (row.min_rating ?? 5))
    .filter((r) => !excluded.has(r.id))
    .filter((r) => mode === 'images_only' ? r.images.length > 0 : mode === 'no_images' ? r.images.length === 0 : true)
    .sort((a, b) => {
      if (mode === 'images_first') {
        const difference = Number(b.images.length > 0) - Number(a.images.length > 0);
        if (difference) return difference;
      }
      if (sort === 'highest_rating') return b.rating - a.rating || age(a.relativeTime) - age(b.relativeTime);
      if (sort === 'lowest_rating') return a.rating - b.rating || age(a.relativeTime) - age(b.relativeTime);
      if (sort === 'newest') return age(a.relativeTime) - age(b.relativeTime);
      if (sort === 'oldest') return age(b.relativeTime) - age(a.relativeTime);
      return 0;
    }).slice(0, row.max_reviews ?? 40);
}
