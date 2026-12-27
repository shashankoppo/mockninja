export function hidePersonalCatalog<T extends { title?: string | null }>(rows: T[] | null | undefined): T[] {
  return (rows || []).filter((row) => !/mistake re-attempt/i.test(row.title || ''));
}
