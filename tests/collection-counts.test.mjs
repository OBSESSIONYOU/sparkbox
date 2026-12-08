import test from "node:test";
import assert from "node:assert/strict";
import { countCollectionFacets } from "../src/core/collection-counts.js";
import { compileSearch, matchesSearch } from "../src/core/search.js";

const items = [
  { id: "link-public", title: "研究控制", url: "https://example.com/one", category: "研究", tags: ["控制", "工具"], visibility: "public", useCase: "参考", type: "link" },
  { id: "note-public", title: "研究笔记", category: "研究", tags: ["控制", "笔记"], visibility: "public", useCase: "笔记", type: "note" },
  { id: "link-private", title: "研究私有", url: "https://example.com/private", category: "私有分类", tags: ["控制", "私有标签"], visibility: "private", useCase: "参考", type: "link" },
  { id: "tool-public", title: "开发工具", url: "https://example.com/tools", category: "开发", tags: ["工具"], visibility: "public", useCase: "参考", type: "link" },
  { id: "untagged", title: "研究无标签", category: "其他", tags: [], visibility: "public", useCase: "笔记", type: "note" }
];
const allCategory = "全部";
function reference({ category, tag, matchesBase }, source = items) {
  const categoryNames = [...new Set(source.map(item => item.category))];
  const tagNames = [...new Set(source.flatMap(item => item.tags))];
  return {
    categories: new Map(categoryNames.map(name => [name, source.filter(item => matchesBase(item) && (!tag || item.tags.includes(tag)) && item.category === name).length]).filter(([, count]) => count)),
    tags: new Map(tagNames.map(name => [name, source.filter(item => matchesBase(item) && (category === allCategory || item.category === category) && item.tags.includes(name)).length]).filter(([, count]) => count)),
    categoryTotal: source.filter(item => matchesBase(item) && (!tag || item.tags.includes(tag))).length,
    tagTotal: source.filter(item => matchesBase(item) && (category === allCategory || item.category === category)).length
  };
}

test("facet snapshots retain existing category/tag cross-filter semantics across all filter combinations", () => {
  const readingList = new Set([items[0].url]);
  for (const category of [allCategory, "研究", "开发", "不存在"]) {
    for (const tag of ["", "控制", "工具", "不存在"]) {
      for (const admin of [false, true]) {
        for (const visibility of ["all", "public", "private"]) {
          for (const queryText of ["", "研究", "type:note", "is:unread", "site:example.com"]) {
            for (const useCase of ["", "参考", "笔记"]) {
              const query = compileSearch(queryText);
              const options = { allCategory, category, tag, matchesBase: item =>
                matchesSearch(item, query, { readingList }) &&
                (!useCase || item.useCase === useCase) &&
                (admin ? visibility === "all" || item.visibility === visibility : item.visibility !== "private")
              };
              assert.deepEqual(countCollectionFacets(items, options), reference(options), JSON.stringify({ category, tag, admin, visibility, queryText, useCase }));
            }
          }
        }
      }
    }
  }
});

test("counts do not disclose private-only taxonomy to visitors", () => {
  const counts = countCollectionFacets(items, { category: allCategory, tag: "", allCategory, matchesBase: item => item.visibility !== "private" });
  assert.equal(counts.categories.has("私有分类"), false);
  assert.equal(counts.tags.has("私有标签"), false);
  assert.equal(counts.categoryTotal, 4);
});

test("duplicate tags count an entry once and prototype-like names remain ordinary keys", () => {
  const counts = countCollectionFacets([{ category: "__proto__", tags: ["constructor", "constructor", "toString"] }], { category: allCategory, tag: "", allCategory, matchesBase: () => true });
  assert.equal(counts.categories.get("__proto__"), 1);
  assert.equal(counts.tags.get("constructor"), 1);
  assert.equal(counts.tags.get("toString"), 1);
});

test("base filters run once per item regardless of taxonomy cardinality", () => {
  let calls = 0;
  const source = Array.from({ length: 5000 }, (_, index) => ({ category: "category-" + index, tags: ["tag-" + index] }));
  const counts = countCollectionFacets(source, { category: allCategory, tag: "", allCategory, matchesBase: () => { calls++; return true; } });
  assert.equal(calls, source.length);
  assert.equal(counts.categories.size, 5000);
  assert.equal(counts.tags.size, 5000);
});

test("a new render snapshot reflects changed filters and items without stale cached counts", () => {
  const options = { category: allCategory, tag: "", allCategory, matchesBase: () => true };
  const first = countCollectionFacets(items, options);
  const next = countCollectionFacets(items.slice(0, 2), { ...options, category: "研究", tag: "笔记" });
  assert.equal(first.categoryTotal, 5);
  assert.equal(next.categoryTotal, 1);
  assert.equal(next.tags.has("私有标签"), false);
  assert.equal(first.categoryTotal, 5);
  assert.deepEqual(countCollectionFacets([], options), { categories: new Map(), tags: new Map(), categoryTotal: 0, tagTotal: 0 });
});
