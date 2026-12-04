import { getCollection, type CollectionEntry } from 'astro:content';
import type { SectionId } from '../site';

export type Entry = CollectionEntry<SectionId>;

export async function publishedEntries<T extends SectionId>(section: T) {
  const now = Date.now();
  const entries = await getCollection(section, ({ data }) => data.published && (!data.date || data.date.getTime() <= now));
  return entries.sort((a, b) => {
    const dateDifference = (b.data.date?.getTime() ?? 0) - (a.data.date?.getTime() ?? 0);
    return dateDifference || a.data.title.localeCompare(b.data.title);
  });
}

export function formatReadTime(entry: Entry) {
  if (entry.collection !== 'blog') return '';
  const source = entry.data.plainText || entry.body || entry.data.description || '';
  const words = source.trim().split(/\s+/).filter(Boolean).length;
  return `${Math.max(1, Math.round(words / 200))} min read`;
}

export function responsiveWidths(imageWidth: number, targets: readonly number[], includeExactCap = false) {
  const cap = Math.min(targets[targets.length - 1] ?? imageWidth, imageWidth);
  const candidates = includeExactCap ? [...targets, cap] : [...targets];
  return [...new Set(candidates.filter(w => w <= imageWidth))].sort((a, b) => a - b);
}
