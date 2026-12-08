import test from "node:test";
import assert from "node:assert/strict";

const search = await import("../src/core/search.js").catch(() => null);
const link = { title: "Azure Portal", url: "https://portal.azure.com/dashboard", category: "云服务", tags: ["Azure", "管理"], description: "Cloud dashboard", note: "成本记录" };
const note = { type: "note", title: "Azure 笔记", content: "Cloud dashboard 成本记录", tags: ["管理"] };

test("search matches independent terms across fields and ranks titles and tags above prose", () => {
  assert.ok(search, "the search module should be available");
  const query = search.compileSearch("Azure 云服务");
  assert.equal(search.matchesSearch(link, query), true);
  assert.equal(search.matchesSearch(note, query), false);
  assert.ok(search.searchScore(link, search.compileSearch("Azure")) > search.searchScore({ title: "控制台", description: "Azure" }, search.compileSearch("Azure")));
  assert.ok(search.searchScore({ title: "控制台", tags: ["Azure"] }, search.compileSearch("Azure")) > search.searchScore({ title: "控制台", description: "Azure" }, search.compileSearch("Azure")));
});

test("search combines exact tags, item types, bounded host matching and reading marks", () => {
  assert.ok(search);
  const readingList = new Set([link.url.toLowerCase()]);
  assert.equal(search.matchesSearch(link, search.compileSearch("#管理 type:link site:azure.com is:unread"), { readingList }), true);
  assert.equal(search.matchesSearch(link, search.compileSearch("site:evilazure.com")), false);
  assert.equal(search.matchesSearch({ ...link, url: "https://azure.com.attacker.test" }, search.compileSearch("site:azure.com")), false);
  assert.equal(search.matchesSearch(note, search.compileSearch("type:note #管理 Azure")), true);
  assert.equal(search.matchesSearch(note, search.compileSearch("is:unread"), { readingList }), false);
  assert.equal(search.matchesSearch(link, search.compileSearch("#管")), false);
});

test("highlight ranges cover each ordinary term and merge overlaps without interpreting HTML", () => {
  assert.ok(search);
  const text = "Azure <img src=x onerror=alert(1)> dashboard";
  const ranges = search.getHighlightRanges(text, search.compileSearch("Azure dashboard #管理 type:link"));
  assert.deepEqual(ranges.map(([start, end]) => text.slice(start, end)), ["Azure", "dashboard"]);
  assert.deepEqual(search.getHighlightRanges("Azure", search.compileSearch("Azure Az")), [[0, 5]]);
});

test("favorite and inclusive added date filters combine with ordinary search operators", () => {
  const query = search.compileSearch("Azure #管理 type:link is:favorite after:2026-10-01 before:2026-10-22");
  assert.equal(search.matchesSearch({ ...link, favorite: true, addedAt: "2026-10-01" }, query), true);
  assert.equal(search.matchesSearch({ ...link, favorite: true, addedAt: "2026-10-22T23:59:59.999Z" }, query), true);
  assert.equal(search.matchesSearch({ ...link, favorite: false, addedAt: "2026-10-22" }, query), false);
  assert.equal(search.matchesSearch({ ...link, favorite: true, addedAt: "2026-09-30" }, query), false);
  assert.equal(search.matchesSearch({ ...link, favorite: true, addedAt: "2026-10-23" }, query), false);
  assert.equal(search.matchesSearch({ ...link, favorite: true, updatedAt: "2026-10-22" }, query), false);
  assert.deepEqual(search.getHighlightRanges("Azure is:favorite after:2026-10-01", query), [[0, 5]]);
});

test("date filters validate calendar dates and retain invalid expressions as search terms", () => {
  assert.equal(search.matchesSearch({ ...note, favorite: true, addedAt: "2024-02-29" }, search.compileSearch("after:2024-02-29 before:2024-02-29 is:favorite")), true);
  assert.equal(search.matchesSearch({ ...link, addedAt: "2026-10-21" }, search.compileSearch("after:2026-10-01 after:2026-10-22")), false);
  assert.equal(search.matchesSearch({ ...link, addedAt: "2026-10-22" }, search.compileSearch("before:2026-10-21 before:2026-10-30")), false);
  assert.equal(search.matchesSearch({ ...link, addedAt: "not-a-date" }, search.compileSearch("before:2026-10-22")), false);
  for (const value of ["after:2026-02-29", "before:2026-13-01", "after:2026-1-01"]) {
    assert.deepEqual(search.compileSearch(value).terms, [value]);
  }
});

test("unread search uses canonical URL keys without folding case-sensitive paths", () => {
  const item = { ...link, url: "HTTPS://EXAMPLE.COM/Read?Token=ABC" };
  const readingList = new Set(["https://example.com/Read?Token=ABC"]);
  const query = search.compileSearch("is:unread");
  assert.equal(search.matchesSearch(item, query, { readingList }), true);
  assert.equal(search.matchesSearch({ ...item, url: "https://example.com/read?token=abc" }, query, { readingList }), false);
});
