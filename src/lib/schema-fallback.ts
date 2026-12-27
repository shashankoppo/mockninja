export function isMissingSchemaError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  const code = error.code || '';
  const message = error.message || '';
  return (
    code === '42703'
    || code === '42P01'
    || code === 'PGRST202'
    || code === 'PGRST204'
    || code === 'PGRST205'
    || /does not exist/i.test(message)
    || /Could not find the (table|function|column)/i.test(message)
    || /schema cache/i.test(message)
  );
}
