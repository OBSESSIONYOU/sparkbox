// A render-local snapshot: category counts ignore the selected category, while
// tag counts ignore the selected tag, matching the collection's faceted filters.
export function countCollectionFacets(items, { category, tag, allCategory, matchesBase }) {
  const categories = new Map();
  const tags = new Map();
  let categoryTotal = 0;
  let tagTotal = 0;
  for (const item of items) {
    if (!matchesBase(item)) continue;
    if (!tag || item.tags.includes(tag)) {
      categoryTotal += 1;
      categories.set(item.category, (categories.get(item.category) || 0) + 1);
    }
    if (category === allCategory || item.category === category) {
      tagTotal += 1;
      for (const itemTag of new Set(item.tags)) {
        tags.set(itemTag, (tags.get(itemTag) || 0) + 1);
      }
    }
  }
  return { categories, tags, categoryTotal, tagTotal };
}
