export function requireCount(
  result: { count: number | null; error: { message: string } | null },
  label: string,
) {
  if (result.error) {
    throw new Error(result.error.message || `Could not count ${label}`);
  }
  return result.count ?? 0;
}
