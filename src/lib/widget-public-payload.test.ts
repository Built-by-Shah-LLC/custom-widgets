import { describe, expect, it } from 'vitest';
import { computeScriptDisplayedReviews } from '../../scripts/displayed-reviews.mjs';
import {
  badgePreviewPayload,
  buildFormPayload,
  buildReviewsPayload,
  computeDisplayedReviews,
  publicFormResponse,
  publicReviewList,
  safeJsString,
} from './widget-public-payload';

describe('public widget payloads', () => {
  it('never publishes Google media URLs from legacy stored snapshots', () => {
    const stored = 'https://project.supabase.co/storage/v1/object/public/review-images/photo.jpg';
    const payload = buildReviewsPayload({ displayed_reviews: [{ id: 'r', authorName: 'A', rating: 5,
      authorPhotoUrl: 'https://lh3.googleusercontent.com/avatar',
      images: ['https://lh3.googleusercontent.com/photo', stored], text: 'Review', relativeTime: 'today' }] });
    expect(payload.reviews[0].authorPhotoUrl).toBeUndefined();
    expect(payload.reviews[0].images).toEqual([stored]);
    expect(JSON.stringify(payload)).not.toContain('googleusercontent');
  });
  it('previews only badges when enabled and preserves a useful first page', () => {
    const reviews = Array.from({ length: 12 }, (_, index) => ({
      id: `review-${index}`, authorName: 'Ada', rating: 5, text: 'Great', relativeTime: 'today', images: [],
    }));
    const badge = buildReviewsPayload({ id: 'badge', widget_type: 'google_reviews',
      drawer_reviews_per_page: 5, displayed_reviews: reviews,
      businesses: { name: 'Shop', total_reviews: 127, average_rating: 5 } });
    expect(badgePreviewPayload(badge, false)).toEqual(badge);
    const preview = badgePreviewPayload(badge, true);
    expect(preview.reviews.map((review) => review.id)).toEqual(['review-0', 'review-1', 'review-2', 'review-3', 'review-4']);
    expect(preview.reviewsComplete).toBe(false);
    expect(preview.business?.totalReviews).toBe(127);
    expect(badgePreviewPayload({ ...badge, config: { ...badge.config, widget_type: 'google_reviews_carousel' } }, true)).toEqual({ ...badge, config: { ...badge.config, widget_type: 'google_reviews_carousel' } });
    expect(badgePreviewPayload({ ...badge, config: { ...badge.config, drawer_reviews_per_page: 0 } }, true)).toEqual({ ...badge, config: { ...badge.config, drawer_reviews_per_page: 0 } });
  });
  it('maps business metrics once and emits reviews only at the canonical top level', () => {
    const payload = buildReviewsPayload({
      id: 'widget-1',
      cached_reviews: [
        {
          id: 'review-1',
          authorName: 'Ada',
          rating: 5,
          text: 'Great',
          relativeTime: 'today',
        },
      ],
      businesses: {
        name: 'Shop',
        address: '1 Main',
        total_reviews: 321,
        average_rating: 4.7,
      },
      star_color: '#f00',
    });

    expect(payload.schemaVersion).toBe(1);
    expect(payload.business).toMatchObject({ totalReviews: 321, averageRating: 4.7 });
    expect(payload.reviews).toHaveLength(1);
    expect(payload.config).toMatchObject({ id: 'widget-1', star_color: '#f00' });
    expect(payload.config).not.toHaveProperty('cached_reviews');
    expect(payload.config).not.toHaveProperty('businesses');

    const withoutBusiness = buildReviewsPayload({ id: 'widget-2', cached_reviews: [] });
    expect(withoutBusiness).not.toHaveProperty('business');
  });

  it('sends only the reviews that survive the widget filters and maxReviews', () => {
    const reviews = [
      { id: 'low', authorName: 'A', rating: 3, text: 'Ok', relativeTime: '1 day ago' },
      { id: 'no-photo', authorName: 'B', rating: 5, text: 'Good', relativeTime: '2 days ago', images: [] },
      { id: 'skip', authorName: 'C', rating: 5, text: 'Hidden', relativeTime: '3 days ago', images: ['https://project.supabase.co/storage/v1/object/public/review-images/a.jpg'] },
      { id: 'photo', authorName: 'D', rating: 4, text: 'Nice', relativeTime: '4 days ago', images: ['https://project.supabase.co/storage/v1/object/public/review-images/b.jpg'] },
      { id: 'extra', authorName: 'E', rating: 5, text: 'Also', relativeTime: '5 days ago', images: ['https://project.supabase.co/storage/v1/object/public/review-images/c.jpg'] },
    ];
    const shown = publicReviewList({
      cached_reviews: reviews,
      min_rating: 4,
      excluded_review_ids: ['skip'],
      image_filtering: 'images_only',
      sort_by: 'highest_rating',
      max_reviews: 1,
    });

    expect(shown.map((review) => review.id)).toEqual(['extra']);
    const row = { cached_reviews: reviews, min_rating: 4, excluded_review_ids: ['skip'],
      image_filtering: 'images_only', sort_by: 'highest_rating', max_reviews: 1 };
    expect(publicReviewList({ ...row, displayed_reviews: computeDisplayedReviews(row) }))
      .toEqual(publicReviewList(row));
    expect(publicReviewList({ ...row, displayed_reviews: null })).toEqual(publicReviewList(row));
    expect(computeScriptDisplayedReviews(row)).toEqual(computeDisplayedReviews(row));
  });

  it('strips form delivery/storage settings from every public response shape', () => {
    const row = {
      id: 'form-1',
      name: 'Public form',
      steps: [],
      submit_webhook_url: 'https://private.example/webhook',
      submit_email: 'private@example.com',
      store_submissions: false,
      business_id: 'private-business',
      ghl_field_mapping: { email: 'private-field' },
      published: true,
      honeypot_enabled: true,
      success_message: 'Thanks',
    };
    const payload = buildFormPayload(row);
    const response = publicFormResponse(row);

    for (const value of [payload.config, response]) {
      expect(value).not.toHaveProperty('submit_webhook_url');
      expect(value).not.toHaveProperty('submit_email');
      expect(value).not.toHaveProperty('store_submissions');
      expect(value).not.toHaveProperty('business_id');
      expect(value).not.toHaveProperty('ghl_field_mapping');
      expect(value).not.toHaveProperty('published');
    }
    expect(payload.schemaFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(response.schemaFingerprint).toBe(payload.schemaFingerprint);
  });

  it('escapes script delimiters and line separators', () => {
    const serialized = safeJsString({ value: '</script>\u2028\u2029' });
    expect(serialized).toContain('\\u003c/script>');
    expect(serialized).toContain('\\u2028');
    expect(serialized).toContain('\\u2029');
  });
});
